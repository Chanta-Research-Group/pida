export const externalHarnessCapabilitySchema = "external-harness.capabilities/0.1" as const;

export const externalHarnessKinds = ["claude-code", "codex", "grok", "agy"] as const;
export type ExternalHarnessKind = (typeof externalHarnessKinds)[number];

export interface ExternalHarnessTarget {
  supervisor_id: string;
  org_id: string;
  agent_id: string;
  kind: ExternalHarnessKind;
}

export interface ExternalHarnessCapabilities {
  status: "agent-reported" | "none";
  resume: "reported" | "kind-default" | "none";
  prompt: "digest-bound-dispatch" | "none";
  wait: boolean;
  cancel: boolean;
  tool_authorization: "unavailable";
  event_visibility: "status-only";
}

export interface ExternalHarnessCapabilityDeclaration {
  schema: typeof externalHarnessCapabilitySchema;
  target: ExternalHarnessTarget;
  backend: { name: ExternalHarnessKind; version: string | null };
  capabilities: ExternalHarnessCapabilities;
}

export interface ExternalHarnessDispatchRequest {
  request_id: string;
  dispatch_receipt_id: string;
  target: ExternalHarnessTarget;
  payload_digest: string;
  expires_at: string;
}

export type DispatchReceiptState =
  | "queued"
  | "delivered"
  | "unknown"
  | "DISPATCH_NOT_FOUND"
  | "DISPATCH_TERMINAL_MISMATCH"
  | "DISPATCH_ALREADY_USED"
  | "DISPATCH_DIGEST_MISMATCH"
  | "DISPATCH_EXPIRED"
  | "DISPATCH_HUMAN_CONFIRMATION_REQUIRED"
  | "DISPATCH_NOT_IDLE"
  | "DISPATCH_OUTCOME_UNKNOWN";

export type ExternalHarnessParseResult<T> = { ok: true; value: T } | { ok: false; code: string };

const SUPERVISOR_ID = /^[a-z][a-z0-9_-]{0,31}$/;
const ORG_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PAYLOAD_DIGEST = /^sha256:[a-f0-9]{64}$/;
const KIND_SET = new Set<string>(externalHarnessKinds);
const ISO_UTC_SECONDS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

function parseExpiresAtUtcSeconds(input: string): ExternalHarnessParseResult<number> {
  const match = ISO_UTC_SECONDS.exec(input);
  if (!match) return fail("EXPIRES_AT_INVALID");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(ms)) return fail("EXPIRES_AT_INVALID");
  const instant = new Date(ms);
  if (
    instant.getUTCFullYear() !== year
    || instant.getUTCMonth() !== month - 1
    || instant.getUTCDate() !== day
    || instant.getUTCHours() !== hour
    || instant.getUTCMinutes() !== minute
    || instant.getUTCSeconds() !== second
  ) {
    return fail("EXPIRES_AT_INVALID");
  }
  return { ok: true, value: ms };
}

const closed = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype
  && Object.keys(value).length === keys.length && Object.keys(value).every(k => keys.includes(k));

const fail = (code: string): ExternalHarnessParseResult<never> => ({ ok: false, code });

export function parseExternalHarnessTarget(input: unknown): ExternalHarnessParseResult<ExternalHarnessTarget> {
  if (!closed(input, ["supervisor_id", "org_id", "agent_id", "kind"])) return fail("EXTERNAL_HARNESS_TARGET_INVALID");
  if (typeof input.supervisor_id !== "string" || !SUPERVISOR_ID.test(input.supervisor_id)) return fail("SUPERVISOR_ID_INVALID");
  if (typeof input.org_id !== "string" || !ORG_ID.test(input.org_id)) return fail("ORG_ID_INVALID");
  if (typeof input.agent_id !== "string" || !ORG_ID.test(input.agent_id)) return fail("AGENT_ID_INVALID");
  if (typeof input.kind !== "string" || !KIND_SET.has(input.kind)) return fail("KIND_INVALID");
  return { ok: true, value: input as unknown as ExternalHarnessTarget };
}

function parseCapabilitiesBlock(input: unknown): ExternalHarnessParseResult<ExternalHarnessCapabilities> {
  if (!closed(input, ["status", "resume", "prompt", "wait", "cancel", "tool_authorization", "event_visibility"])) {
    return fail("CAPABILITIES_INVALID");
  }
  if (input.status !== "agent-reported" && input.status !== "none") return fail("CAPABILITY_STATUS_INVALID");
  if (input.resume !== "reported" && input.resume !== "kind-default" && input.resume !== "none") return fail("CAPABILITY_RESUME_INVALID");
  if (input.prompt !== "digest-bound-dispatch" && input.prompt !== "none") return fail("CAPABILITY_PROMPT_INVALID");
  if (typeof input.wait !== "boolean") return fail("CAPABILITY_WAIT_INVALID");
  if (typeof input.cancel !== "boolean") return fail("CAPABILITY_CANCEL_INVALID");
  if (input.tool_authorization !== "unavailable") return fail("TOOL_AUTHORIZATION_INVALID");
  if (input.event_visibility !== "status-only") return fail("CAPABILITY_EVENT_VISIBILITY_INVALID");
  return { ok: true, value: input as unknown as ExternalHarnessCapabilities };
}

export function parseCapabilityDeclaration(input: unknown): ExternalHarnessParseResult<ExternalHarnessCapabilityDeclaration> {
  if (!closed(input, ["schema", "target", "backend", "capabilities"])) return fail("CAPABILITY_DECLARATION_INVALID");
  if (input.schema !== externalHarnessCapabilitySchema) return fail("CAPABILITY_SCHEMA_INVALID");
  const target = parseExternalHarnessTarget(input.target);
  if (!target.ok) return target;
  if (!closed(input.backend, ["name", "version"])) return fail("BACKEND_INVALID");
  if (typeof input.backend.name !== "string" || !KIND_SET.has(input.backend.name)) return fail("BACKEND_NAME_INVALID");
  if (input.backend.name !== target.value.kind) return fail("BACKEND_NAME_MISMATCH");
  if (input.backend.version !== null && (typeof input.backend.version !== "string" || !input.backend.version.length || input.backend.version.length > 256)) {
    return fail("BACKEND_VERSION_INVALID");
  }
  const capabilities = parseCapabilitiesBlock(input.capabilities);
  if (!capabilities.ok) return capabilities;
  return {
    ok: true,
    value: {
      schema: externalHarnessCapabilitySchema,
      target: target.value,
      backend: { name: input.backend.name as ExternalHarnessKind, version: input.backend.version as string | null },
      capabilities: capabilities.value,
    },
  };
}

export function parseDispatchRequest(input: unknown, nowMs: number = Date.now()): ExternalHarnessParseResult<ExternalHarnessDispatchRequest> {
  const keys = ["request_id", "dispatch_receipt_id", "target", "payload_digest", "expires_at"] as const;
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) {
    return fail("DISPATCH_REQUEST_INVALID");
  }
  const record = input as Record<string, unknown>;
  if (!("request_id" in record)) return fail("REQUEST_ID_INVALID");
  if (!closed(record, [...keys])) return fail("DISPATCH_REQUEST_INVALID");
  if (typeof record.request_id !== "string" || !REQUEST_ID.test(record.request_id)) return fail("REQUEST_ID_INVALID");
  if (typeof record.dispatch_receipt_id !== "string" || !ORG_ID.test(record.dispatch_receipt_id)) return fail("DISPATCH_RECEIPT_ID_INVALID");
  const target = parseExternalHarnessTarget(record.target);
  if (!target.ok) return target;
  if (typeof record.payload_digest !== "string" || !PAYLOAD_DIGEST.test(record.payload_digest)) return fail("PAYLOAD_DIGEST_INVALID");
  if (typeof record.expires_at !== "string") return fail("EXPIRES_AT_INVALID");
  const expiresAt = parseExpiresAtUtcSeconds(record.expires_at);
  if (!expiresAt.ok) return expiresAt;
  if (expiresAt.value <= nowMs) return fail("DISPATCH_EXPIRED");
  return {
    ok: true,
    value: {
      request_id: record.request_id,
      dispatch_receipt_id: record.dispatch_receipt_id,
      target: target.value,
      payload_digest: record.payload_digest,
      expires_at: record.expires_at,
    },
  };
}