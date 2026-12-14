# Agent session contract v0.1 (`agent-session-contract/0.1`)

Status: draft for review, 2026-12-05. This table is the single source of identifiers and vocabularies for four parallel pull requests (a terminal supervisor, an identity store, an agent harness, and a process-mining library). Each repository copies this file verbatim into its own docs and links to it from its pull request. If a row has to change, change it in all four pull requests and bump the version.

## 1. Goal and non-goals

Goal: let a user run external terminal coding agents (Claude Code, Codex, Grok Build, Antigravity CLI) side by side, see whether each one is working, blocked or idle, restore a session after a restart, let one process send a prompt to another agent, keep a persistent identity across sessions, and analyze the resulting event log.

Non-goals for this slice: reading the screen to guess a status, merging models into one conversation, tool-level authorization for external agents, and any automatic approval.

## 2. Identifiers

| Name | Owner (creates it) | Format | Notes |
|---|---|---|---|
| `org_id` | terminal supervisor | `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$` | Opaque outside the supervisor. Not the same namespace as identity-store roster ids (`org_<ULID>`). |
| `agent_id` | terminal supervisor (registration) | same pattern as `org_id` | One registered external CLI member of an organization. |
| `kind` | terminal supervisor | enum, section 3 | Selects executable and defaults. |
| `persona_agent_id` | identity store | UUID text (the store's `agent_id`) | Optional field on the registration. Not validated for existence by the supervisor today. |
| `session_id` | terminal supervisor | `sess_<32 lowercase hex>` | One run of one agent in one terminal. A resumed run gets a new `session_id` with `resumed_from` pointing to the old one. |
| `terminal_id` | PTY broker | opaque string | Valid only for one `boot_id`. |
| `boot_id` | terminal supervisor | opaque string | New value on every service start. |
| `worktree_id` | terminal supervisor | opaque string | Optional. |
| `dispatch_receipt_id` | terminal supervisor | same pattern as `org_id` | Binds a prompt to its sha256 digest and an expiry. |
| `supervisor_id` | harness side (new) | `^[a-z][a-z0-9_-]{0,31}$` | Local alias for one terminal supervisor instance; used only in target addresses. |
| `request_id` | caller | `^[A-Za-z0-9_-]{1,128}$` | Idempotency key for every mutating call. |

## 3. Kinds

| `kind` | Executable name | Typical install path | Native OSC 7501 (status) | Native OSC 7577 (resume) | Resume fallback table entry (argv after the executable) |
|---|---|---|---|---|---|
| `claude-code` | `claude` | per installer | yes | no (open feature request) | `--continue` (verify against installed help; if absent mark `none`) |
| `codex` | `codex` | per installer | yes | no | `resume --last` (verify; if absent mark `none`) |
| `grok` | `grok` | `~/.local/bin/grok` | yes since Grok Build 1.0.52 (`app` is `grok-build` before 1.0.77, `grok` after) | no | `--continue` (alias `-c`) |
| `agy` | `agy` | `~/.local/bin/agy`; Windows `%LOCALAPPDATA%\agy\bin\agy.exe` | yes since Antigravity CLI 1.4.0 (`AGY_CLI_OSC7501=off|on`, `AGY_CLI_OSC7501_MESSAGES=brief`) | no | `--continue` (alias `-c`) |

Rules: the table is fixed in code. The executable path is absolute and checked at registration, and its sha256 is stored and checked again at every spawn. Windows `.cmd` or `.bat` shims are not supported. The `app` value in a report is informational and is never used to authenticate the program.

## 4. State vocabularies and mapping

Wire states (OSC 7501, revision 0.4): `idle`, `working`, `done`, `blocked`, `error`, `clear`. `blocked` may carry `kind` = `permission` | `question` | `auth`.

Derived status: the supervisor adds `unknown` (no accepted report yet, or the root record was cleared). `unknown` is never treated as `idle` for sending a prompt unless a human confirms.

Session lifecycle (supervisor): `running`, `exited`, `interrupted`, `resumed`, `resume_failed`, `discarded`.

| Source fact | Supervisor observation `activity` | Process-mining event label | Notes |
|---|---|---|---|
| session row created | `agent.session.started` | `session_started` | |
| root status changed from A to B | `agent.status.transition` (refs `program_status` `from` and `to`) | `status_<B>` where B is one of `idle working done blocked error unknown` | Use only `agent.status.transition` for analysis. The per-state `agent.status.<state>` lines duplicate it. |
| root record cleared | `agent.status.cleared` | `status_cleared` | |
| process exited | `agent.session.exited` | `session_exited` | Working and blocked records are dropped by the protocol on exit. |
| marked interrupted after a restart | `agent.session.interrupted` | `session_interrupted` | |
| resumed | `agent.session.resumed` | `session_resumed` | |
| resume failed | `agent.session.resume_failed` | `session_resume_failed` | |
| discarded | `agent.session.discarded` | `session_discarded` | |
| prompt accepted, waiting for idle | `dispatch.receipt.queued` | `prompt_queued` | |
| prompt written to the terminal | `dispatch.receipt.delivered` | `prompt_delivered` | |
| write outcome unknown | `dispatch.receipt.unknown` | `prompt_delivery_unknown` | |
| resume command stored / cleared / refused | `agent.resume.recorded` / `.cleared` / `.rejected` | not mapped in v0.1 | |

Event attributes carried into analysis: `blocked_kind` (`permission|question|auth`, only on `status_blocked`), `status_source` (`agent-reported` or `unknown`), `resume_source` (`reported` or `kind-default`, only on `session_resumed`).

## 5. Observation envelope additions

Existing envelope (`schema_version` `0.1-draft`) keeps its fields. This slice adds one object reference to every observation that concerns a session: `{"type":"session","id":"<session_id>","qualifier":"subject"}`. When an observation concerns an agent without a session, the reference is omitted. Time: `occurred_at` and `received_at` are UTC ISO-8601 with `Z`; transitions use second precision (`time_precision: "second"`). Payload bodies, titles and messages are never stored, only `payload_digest`.

Process-mining object types (names used in the OCEL profile): `agent` (the envelope's `member` reference, value `agent_id`), `session`, `terminal`, `org`, `worktree`, `persona` (value `persona_agent_id`, only when bound).

## 6. Persona binding card (identity store, read-only)

```
{
  "schema": "persona.binding/0.1",
  "agent_id": "<UUID>",
  "store_schema": "persona_substrate.store/0.2",
  "control": "<one of the six control states> | null",
  "blocker": "<blocker code> | null",
  "pending_layer2": <int>,
  "persona_digest": "sha256:<hex> | null",
  "layer2_item_count": <int>,
  "org": {"org_id": "...", "collective_id": "...", "member_id": "...", "membership_id": "..."} | null
}
```

`persona_digest` is the sha256 over a canonical JSON of the layer-1 persona document and the sorted ids of approved layer-2 items. It changes when an approved item changes. The card contains no persona body, no goal text, no conversation. Producing the card never writes to the store.

## 7. Forwarding from the supervisor to the identity store (unchanged behavior, stated as contract)

Only when the member's forwarding switch is on, a root status of `done` or `error` becomes one identity-store event (`단계완료` = step completed, or `오류` = error) with trigger `루틴` (routine), and only when the store's live case is in control state `진행` (in progress) for the same `agent_id`. Nothing else is forwarded. In particular, a `blocked` report of kind `permission` is a terminal-side tool prompt and is never mapped to the identity store's layer-2 approval request (`승인요청`). Layer-2 approvals happen only through the store's own approval path by its owner.

## 8. External harness target and capability declaration (agent harness contract)

Target address: `{"supervisor_id","org_id","agent_id","kind"}`.

Capability declaration, `external-harness.capabilities/0.1`:

```
{
  "schema": "external-harness.capabilities/0.1",
  "target": { ...target address... },
  "backend": {"name": "<kind>", "version": "<string> | null"},
  "capabilities": {
    "status": "agent-reported" | "none",
    "resume": "reported" | "kind-default" | "none",
    "prompt": "digest-bound-dispatch" | "none",
    "wait": true | false,
    "cancel": true | false,
    "tool_authorization": "unavailable",
    "event_visibility": "status-only"
  }
}
```

Unsupported or unknown capabilities are stated explicitly. `tool_authorization` is always `unavailable` for external agents in v0.1.

## 9. Dispatch semantics (prompt from one process to an external agent)

1. The caller creates a receipt: `{request_id, dispatch_receipt_id, target, payload_digest, expires_at}` where `payload_digest` is `sha256:<hex>` of the exact bytes to be written.
2. Delivery succeeds only if the digest matches, the receipt is not expired or already used, and the agent status is `idle` (or `working`, in which case the receipt is `queued` and flushed on the next `working` to `idle` transition). Status `blocked` is refused. Status `unknown` needs `human_confirmed: true`.
3. Receipt states: `queued`, `delivered`, `unknown` (write outcome not confirmed), and the errors `DISPATCH_NOT_FOUND`, `DISPATCH_TERMINAL_MISMATCH`, `DISPATCH_ALREADY_USED`, `DISPATCH_DIGEST_MISMATCH`, `DISPATCH_EXPIRED`, `DISPATCH_HUMAN_CONFIRMATION_REQUIRED`, `DISPATCH_NOT_IDLE`, `DISPATCH_OUTCOME_UNKNOWN`.
4. A timeout or an `unknown` receipt never proves that nothing was written. Read the agent before retrying so the same prompt is not submitted twice.
5. Waiting is bounded: `until` is a non-empty subset of `idle done blocked error`, `timeout_ms` is at most 300000, and the result reports the last observed status and whether the timeout fired.

## 10. Safety invariants (all four pull requests)

1. No credential, token or key enters an environment allowlist, a log, an envelope, a fixture or a document. Env names containing `TOKEN`, `KEY`, `SECRET`, `PASSWORD`, `CREDENTIAL`, `AUTH`, `BEARER` stay forbidden.
2. The resume token for OSC 7577 stays in service memory and in the child's environment only.
3. Spawn argv comes from fixed per-kind tables or from an accepted, verified OSC 7577 record whose first element resolves to the registered executable. A report from a program never adds arguments.
4. A tool permission prompt inside an external agent is never auto-approved by the supervisor, the harness or the identity store.
5. Missing telemetry is never read as success, as idle, or as a cache hit.
6. Time is UTC with `Z` in contract fields.
7. Public repositories carry no company names, personal names, internal assistant names, machine paths, e-mail addresses or hostnames. Use neutral fixture names (`agent-a`, `org-1`).

## 11. Ownership matrix

| Row | Terminal supervisor | Identity store | Agent harness | Process-mining library |
|---|---|---|---|---|
| kinds and defaults (3) | implements | none | declares in docs | none |
| states and mapping (4) | implements `session` ref and fallbacks | none | refers | implements OCEL profile and fixture |
| envelope addition (5) | implements | none | none | consumes in profile |
| binding card (6) | later consumer | implements | none | none |
| forwarding (7) | exists, adds tests only | exists, adds continuity tests | none | none |
| capability declaration, dispatch (8, 9) | maps to existing actions | none | implements types and validators | none |

No pull request implements another repository's row. The process-mining library depends on none of the others.

## 12. Source facts (checked 2026-12-05)

- OSC 7501 Program Status Protocol 0.4: https://www.superlogical.com/rex/docs/build/program-status
- OSC 7577 Program Resume Protocol 0.5: https://www.superlogical.com/rex/docs/build/program-resume
- Programs reporting 7501 (tracker): https://areweosc7501yet.com/ lists Claude Code (2.1.295, Oct 8), Codex CLI (rust-v0.163.0, Oct 15), Grok Build (1.0.52, Oct 11), Antigravity CLI (1.4.0, Oct 16).
- Grok Build changelog: https://x.ai/changelog/build (1.0.52 added OSC 7501; 2.0.9, Dec 3, added `--resume=-N`). Resume flags: `--resume [id]`, `--continue` / `-c` (https://aiupdater.vercel.app/commands/grok-build). Installer: `curl -fsSL https://x.ai/cli/install.sh | bash`, launcher `~/.local/bin/grok` (https://daintree.org/docs/agents/grok).
- Antigravity CLI: `agy`, `-c/--continue`, `--conversation <id>` (https://antigravity.google/docs/cli/reference/), 1.4.0 release notes https://github.com/google-antigravity/antigravity-cli/releases/tag/1.4.0.
- OSC 7577 native reporters at the time of checking: Pi and Crush; Claude Code and Codex do not report it yet (https://github.com/anthropics/claude-code/issues/112408, https://github.com/herdrdev/herdr-app/issues/406). Grok Build and Antigravity CLI are not listed as reporters (not verified against their changelogs).
- Reference behavior for agent prompt and wait: https://herdr.dev/tui/docs/agent-automation/ (`agent prompt --wait`, `agent wait --until`, blocked agents refuse prompts).
- Not verified: that `claude --continue` and `codex resume --last` match the installed versions, that `grok`/`agy` answer the status query in the broker's terminal environment, that Windows ships a plain `grok.exe`.
