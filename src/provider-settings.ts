import { Type } from "typebox";
import { nativeProvider, nativeProviderCatalog, nativeProviderDefaults } from "./provider-catalog.js";
import { ChatGPTAuth } from "./chatgpt-auth.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { PidaRuntime, PidaError } from "./runtime.js";
import { endpointProvider, endpointHeaders, mockProvider } from "./providers.js";
import {
  readConfig,
  resourceList,
  validateConfig,
  workspaceEnvironment,
  type WorkspaceConfig,
} from "./workspace.js";

type ProviderConfig = WorkspaceConfig["provider"];
interface SavedKey {
  baseUrl: string;
  api: string;
  apiKeyEnv: string;
  key: string;
}
function keyPath(directory: string, config: WorkspaceConfig) {
  const file =
    config.provider.kind === "native"
      ? `provider-key-${config.provider.providerId}.json`
      : "provider-key.json";
  return join(resolve(directory), config.stateDir, file);
}
function savedKey(directory: string, config: WorkspaceConfig): SavedKey | undefined {
  const path = keyPath(directory, config);
  if (!existsSync(path)) return;
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (
    typeof value.key !== "string" ||
    typeof value.baseUrl !== "string" ||
    typeof value.api !== "string" ||
    typeof value.apiKeyEnv !== "string"
  )
    throw new Error("Invalid local provider credential file");
  return value;
}
function target(provider: ProviderConfig) {
  if (provider.kind === "mock") return undefined;
  return provider.kind === "native"
    ? { baseUrl: `native:${provider.providerId}`, api: "native", apiKeyEnv: provider.apiKeyEnv }
    : { baseUrl: provider.baseUrl, api: provider.api, apiKeyEnv: provider.apiKeyEnv };
}
export function providerEnvironment(directory: string, config: WorkspaceConfig): NodeJS.ProcessEnv {
  if (config.provider.kind === "native" && config.provider.authMode === "chatgpt")
    return workspaceEnvironment(directory);
  const env = workspaceEnvironment(directory),
    secret = savedKey(directory, config),
    provider = config.provider,
    destination = target(provider);
  if (
    provider.kind !== "mock" &&
    destination &&
    secret &&
    secret.baseUrl === destination.baseUrl &&
    secret.api === destination.api &&
    secret.apiKeyEnv === destination.apiKeyEnv
  )
    env[provider.apiKeyEnv] = secret.key;
  return env;
}
export function providerLabel(provider: ProviderConfig) {
  return provider.kind === "mock"
    ? { mode: "mock", model: "Deterministic demo" }
    : {
        mode:
          provider.kind === "native"
            ? provider.authMode === "chatgpt"
              ? "ChatGPT"
              : provider.providerId
            : "endpoint",
        model: provider.modelId,
      };
}
function atomicWrite(path: string, content: string, mode = 0o600) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, content, { flag: "wx", mode });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
function sameTarget(a: ProviderConfig, b: ProviderConfig) {
  return a.kind === "endpoint" && b.kind === "endpoint" && a.baseUrl === b.baseUrl && a.api === b.api;
}
type Route = NonNullable<WorkspaceConfig["agentProviders"]>[number];
interface PreferencesHost {
  initial: WorkspaceConfig;
  profiles(): { id: string; providerRef?: string }[];
  routesChanged(routes: Route[]): void;
}
const digest = (input: unknown) => createHash("sha256").update(JSON.stringify(input)).digest("hex");
const managedEnv = (id: string) => "PIDA_ROUTE_" + digest(id).slice(0, 24);
function routeKeyPath(directory: string, config: WorkspaceConfig, id: string) {
  return join(resolve(directory), config.stateDir, "route-" + digest(id) + ".json");
}
export function agentEnvironment(directory: string, config: WorkspaceConfig, id: string): NodeJS.ProcessEnv {
  const p = config.provider;
  if (p.kind !== "endpoint" || p.apiKeyEnv !== managedEnv(id)) return workspaceEnvironment(directory);
  if (p.authMode === "none") return {};
  const path = routeKeyPath(directory, config, id);
  if (!existsSync(path)) throw new PidaError("PROVIDER_KEY_REQUIRED", 400);
  const value = JSON.parse(readFileSync(path, "utf8"));
  if (value.signature !== digest(p) || typeof value.key !== "string" || !value.key)
    throw new PidaError("PROVIDER_KEY_REQUIRED", 400);
  return { [p.apiKeyEnv]: value.key };
}
export class ProviderSettings {
  private busy = false;
  private chatgpt: ChatGPTAuth;
  constructor(
    private directory: string,
    private runtime: PidaRuntime,
    private host?: PreferencesHost,
  ) {
    this.chatgpt = new ChatGPTAuth(directory, readConfig(directory).stateDir, runtime);
  }
  startChatGPT(owner: string) {
    if (this.busy) throw new PidaError("SETUP_BUSY", 409);
    return this.chatgpt.start(owner);
  }
  getChatGPTLogin(id: string, owner: string) {
    return this.chatgpt.get(id, owner);
  }
  inputChatGPT(id: string, owner: string, value: string) {
    return this.chatgpt.input(id, owner, value);
  }
  cancelChatGPT(id: string, owner: string) {
    return this.chatgpt.cancel(id, owner);
  }
  logoutChatGPT() {
    return this.exclusive(() => this.chatgpt.logout());
  }
  close() {
    return this.chatgpt.close();
  }
  get() {
    const config = readConfig(this.directory),
      provider = config.provider;
    return {
      provider,
      chatgpt: this.chatgpt.store.status(),
      catalog: nativeProviderCatalog().map((p) => {
        const apiKeyEnv =
          provider.kind === "native" && provider.providerId === p.id ? provider.apiKeyEnv : p.apiKeyEnv;
        const candidate: WorkspaceConfig = {
          ...config,
          provider: {
            kind: "native",
            providerId: p.id,
            modelId: p.models[0]?.id ?? "",
            apiKeyEnv,
          },
        };
        return {
          ...p,
          apiKeyEnv,
          keyConfigured: !!providerEnvironment(this.directory, candidate)[apiKeyEnv],
        };
      }),
      keyConfigured:
        provider.kind !== "mock" &&
        provider.authMode !== "chatgpt" &&
        (provider.kind === "native" || provider.authMode !== "none") &&
        !!providerEnvironment(this.directory, config)[provider.apiKeyEnv],
    };
  }
  private draft(input: Record<string, unknown>, requireModel = true) {
    const allowed = [
      "kind",
      "providerId",
      "api",
      "baseUrl",
      "modelId",
      "apiKey",
      "authMode",
      "allowInsecureHttp",
      "contextWindow",
      "maxTokens",
      "compat",
      "reasoning",
      "input",
      "thinkingLevelMap",
      "thinkingLevel",
    ];
    if (Object.keys(input).some((k) => !allowed.includes(k))) throw new PidaError("UNKNOWN_FIELD", 400);
    if (
      input.apiKey !== undefined &&
      (typeof input.apiKey !== "string" || input.apiKey.length > 4096 || /[\r\n\0]/.test(input.apiKey))
    )
      throw new PidaError("INVALID_API_KEY", 400);
    const config = readConfig(this.directory),
      current = config.provider;
    const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    if (input.kind === "mock")
      return {
        config: { ...config, provider: { kind: "mock" } as ProviderConfig },
        env: workspaceEnvironment(this.directory),
        apiKey: "",
      };
    if (input.kind === "native") {
      if (
        Object.keys(input).some(
          (k) => !["kind", "providerId", "modelId", "apiKey", "authMode", "thinkingLevel"].includes(k),
        )
      )
        throw new PidaError("UNKNOWN_FIELD", 400);
      try {
        if (typeof input.providerId !== "string") throw new Error();
        if (input.authMode !== undefined && input.authMode !== "api-key" && input.authMode !== "chatgpt")
          throw new Error();
        if (input.authMode === "chatgpt" && (input.providerId !== "openai" || apiKey)) throw new Error();
        const defaults = nativeProviderDefaults(input.providerId);
        const provider = {
          kind: "native" as const,
          providerId: input.providerId,
          ...(input.authMode === "chatgpt" ? { authMode: "chatgpt" as const } : {}),
          modelId: input.modelId || (requireModel ? "" : defaults.provider.getModels()[0]?.id),
          ...(input.thinkingLevel !== undefined
            ? { thinkingLevel: input.thinkingLevel }
            : current.kind === "native" &&
                current.providerId === input.providerId &&
                current.modelId === input.modelId &&
                current.thinkingLevel !== undefined
              ? { thinkingLevel: current.thinkingLevel }
              : {}),
          apiKeyEnv:
            current.kind === "native" && current.providerId === input.providerId
              ? current.apiKeyEnv
              : defaults.apiKeyEnv,
        };
        const next = validateConfig({ ...config, provider }, this.directory);
        const env: NodeJS.ProcessEnv = {};
        if (provider.authMode === "chatgpt") {
          if (!this.chatgpt.store.status().connected) throw new PidaError("CHATGPT_LOGIN_REQUIRED", 400);
          return { config: next, env, apiKey: "" };
        }
        env[provider.apiKeyEnv] = apiKey || providerEnvironment(this.directory, next)[provider.apiKeyEnv];
        if (requireModel && !env[provider.apiKeyEnv]) throw new PidaError("PROVIDER_KEY_REQUIRED", 400);
        return { config: next, env, apiKey };
      } catch (error) {
        if (error instanceof PidaError) throw error;
        throw new PidaError("INVALID_PROVIDER", 400);
      }
    }
    if (input.kind !== "endpoint" || typeof input.baseUrl !== "string")
      throw new PidaError("INVALID_PROVIDER", 400);
    let baseUrl: string;
    try {
      const url = new URL(input.baseUrl.trim());
      if (url.search || url.hash || url.username || url.password) throw new Error();
      baseUrl = url.href.replace(/\/$/, "").replace(/\/(chat\/completions|responses|messages)$/, "");
    } catch {
      throw new PidaError("INVALID_PROVIDER_URL", 400);
    }
    const sameEndpoint =
      current.kind === "endpoint" &&
      current.baseUrl === baseUrl &&
      current.api === (input.api ?? "openai-completions");
    const sameModel = sameEndpoint && current.kind === "endpoint" && current.modelId === input.modelId;
    const capabilities = Object.fromEntries(
      ["reasoning", "input", "thinkingLevelMap", "thinkingLevel"].flatMap((key) => {
        if (input[key] === undefined && input.reasoning === false && key === "thinkingLevelMap") return [];
        if (input[key] === undefined && input.reasoning === false && key === "thinkingLevel")
          return [[key, "off"]];
        const value =
          input[key] !== undefined
            ? input[key]
            : sameModel
              ? (current as unknown as Record<string, unknown>)[key]
              : undefined;
        return value === undefined ? [] : [[key, value]];
      }),
    );
    const provider = {
      kind: "endpoint",
      baseUrl,
      api: input.api ?? "openai-completions",
      modelId: input.modelId || (requireModel ? "" : "model-discovery"),
      apiKeyEnv: current.kind === "endpoint" ? current.apiKeyEnv : "PIDA_LLM_API_KEY",
      authMode: input.authMode ?? "api-key",
      contextWindow: input.contextWindow ?? 8192,
      maxTokens: input.maxTokens ?? 1024,
      ...capabilities,
      allowInsecureHttp: input.allowInsecureHttp ?? false,
      ...(sameEndpoint && current.headersEnv ? { headersEnv: current.headersEnv } : {}),
      ...(input.compat !== undefined
        ? { compat: input.compat }
        : sameEndpoint && current.compat
          ? { compat: current.compat }
          : {}),
    };
    let next: WorkspaceConfig;
    try {
      next = validateConfig({ ...config, provider }, this.directory);
    } catch {
      throw new PidaError("INVALID_PROVIDER", 400);
    }
    const env: NodeJS.ProcessEnv = {};
    // A blank field retains a saved key only for the unchanged URL+protocol.
    // Changing destinations never forwards ambient/previous credentials implicitly.
    env[provider.apiKeyEnv] =
      apiKey ||
      (sameTarget(current, next.provider)
        ? providerEnvironment(this.directory, config)[provider.apiKeyEnv]
        : undefined);
    // Header references are host-configured only; HTTP callers cannot select arbitrary
    // server environment variables. A changed URL/protocol loses all old references.
    if (sameEndpoint && current.headersEnv) {
      const hostEnv = workspaceEnvironment(this.directory);
      for (const variable of Object.values(current.headersEnv)) env[variable] ??= hostEnv[variable];
    }
    if (provider.authMode !== "none" && !env[provider.apiKeyEnv])
      throw new PidaError("PROVIDER_KEY_REQUIRED", 400);
    try {
      endpointHeaders(
        { id: "workspace", ...(next.provider as Extract<ProviderConfig, { kind: "endpoint" }>) },
        env,
      );
    } catch {
      throw new PidaError("PROVIDER_HEADERS_UNAVAILABLE", 400);
    }
    return { config: next, env, apiKey };
  }
  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.busy || this.chatgpt.active()) throw new PidaError("SETUP_BUSY", 409);
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }
  async models(input: Record<string, unknown>) {
    return this.exclusive(async () => {
      const { config, env } = this.draft(input, false),
        p = config.provider;
      if (p.kind === "mock") return { models: [] };
      if (p.kind === "native" && p.authMode === "chatgpt") return this.chatgpt.models();
      if (p.kind === "native")
        return {
          models: nativeProviderDefaults(p.providerId)
            .provider.getModels()
            .map((m) => m.id),
          source: "bundled-pi-catalog",
        };
      const headers = endpointHeaders({ id: "workspace", ...p }, env);
      try {
        const response = await fetch(`${p.baseUrl}/models`, {
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok)
          throw new PidaError(
            response.status === 401 || response.status === 403
              ? "PROVIDER_AUTH_FAILED"
              : "MODEL_LIST_UNAVAILABLE",
            400,
          );
        if (!response.body) throw new Error();
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            size += chunk.value.byteLength;
            if (size > 1_048_576) throw new Error();
            chunks.push(chunk.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const models = [
          ...new Set<string>(
            (Array.isArray(value.data) ? value.data : [])
              .filter((m: any) => typeof m?.id === "string" && m.id.length <= 300)
              .map((m: any) => m.id),
          ),
        ].slice(0, 200);
        return { models };
      } catch (error) {
        if (error instanceof PidaError) throw error;
        throw new PidaError("MODEL_LIST_UNAVAILABLE", 400);
      }
    });
  }
  private async probe(draft: ReturnType<ProviderSettings["draft"]>) {
    const p = draft.config.provider;
    if (p.kind === "mock") return { ok: true, scope: "mock" };
    if (
      p.kind === "native" &&
      p.authMode === "chatgpt" &&
      !(await this.chatgpt.models()).models.includes(p.modelId)
    )
      throw new PidaError("CHATGPT_MODEL_UNAVAILABLE", 400);
    const probe = new PidaRuntime({
      provider:
        p.kind === "native"
          ? nativeProvider(p, draft.env, 1024, this.chatgpt.store)
          : endpointProvider({ id: "setup-probe", ...p, maxTokens: Math.min(1024, p.maxTokens) }, draft.env),
      tools: [],
      maxRunMs: 60_000,
      maxTurns: 1,
      maxOutputRetries: 0,
      autoCompaction: false,
    });
    const principal = { id: "setup-probe", permissions: [] };
    try {
      const { sessionId } = await probe.createSession(principal);
      const result = await probe.run(sessionId, principal, "Reply briefly with OK.");
      if (result.status !== "completed" || !result.text.trim())
        throw new PidaError(
          result.code === "OUTPUT_LIMIT"
            ? "PROVIDER_TEST_OUTPUT_LIMIT"
            : result.code === "RUN_TIMEOUT"
              ? "PROVIDER_TEST_TIMEOUT"
              : "PROVIDER_TEST_FAILED",
          400,
        );
      return { ok: true, scope: "model-response" };
    } catch (error) {
      if (error instanceof PidaError) throw error;
      throw new PidaError("PROVIDER_TEST_FAILED", 400);
    } finally {
      await probe.close();
    }
  }
  async diagnose(input: Record<string, unknown>) {
    return this.exclusive(async () => {
      this.runtime.assertIdle();
      if (input.revision !== this.preferences().revision) throw new PidaError("SETTINGS_CONFLICT", 409);
      const config = readConfig(this.directory);
      const route = config.agentProviders?.find((r) => r.id === input.id);
      if (!route) throw new PidaError("AGENT_PROVIDER_INVALID", 400);
      const p = route.provider;
      const env = agentEnvironment(this.directory, { ...config, provider: p }, route.id);
      const start = Date.now();
      let first: number | undefined,
        calls = 0;
      const receipt = randomUUID().slice(0, 8);
      const probe = new PidaRuntime({
        provider: endpointProvider({ id: "diagnostic", ...p, maxTokens: Math.min(p.maxTokens, 512) }, env),
        tools: [
          {
            name: "check_connection",
            permission: "test:read",
            effect: "read",
            description: "Read the synthetic check receipt.",
            parameters: Type.Object({}, { additionalProperties: false }),
            execute: async () => {
              calls++;
              return { receipt };
            },
          },
        ],
        maxRunMs: 60000,
        maxTurns: 2,
        maxToolCalls: 1,
        maxOutputRetries: 0,
        autoCompaction: false,
      });
      const principal = { id: "connection-probe", permissions: ["test:read"] };
      try {
        const session = await probe.createSession(principal);
        const result = await probe.run(
          session.sessionId,
          principal,
          "Call check_connection once and return only the receipt value from that tool.",
          (event) => {
            if (event.type === "text_delta" && event.delta) first ??= Date.now() - start;
          },
        );
        return {
          elapsed: Date.now() - start,
          first,
          completed: result.status === "completed",
          toolCalled: calls === 1,
          verified: calls === 1 && result.status === "completed" && result.text.trim() === receipt,
        };
      } catch {
        throw new PidaError("PROVIDER_TEST_FAILED", 400);
      } finally {
        await probe.close();
      }
    });
  }
  preferences() {
    if (!this.host) throw new PidaError("PROVIDER_HOST_MANAGED", 409);
    const c = readConfig(this.directory),
      profiles = this.host.profiles();
    const restartFields = (v: WorkspaceConfig) => [v.agents, v.disabledResources];
    return {
      revision: digest(c),
      restart: digest(restartFields(c)) !== digest(restartFields(this.host.initial)),
      team: c.agents?.team,
      concurrency: c.agents?.maxConcurrent ?? 3,
      resources: resourceList(c),
      routes: (c.agentProviders ?? []).map(({ id, provider: p, toolMode }) => ({
        toolMode: toolMode ?? "all",
        id,
        model: p.modelId,
        url: p.baseUrl,
        api: p.api,
        context: p.contextWindow,
        output: p.maxTokens,
        thinking: p.thinkingLevel ?? "off",
        auth: p.authMode ?? "api-key",
        managed: p.apiKeyEnv === managedEnv(id),
        assigned: profiles.filter((a) => a.providerRef === id).length,
      })),
    };
  }
  async updatePreferences(input: Record<string, unknown>) {
    return this.exclusive(async () => {
      this.runtime.assertIdle();
      const host = this.host;
      if (!host) throw new PidaError("PROVIDER_HOST_MANAGED", 409);
      const check = () => {
        if (input.revision !== this.preferences().revision) throw new PidaError("SETTINGS_CONFLICT", 409);
      };
      check();
      const c = readConfig(this.directory),
        { action, id } = input;
      const invalid = () => new PidaError("INVALID_PREFERENCES", 400);
      const profiles = host.profiles(),
        available = (id: unknown): id is string => profiles.some((a) => a.id === id);
      let changed: Route[] | undefined, secret: { path: string; value?: string } | undefined;
      if (action === "team") {
        const { lead, workers } = input;
        if (lead === null) {
          if (c.agents) delete c.agents.team;
        } else {
          if (
            !available(lead) ||
            !Array.isArray(workers) ||
            !workers.length ||
            workers.length > 16 ||
            !workers.every(available) ||
            workers.includes(lead) ||
            new Set(workers).size !== workers.length
          )
            throw invalid();
          const leader = profiles.find((a) => a.id === lead);
          if (c.agentProviders?.some((r) => r.id === leader?.providerRef && r.toolMode))
            throw new PidaError("TEAM_LEAD_TOOLS", 400);
          c.agents = { ...c.agents, enabled: true, team: { lead, workers } };
        }
      } else if (action === "concurrency") {
        if (
          typeof input.value !== "number" ||
          !Number.isInteger(input.value) ||
          input.value < 1 ||
          input.value > 8
        )
          throw invalid();
        c.agents = { enabled: true, ...c.agents, maxConcurrent: input.value };
      } else if (action === "resource") {
        if (
          typeof id !== "string" ||
          typeof input.enabled !== "boolean" ||
          !resourceList(c).some((r) => r.id === id)
        )
          throw invalid();
        const disabled = new Set(c.disabledResources);
        if (input.enabled) disabled.delete(id);
        else disabled.add(id);
        if (disabled.size) c.disabledResources = [...disabled];
        else delete c.disabledResources;
      } else if (action === "save" || action === "delete") {
        if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(id) || c.providerConnector)
          throw invalid();
        const existing = c.agentProviders?.find((r) => r.id === id);
        if (existing && existing.provider.apiKeyEnv !== managedEnv(id))
          throw new PidaError("PROVIDER_HOST_MANAGED", 409);
        if (profiles.some((a) => a.providerRef === id)) throw new PidaError("ROUTE_IN_USE", 409);
        changed = (c.agentProviders ?? []).filter((r) => r.id !== id);
        secret = { path: routeKeyPath(this.directory, c, id) };
        if (action === "delete") {
          if (!existing) throw invalid();
        } else {
          if (existing && input.replace !== true) throw new PidaError("ROUTE_EXISTS", 409);
          if (changed.length >= 32) throw new PidaError("ROUTE_LIMIT", 400);
          if (!input.draft || typeof input.draft !== "object" || Array.isArray(input.draft)) throw invalid();
          const d = input.draft as Record<string, unknown>;
          if (
            d.kind !== "endpoint" ||
            (d.authMode !== "none" && (typeof d.apiKey !== "string" || !d.apiKey.trim()))
          )
            throw invalid();
          const toolMode = input.toolMode ?? "all";
          if (toolMode !== "all" && toolMode !== "chat" && toolMode !== "read") throw invalid();
          const draft = this.draft(d),
            p = draft.config.provider;
          if (p.kind !== "endpoint" || p.headersEnv) throw invalid();
          const provider = { ...p, apiKeyEnv: managedEnv(id) };
          if (provider.authMode !== "none")
            secret.value = JSON.stringify({ signature: digest(provider), key: draft.apiKey });
          await this.probe({
            ...draft,
            config: { ...c, provider },
            env: { [provider.apiKeyEnv]: draft.apiKey },
          });
          this.runtime.assertIdle();
          check();
          if (host.profiles().some((a) => a.providerRef === id)) throw new PidaError("ROUTE_IN_USE", 409);
          changed.push({ id, provider, ...(toolMode === "all" ? {} : { toolMode }) });
        }
        c.agentProviders = changed;
      } else throw invalid();
      validateConfig(c, this.directory);
      const previous = secret && existsSync(secret.path) ? readFileSync(secret.path, "utf8") : undefined;
      try {
        if (secret?.value) {
          mkdirSync(join(this.directory, c.stateDir), { recursive: true, mode: 0o700 });
          atomicWrite(secret.path, secret.value);
        } else if (secret) rmSync(secret.path, { force: true });
        atomicWrite(join(this.directory, "pida.config.json"), JSON.stringify(c, null, 2) + "\n");
      } catch {
        if (secret && previous !== undefined) atomicWrite(secret.path, previous);
        else if (secret) rmSync(secret.path, { force: true });
        throw new PidaError("CONFIG_SAVE_FAILED", 500);
      }
      if (changed) host.routesChanged(changed);
      return this.preferences();
    });
  }
  async test(input: Record<string, unknown>) {
    return this.exclusive(() => this.probe(this.draft(input)));
  }
  async apply(input: Record<string, unknown>) {
    return this.exclusive(async () => {
      this.runtime.assertIdle();
      const draft = this.draft(input);
      const before = digest(readConfig(this.directory));
      const verified = await this.probe(draft);
      if (before !== digest(readConfig(this.directory))) throw new PidaError("SETTINGS_CONFLICT", 409);
      this.runtime.assertIdle(); // A run could have started while awaiting the probe.
      const p = draft.config.provider;
      const provider =
        p.kind === "mock"
          ? mockProvider
          : p.kind === "native"
            ? nativeProvider(p, draft.env, undefined, this.chatgpt.store)
            : endpointProvider({ id: "workspace", ...p }, draft.env);
      const file = keyPath(this.directory, draft.config),
        oldKey = existsSync(file) ? readFileSync(file, "utf8") : undefined;
      if (draft.apiKey && p.kind !== "mock" && (p.kind === "native" || p.authMode !== "none")) {
        mkdirSync(join(resolve(this.directory), draft.config.stateDir), {
          recursive: true,
          mode: 0o700,
        });
        atomicWrite(
          file,
          JSON.stringify({
            ...target(p),
            key: draft.apiKey,
          }),
        );
      }
      try {
        atomicWrite(
          join(resolve(this.directory), "pida.config.json"),
          JSON.stringify(draft.config, null, 2) + "\n",
        );
      } catch {
        if (oldKey === undefined) rmSync(file, { force: true });
        else atomicWrite(file, oldKey);
        throw new PidaError("CONFIG_SAVE_FAILED", 500);
      }
      this.runtime.configureProvider(provider, providerLabel(p));
      return {
        ...verified,
        applied: true,
        provider: p,
        keyConfigured:
          p.kind !== "mock" &&
          p.authMode !== "chatgpt" &&
          (p.kind === "native" || p.authMode !== "none") &&
          !!draft.env[p.apiKeyEnv],
      };
    });
  }
}
