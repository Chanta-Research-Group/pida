// Shared, transport-independent operations for both terminal views and Web.
import type { PidaClient } from "./client.js";

export type Choice = [value: string, label: string, hint?: string];
export interface SettingsUI {
  pick(title: string, items: Choice[], note?: string): Promise<string | undefined>;
  ask(title: string, initial?: string, secret?: boolean): Promise<string | undefined>;
  busy(title: string): void;
}
type Prefs = Awaited<ReturnType<PidaClient["preferences"]>>;
type Route = Prefs["routes"][number];
const advice: Record<string, string> = {
  SETTINGS_CONFLICT: "다른 화면에서 먼저 저장했습니다. 최신 설정을 다시 열어 주세요.",
  PROVIDER_BUSY: "실행이 끝나면 다시 시도하세요.",
  PROVIDER_KEY_REQUIRED: "API 키를 먼저 입력하세요.",
  PROVIDER_AUTH_FAILED: "키 또는 로그인 상태를 확인하세요.",
  CHATGPT_LOGIN_REQUIRED: "ChatGPT 계정을 먼저 연결하세요.",
  PROVIDER_HOST_MANAGED: "호스트에서 관리하는 설정입니다.",
  PROVIDER_TEST_FAILED: "서버 실행 상태, 모델 ID와 API 형식을 확인하세요.",
  MODEL_LIST_UNAVAILABLE: "목록을 읽지 못했습니다. 모델 ID를 직접 입력할 수 있습니다.",
  INVALID_PROVIDER: "주소, 인증 방식, 문맥과 출력 한도를 확인하세요.",
  TEAM_LEAD_TOOLS: "담당자는 일괄 위임 도구가 필요합니다. 전체 도구를 쓰는 에이전트를 선택하세요.",
  ROUTE_EXISTS: "이미 등록된 이름입니다. 다른 이름을 선택하세요.",
  ROUTE_IN_USE: "기존 대화를 보호하기 위해 새 이름으로 추가하세요.",
  AGENTS_DISABLED: "이 작업공간에서 에이전트가 꺼져 있습니다.",
  WORKSPACE_RESTART_REQUIRED: "작업공간 서버를 재시작하세요.",
};
const errorText = (e: unknown) => {
  const code = (e as { code?: string })?.code ?? "CONNECTION_FAILED";
  return (advice[code] ?? "서버 연결과 권한을 확인하세요.") + " · " + code;
};
const options = (names: string[]): Choice[] => names.map((m) => [m, m]);
export const presets = [
  { name: "llama.cpp", url: "http://127.0.0.1:8080/v1", context: 4096, output: 512 },
  { name: "LM Studio", url: "http://127.0.0.1:1234/v1", context: 8192, output: 1024 },
  { name: "Ollama", url: "http://127.0.0.1:11434/v1", context: 8192, output: 1024 },
  { name: "OpenAI / Anthropic 호환 API", url: "", context: 8192, output: 1024 },
];
export async function settingsFlow(c: PidaClient, ui: SettingsUI) {
  const { pick, ask, busy } = ui;
  const info = (title: string, note: string) => pick(title, [["back", "돌아가기"]], note);
  const confirm = async (title: string, note: string) =>
    (await pick(
      title,
      [
        ["back", "취소"],
        ["yes", "확인"],
      ],
      note,
    )) === "yes";
  async function update(p: Prefs, changes: Record<string, unknown>) {
    busy("설정 확인 및 저장 중");
    const next = await c.updatePreferences({ ...changes, revision: p.revision });
    await info(
      "저장 완료",
      next.restart
        ? "팀·동시 실행·도구 변경은 작업공간 서버 재시작 후 적용됩니다."
        : "새 설정을 바로 사용할 수 있습니다.",
    );
  }
  const toolModes: Choice[] = [
    ["all", "허용된 전체 도구"],
    ["read", "읽기 도구만"],
    ["chat", "대화만 · 도구 제외"],
  ];
  const toolLabel = (mode: string) => toolModes.find(([key]) => key === mode)?.[1] ?? "";
  async function endpoint(p: Prefs, original?: Route, copy = false) {
    const presetId = original
      ? "0"
      : await pick(
          "API 연결 추가",
          presets.map((v, i) => [String(i), v.name, v.url || "주소 직접 입력"]),
        );
    if (presetId === undefined) return;
    const preset = presets[Number(presetId)]!;
    let url = original?.url ?? preset.url,
      model = original?.model ?? "",
      api: string = original?.api ?? "openai-completions",
      auth: string = original?.auth ?? (preset.url ? "none" : "api-key"),
      key = "",
      ctx = original?.context ?? preset.context,
      output = original?.output ?? preset.output,
      thinking: string = original?.thinking ?? "off",
      hint = "";
    let toolMode = original?.toolMode ?? "all";
    const draft = () => ({
      kind: "endpoint",
      baseUrl: url,
      api,
      modelId: model,
      authMode: auth,
      ...(auth === "api-key" ? { apiKey: key } : {}),
      allowInsecureHttp: url.startsWith("http://"),
      contextWindow: ctx,
      maxTokens: output,
      reasoning: thinking !== "off",
      thinkingLevel: thinking,
    });
    for (;;) {
      const action = await pick(
        original?.id ?? preset.name,
        [
          ["url", "서버 주소", url || "필수"],
          ["api", "API 형식", api],
          ["auth", "인증", auth === "none" ? "인증 없음" : key ? "키 입력됨" : "API 키 입력"],
          ["models", "모델 목록 조회", model || "서버에서 조회"],
          ["model", "모델 ID 직접 입력", model],
          ["ctx", "문맥 한도", String(ctx)],
          ["output", "최대 응답 토큰", String(output)],
          ["think", "추론 수준", thinking],
          ["tools", "에이전트 도구 범위", toolLabel(toolMode)],
          ["test", "응답 테스트", "저장하지 않음"],
          ["save", "에이전트 연결로 저장", "검사 후 등록"],
          ["default", "작업공간 기본 모델로 적용", "검사 후 변경"],
        ],
        hint || "서버 기준으로 문맥과 출력을 지정하세요. Esc로 취소합니다.",
      );
      hint = "";
      if (!action) return;
      if (action === "tools") {
        toolMode =
          (await pick(
            "에이전트 도구 범위",
            toolModes,
            "에이전트 연결에만 적용됩니다. 4K 등 짧은 문맥은 대화만으로 먼저 시험하세요.",
          )) ?? toolMode;
      } else if (action === "url") {
        const next = await ask("서버 주소 · /v1 포함", url);
        if (next !== undefined && next !== url) {
          url = next;
          key = "";
          model = "";
        }
      } else if (action === "api") {
        const next = await pick(
          "API 형식",
          options(["openai-completions", "openai-responses", "anthropic-messages"]),
        );
        if (next && next !== api) {
          api = next;
          key = "";
          model = "";
        }
      } else if (action === "auth") {
        const next = await pick("인증 방식", [
          ["none", "인증 없음"],
          ["api-key", "API 키 입력"],
        ]);
        if (next) {
          auth = next;
          key = next === "api-key" ? ((await ask("API 키", "", true)) ?? "") : "";
        }
      } else if (action === "model") model = (await ask("정확한 모델 ID", model)) ?? model;
      else if (action === "think")
        thinking = (await pick("추론 수준", options(["off", "low", "medium", "high"]))) ?? thinking;
      else if (action === "output" || action === "ctx") {
        const n = await ask(
          action === "ctx" ? "문맥 한도" : "최대 응답 토큰",
          String(action === "ctx" ? ctx : output),
        );
        if (n !== undefined) {
          if (!Number.isSafeInteger(Number(n)) || Number(n) <= 0) hint = "양의 정수를 입력하세요.";
          else if (action === "ctx") ctx = Number(n);
          else output = Number(n);
        }
      } else {
        let u: URL;
        try {
          u = new URL(url);
        } catch {
          hint = "서버 주소를 먼저 입력하세요.";
          continue;
        }
        if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
          hint = "인증정보와 쿼리가 없는 HTTP(S) 주소를 입력하세요.";
          continue;
        }
        if (auth === "api-key" && !key) {
          hint = "인증 메뉴에서 키를 입력하세요. 저장된 키는 복사되지 않습니다.";
          continue;
        }
        if (
          u.protocol === "http:" &&
          !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
          !(await confirm("암호화되지 않은 HTTP", u.origin + "에 요청을 전송합니다."))
        )
          continue;
        if (ctx <= output) {
          hint = "문맥 한도가 최대 응답보다 커야 합니다.";
          continue;
        }
        try {
          if (action === "models") {
            busy("모델 조회 중");
            const result = await c.listProviderModels(draft());
            if (!result.models.length) {
              hint = "목록이 비었습니다. 모델 ID를 직접 입력하세요.";
              continue;
            }
            model = (await pick("모델 선택", options(result.models))) ?? model;
            continue;
          }
          if (!model) {
            hint = "모델을 먼저 선택하세요.";
            continue;
          }
          const summary = [url, api, model, ctx + " / " + output, thinking].join(" · ");
          if (action === "test") {
            busy("응답 확인 중");
            const start = Date.now();
            const result = await c.testProvider(draft());
            hint = "응답 성공 · " + (Date.now() - start) + " ms · " + result.scope + " · 도구 미검증";
          } else if (action === "default") {
            if (
              !(await confirm(
                "기본 모델 변경",
                summary +
                  "\n기본 모델은 작업공간의 도구 설정을 유지합니다." +
                  "\n기본 모델을 쓰는 기존 대화가 다음 실행부터 이 서버에 전달됩니다.",
              ))
            )
              continue;
            busy("연결 확인 후 적용 중");
            await c.configureProvider(draft());
            await info("기본 모델 적용 완료", summary);
            return;
          } else {
            const id =
              original && !copy
                ? original.id
                : await ask(
                    "연결 이름 · 영문 소문자로 시작, 숫자 / - / _ 허용",
                    copy ? "" : presetId === "0" ? "llama-local" : "",
                  );
            if (id === undefined) continue;
            if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) {
              hint = "이름은 소문자로 시작하는 1~64자로 입력하세요.";
              continue;
            }
            if (
              !(await confirm(
                id + " · 연결 검사 후 저장",
                summary + " · " + toolLabel(toolMode) + "\n실제 짧은 요청 1회가 전송됩니다.",
              ))
            )
              continue;
            await update(p, { action: "save", id, replace: !!original && !copy, toolMode, draft: draft() });
            return;
          }
        } catch (e) {
          hint = errorText(e);
          if ((e as { code?: string }).code === "SETTINGS_CONFLICT") {
            await info("변경 충돌", hint);
            return;
          }
        }
      }
    }
  }
  async function cloud() {
    const s = await c.getProviderSettings();
    const provider = await pick(
      "클라우드 · 기본 모델",
      s.catalog.map((v) => [v.id, v.name, v.keyConfigured ? "API 키 등록됨" : ""]),
    );
    if (!provider) return;
    const item = s.catalog.find((v) => v.id === provider)!;
    let auth = "api-key";
    if (item.authModes?.includes("chatgpt")) {
      const mode = await pick("OpenAI 인증", [
        ["api-key", "API 키"],
        ["chatgpt", "ChatGPT 계정", s.chatgpt?.connected ? "연결됨" : "로그인"],
        ...(s.chatgpt?.connected ? [["logout", "ChatGPT 연결 해제"] as Choice] : []),
      ]);
      if (!mode) return;
      if (mode === "logout") {
        if (await confirm("로그아웃", "현재 작업공간의 로컬 인증을 해제합니다.")) await c.disconnectChatGPT();
        return;
      }
      auth = mode;
      if (mode === "chatgpt" && !s.chatgpt?.connected) {
        const login = await c.startChatGPTLogin();
        try {
          for (;;) {
            const now = await c.getChatGPTLogin(login.id);
            if (now.status === "connected") break;
            if (now.status !== "pending") {
              await info("로그인 종료", now.status);
              return;
            }
            const step = await pick(
              "브라우저에서 로그인",
              [
                ["check", "로그인 상태 확인"],
                ...(now.manualInput ? [["code", "인증 코드 입력"] as Choice] : []),
              ],
              now.authUrl ?? "로그인 주소를 준비 중입니다.",
            );
            if (!step) {
              await c.cancelChatGPTLogin(login.id);
              return;
            }
            if (step === "code") {
              const code = await ask("인증 코드", "", true);
              if (code) await c.submitChatGPTLogin(login.id, code);
            }
          }
        } catch (e) {
          await c.cancelChatGPTLogin(login.id).catch(() => {});
          throw e;
        }
      }
    }
    const apiKey =
      auth === "api-key"
        ? await ask("API 키" + (item.keyConfigured ? " · 비우면 기존 키 유지" : ""), "", true)
        : "";
    if (apiKey === undefined) return;
    const d = { kind: "native", providerId: provider, authMode: auth, apiKey };
    busy("모델 조회 중");
    const models = await c.listProviderModels(d);
    const modelId = await pick(item.name, options(models.models));
    const supported = (item.models.find((m) => m.id === modelId) as { thinkingLevels?: string[] } | undefined)
      ?.thinkingLevels;
    const level =
      modelId && supported?.length
        ? await pick("추론 수준", [["auto", "모델 기본값"], ...options(supported)])
        : "auto";
    if (!level) return;
    if (
      modelId &&
      (await confirm(
        "연결 확인 후 기본 모델로 적용",
        modelId + " · 실제 요청 1회. 기본 모델을 쓰는 대화가 이후 이 서비스에 전달됩니다.",
      ))
    ) {
      busy("연결 검사 중");
      await c.configureProvider({ ...d, modelId, ...(level === "auto" ? {} : { thinkingLevel: level }) });
      await info("적용 완료", modelId);
    }
  }
  async function team(p: Prefs) {
    const { agents } = await c.listAgents();
    if (agents.length < 2) {
      await info("팀 구성", "에이전트를 두 명 이상 생성하세요.");
      return;
    }
    const rows = agents.map((a) => [a.id, a.name, a.id.slice(0, 8)] as Choice);
    const lead = await pick("담당자 선택", [...rows, ...(p.team ? [["remove", "팀 해제"] as Choice] : [])]);
    if (!lead) return;
    if (lead === "remove") {
      if (await confirm("팀 해제", "에이전트와 대화는 보존됩니다."))
        await update(p, { action: "team", lead: null });
      return;
    }
    const workers = new Set(p.team?.workers.filter((id) => id !== lead));
    for (;;) {
      const id = await pick("작업자 선택 · " + workers.size, [
        ...rows
          .filter(([id]) => id !== lead)
          .map(([id, name, h]) => [id, (workers.has(id) ? "✓ " : "○ ") + name, h] as Choice),
        ["save", "팀 구성 저장", "재시작 필요"],
      ]);
      if (!id) return;
      if (id === "save") {
        if (!workers.size || workers.size > 16) {
          await info("작업자 수", "1~16명을 선택하세요.");
          continue;
        }
        if (
          await confirm(
            "일괄 위임 허용",
            agents
              .filter((a) => a.id === lead || workers.has(a.id))
              .map((a) => (a.id === lead ? "담당자 " : "작업자 ") + a.name + " · " + a.id.slice(0, 8))
              .join("\n"),
          )
        ) {
          await update(p, { action: "team", lead, workers: [...workers] });
          return;
        }
      } else if (workers.has(id)) workers.delete(id);
      else workers.add(id);
    }
  }
  async function agentActions(create = false) {
    const { agents, personaSources } = await c.listAgents();
    const id = create
      ? "new"
      : await pick("에이전트 · 기억", [
          ["new", "+ 에이전트 생성"],
          ...agents.map(
            (a) => [a.id, a.name, (a.providerRef ?? "기본 모델") + " · " + a.id.slice(0, 8)] as Choice,
          ),
        ]);
    if (!id) return;
    if (id === "new") {
      const name = await ask("에이전트 이름");
      if (!name) return;
      const role = await ask("역할 · 선택 사항");
      if (role === undefined) return;
      const source = personaSources
        ? await pick(
            "기억 출처",
            personaSources.sources.map((s) => [s.id, s.label]),
          )
        : undefined;
      if (personaSources && !source) return;
      const { providerRoutes = [] } = await c.getAgentOverview();
      const ref = await pick("모델 연결", [
        ["@default", "작업공간 기본 모델"],
        ...providerRoutes.map((r) => [r.id, r.id, r.model] as Choice),
      ]);
      if (!ref) return;
      const a = await c.createAgent({
        name,
        role,
        personaSourceId: source,
        providerRef: ref === "@default" ? undefined : ref,
      });
      await info("등록 완료", a.name + " · " + ref);
      return;
    }
    const a = agents.find((a) => a.id === id)!;
    const action = await pick(
      a.name,
      [
        ["rename", "이름 변경"],
        ["copy", "역할 복제 · 새 모델 선택"],
        ["memory", "기억 및 출처"],
        ["persona", "Persona 수정"],
        ["fact", "사실 추가"],
        ["pause", a.paused ? "작업 재개" : "대기열 정지"],
        ["jobs", "작업 기록"],
      ],
      a.role,
    );
    if (!action) return;
    if (action === "rename") {
      const name = await ask("이름 변경", a.name);
      if (name && name !== a.name) await c.renameAgent(id, name, a.name);
      return;
    }
    if (action === "copy") {
      const name = await ask("새 이름", a.name + " 2");
      if (!name) return;
      const role = await ask("새 에이전트 역할", a.role);
      if (role === undefined) return;
      const { providerRoutes = [] } = await c.getAgentOverview();
      const ref = await pick(
        "새 에이전트 모델",
        [["@default", "작업공간 기본 모델"], ...providerRoutes.map((r) => [r.id, r.id, r.model] as Choice)],
        "역할과 기억 출처 설정만 복제합니다. 기존 대화, 기억 내용, 권한 및 키는 복사하지 않습니다.",
      );
      if (ref)
        await c.createAgent({
          name,
          role,
          personaSourceId: a.personaSourceId,
          providerRef: ref === "@default" ? undefined : ref,
        });
      return;
    }
    if (action === "pause") {
      await (a.paused ? c.resumeAgent(id) : c.pauseAgent(id));
      return;
    }
    if (action === "jobs") {
      const { jobs } = await c.listAgentJobs(id);
      const key = await pick(
        "작업 내역",
        jobs.map((j) => [j.id, j.status, j.id.slice(0, 8)]),
      );
      if (!key) return;
      const j = await c.getAgentJob(id, key);
      const stop = ["queued", "running"].includes(j.status);
      if (
        (await pick(
          "작업 · " + j.status,
          stop ? [["stop", "작업 취소"]] : [["back", "돌아가기"]],
          j.result?.text?.slice(0, 1400) ?? j.code,
        )) === "stop" &&
        (await confirm("작업 취소", key))
      )
        await c.cancelAgentJob(id, key);
      return;
    }
    const m = await c.getAgentMemory(id);
    if (action === "memory") {
      const all: Choice[] = [
        ["persona", "Persona", m.persona?.text?.slice(0, 80)],
        ...m.experiences.map((x) => [x.id, x.kind, x.text.slice(0, 80)] as Choice),
      ];
      const key = await pick("기억 · " + m.states.length + "개 상태", all);
      const v = key === "persona" ? m.persona : m.experiences.find((x) => x.id === key);
      if (v) await info("기억과 출처", v.text + "\n" + v.sourceRefs.join(", "));
      return;
    }
    const text = await ask(
      action === "persona" ? "Persona 수정" : "사실 추가",
      action === "persona" ? m.persona?.text : "",
    );
    if (!text || !(await confirm("기억 저장", text))) return;
    if (action === "persona")
      await c.reviseAgentPersona(id, {
        expectedRevision: m.persona?.revision ?? null,
        text,
        sourceRefs: ["owner:manual"],
      });
    else await c.rememberAgentExperience(id, { kind: "fact", text, sourceRefs: ["owner:manual"] });
  }
  for (;;) {
    let selected = false;
    try {
      busy("설정 불러오는 중");
      const [p, current] = await Promise.all([c.preferences(), c.getProviderSettings()]);
      const action = await pick(
        "설정 및 운영",
        [
          ["api", "API 연결 추가", "로컬 서버 · 호환 API"],
          ["routes", "저장된 연결", p.routes.length + " / 32"],
          ["cloud", "클라우드 계정", "OAuth · API Key"],
          ["agents", "에이전트 · 기억", "생성 · Persona · 작업 내역"],
          ["team", "팀 구성", p.team ? p.team.workers.length + "명 위임" : "담당자와 작업자 선택"],
          ["inbox", "업무 수신함", "완료 · 실패 · 중단"],
          ["resources", "도구 · MCP · Skills", p.resources.length + "개 등록"],
          ["limit", "에이전트 동시 실행", String(p.concurrency)],
          ["guide", "시작 안내", "모델 연결부터 첫 에이전트까지"],
          ["health", "진단", "기본 모델 · 세션 · 연결"],
        ],
        "기본 모델  " +
          (current.provider.modelId ?? "데모") +
          (p.restart ? "\n변경 대기 중 · 작업공간 서버를 다시 시작하세요." : ""),
      );
      if (!action) return;
      selected = true;
      if (action === "guide") {
        const path = await pick(
          "1 / 2 · 연결 방식",
          [
            ["local", "로컬 서버 또는 API"],
            ["cloud", "클라우드 계정"],
            ["existing", "현재 연결 사용"],
          ],
          "대화 전체에 적용할 기본 모델 또는 에이전트별로 사용할 연결을 선택하세요.",
        );
        if (!path) continue;
        if (path === "local") await endpoint(p);
        if (path === "cloud") await cloud();
        const fresh = await c.preferences(),
          model = (await c.getProviderSettings()).provider;
        const next = await pick(
          "2 / 2 · 첫 에이전트",
          [
            ["new", "에이전트 만들기"],
            ["back", "설정으로 돌아가기"],
          ],
          "기본 모델 " + (model.modelId ?? "데모") + " · 저장된 연결 " + fresh.routes.length + "개",
        );
        if (next === "new") await agentActions(true);
      }
      if (action === "api") await endpoint(p);
      if (action === "cloud") await cloud();
      if (action === "agents") await agentActions();
      if (action === "team") await team(p);
      if (action === "routes") {
        const id = await pick(
          "저장된 연결",
          p.routes.map((r) => [r.id, r.id, r.model + " · " + r.assigned + "명"]),
          p.routes.length ? "사용 중인 연결은 복제하여 변경하세요." : "API 연결 추가에서 먼저 등록하세요.",
        );
        const r = p.routes.find((row) => row.id === id);
        if (!r) continue;
        const choices: Choice[] = [
          ["diagnose", "스트리밍 · 도구 진단", "합성 요청"],
          ["copy", "복제 · 키 제외"],
        ];
        if (!r.assigned && r.managed) choices.push(["edit", "연결 수정"], ["delete", "연결 삭제"]);
        const op = await pick(
          r.id,
          choices,
          [
            r.url,
            r.api,
            r.model,
            r.context + " / " + r.output,
            r.auth,
            toolLabel(r.toolMode),
            r.managed ? "" : "호스트 관리",
          ].join("\n"),
        );
        if (
          op === "diagnose" &&
          (await confirm(
            "모델 기능 진단",
            r.model + " · 테스트 전용 도구로 최대 두 번 호출합니다. 실제 에이전트 권한은 바뀌지 않습니다.",
          ))
        ) {
          busy("도구 응답을 확인하는 중");
          const d = await c.diagnoseRoute(r.id, p.revision);
          await info(
            "모델 진단 결과",
            [
              "실행 " + (d.completed ? "완료" : "미완료"),
              "첫 텍스트 " + (d.first === undefined ? "관측 안 됨" : d.first + " ms"),
              "도구 호출 " + (d.toolCalled ? "확인" : "미확인"),
              "도구 반환값 일치 " + (d.verified ? "통과" : "실패"),
              "전체 " + d.elapsed + " ms",
            ].join("\n"),
          );
        }
        if (op === "copy" || op === "edit") await endpoint(p, r, op === "copy");
        if (op === "delete" && (await confirm("연결 삭제", id!))) await update(p, { action: "delete", id });
      }
      if (action === "resources") {
        const id = await pick(
          "호스트에 등록된 항목",
          p.resources.map((r) => [r.id, r.id, r.enabled ? "사용 중" : "꺼짐"]),
          "켜기·끄기는 서버 재시작 후 적용됩니다.",
        );
        const r = p.resources.find((x) => x.id === id);
        if (r && (await confirm(r.enabled ? "사용 중지" : "사용 허용", r.id)))
          await update(p, { action: "resource", id, enabled: !r.enabled });
      }
      if (action === "limit") {
        const v = await pick(
          "동시 실행 에이전트",
          options(["1", "2", "3", "4", "5", "6", "7", "8"]),
          "서버 재시작 필요 · 모델 슬롯 수는 변경되지 않습니다.",
        );
        if (v) await update(p, { action: "concurrency", value: Number(v) });
      }
      if (action === "inbox") {
        const { reports } = await c.workInbox();
        const id = await pick(
          "업무 수신함",
          reports.map((r) => [r.id, (r.read ? "" : "● ") + r.status, r.workSessionId.slice(0, 8)]),
          reports.length ? "" : "수신한 보고가 없습니다.",
        );
        const r = reports.find((x) => x.id === id);
        if (
          r &&
          (await pick("업무 보고", [["read", "읽음으로 표시"]], r.status + " · " + r.jobId)) === "read"
        )
          await c.acknowledgeWorkReport(r.id);
      }
      if (action === "health") {
        const { sessions } = await c.listSessions();
        await info(
          "서버 연결됨",
          [
            "기본 모델  " + (current.provider.modelId ?? "데모"),
            "ChatGPT  " + (current.chatgpt?.connected ? "연결됨" : "미연결"),
            "대화  " + sessions.length,
            "실행 중  " + sessions.filter((s) => s.running).length,
            "저장된 연결  " + p.routes.length,
          ].join("\n"),
        );
      }
    } catch (e) {
      await info("처리하지 못했습니다", errorText(e));
      if (!selected) return;
    }
  }
}
