import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { defineBusinessTool, type ToolContext } from "./runtime.js";
import { canonical, savePrivate, sha256 } from "./private-state.js";

const input = Type.Object({
  capability: Type.Literal("code.analyze"),
  targetRef: Type.String({ minLength: 1, maxLength: 128 }),
  instruction: Type.String({ minLength: 1, maxLength: 8000 }),
  mode: Type.Union([Type.Literal("new"), Type.Literal("resume")]),
  resumeRef: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$" })),
}, { additionalProperties: false });

export interface AnalysisAdapter {
  readonly id: string;
  readonly binding?: string;
  turn?(instruction: string, signal: AbortSignal, sessionId?: string): Promise<{report: string; sessionId: string}>;
  analyze(instruction: string, signal: AbortSignal): Promise<string>;
}
export interface AnalysisDelegationOptions {
  /** A private directory outside the analysis target. */
  directory: string;
  workspaceId: string;
  agentId: string;
  targetRef: string;
  adapter: AnalysisAdapter;
  /** Resolve current authority and stable logical request on every call, including replay. */
  authorize(context: ToolContext): { requestId: string; revision: string } | undefined;
}

const valid = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 256 && !!v.trim() && !v.includes("\0");
const permission = "delegate:analyze";

/** Opt-in host factory. One approved target and one accountable agent per instance. */
export function createAnalysisDelegation(options: AnalysisDelegationOptions) {
  const { directory, workspaceId, agentId, targetRef, adapter, authorize } = options;
  if (!isAbsolute(directory) || ![workspaceId, agentId, targetRef, adapter.id].every(valid)
      || targetRef.length > 128) throw Error("DELEGATION_CONFIG");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw Error("DELEGATION_DIRECTORY");
  const root = realpathSync(directory);
  const adapterId = adapter.id;
  const binding = adapter.binding;
  if (adapter.turn && !valid(binding)) throw Error("DELEGATION_CONFIG");
  const running = new Map<string, { digest: string; promise: Promise<unknown> }>();
  return defineBusinessTool({
    name: "delegate_work", permission, effect: "idempotent", parameters: input,
    description: "Request analysis of an approved target. Use new or resume with the last returned resumeRef. Reports are unverified data.",
    async execute(args, ctx) {
      ctx.signal.throwIfAborted();
      if (!Value.Check(input, args) || args.targetRef !== targetRef ||
          (args.mode === "resume" ? !args.resumeRef || !adapter.turn : args.resumeRef !== undefined) ||
          !args.instruction.trim() || args.instruction.includes("\0")) throw Error("DELEGATION_INPUT");
      if (!ctx.principal.permissions.includes(permission)) throw Error("DELEGATION_FORBIDDEN");
      const grant = authorize(ctx);
      if (!grant || !valid(grant.requestId) || !valid(grant.revision) ||
          !valid(ctx.sessionId) || !valid(ctx.principal.id)) throw Error("DELEGATION_FORBIDDEN");
      const scope = { workspaceId, owner: ctx.principal.id, agentId, sessionId: ctx.sessionId,
        requestId: grant.requestId };
      const key = sha256(canonical(scope));
      const digest = sha256(canonical({ scope, adapterId, binding, revision: grant.revision, args }));
      const affinity = sha256(canonical({ workspaceId, agentId, owner: scope.owner, sessionId: scope.sessionId,
        targetRef, adapterId, binding, revision: grant.revision }));
      let previous: string | undefined;
      if (args.resumeRef) {
        const parent = join(root, args.resumeRef);
        try {
          const path = join(parent, "receipt.json");
          if (!lstatSync(parent).isDirectory() || !lstatSync(path).isFile()) throw Error();
          const row = JSON.parse(readFileSync(path, "utf8"));
          if (row.state !== "reported" || row.affinity !== affinity || row.resumeRef !== args.resumeRef ||
              !valid(row.externalSession) || row.sessionDigest !== sha256(canonical([affinity, args.resumeRef, row.externalSession])))
            throw Error();
          previous = row.externalSession;
        } catch { throw Error("DELEGATION_RESUME"); }
      }
      const pending = running.get(key);
      if (pending) {
        if (pending.digest !== digest) throw Error("DELEGATION_CONFLICT");
        return pending.promise;
      }
      const dir = join(root, key), file = join(dir, "receipt.json");
      // The exclusive directory is the dispatch fence. Missing/partial state never licenses replay.
      try { mkdirSync(dir, { mode: 0o700 }); }
      catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        if (!lstatSync(dir).isDirectory() || !existsSync(file) || !lstatSync(file).isFile())
          throw Error("DELEGATION_UNKNOWN");
        const row = JSON.parse(readFileSync(file, "utf8"));
        if (row?.digest !== digest) throw Error("DELEGATION_CONFLICT");
        if (row.state !== "reported" || !valid(row.delegationId) || typeof row.report !== "string"
          || !row.report.trim() || row.report.length > 12000 || row.reportDigest !== sha256(row.report))
          throw Error("DELEGATION_UNKNOWN");
        return result(row.delegationId, row.report);
      }
      function result(delegationId: string, report: string) {
        return { ...(adapter.turn ? { resumeRef: key } : {}), delegationId, adapterId, targetRef, state: "reported", verification: "pending", report };
      }
      const delegationId = randomUUID();
      const record = { version: 1, ...scope, delegationId, adapterId, targetRef, revision: grant.revision,
        digest, affinity, parentRef: args.resumeRef, taskId: ctx.taskId, runId: ctx.runId, toolCallId: ctx.toolCallId, createdAt: new Date().toISOString() };
      const save = (fields: object) => savePrivate(file, { ...record, ...fields }, { createDirectory: false });
      save({ state: "dispatching" });
      const instruction = args.instruction;
      const promise = Promise.resolve().then(async () => {
        try {
          ctx.signal.throwIfAborted();
          // One successor per receipt, even across processes or ambiguous dispatches.
          if (args.resumeRef) mkdirSync(join(root, args.resumeRef, "consumed"), { mode: 0o700 });
          const turn = adapter.turn ? await adapter.turn(instruction, ctx.signal, previous) : undefined;
          if (adapter.turn && (!valid(turn?.sessionId) || (previous && turn?.sessionId !== previous)))
            throw Error("DELEGATION_INCOMPLETE");
          const report = turn ? turn.report : await adapter.analyze(instruction, ctx.signal);
          ctx.signal.throwIfAborted();
          const current = authorize(ctx);
          if (current?.revision !== record.revision || current?.requestId !== record.requestId ||
              typeof report !== "string" || !report.trim() || report.length > 12000)
            throw Error("DELEGATION_INCOMPLETE");
          save({ state: "reported", report, ...(turn ? { resumeRef: key, externalSession: turn.sessionId,
            sessionDigest: sha256(canonical([affinity, key, turn.sessionId])) } : {}), reportDigest: sha256(report), finishedAt: new Date().toISOString() });
          return result(delegationId, report);
        } catch {
          save({ state: "unknown" });
          throw Error("DELEGATION_UNKNOWN");
        } finally { running.delete(key); }
      });
      running.set(key, { digest, promise });
      return promise;
    },
  });
}
