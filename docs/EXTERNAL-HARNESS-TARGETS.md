# External harness targets

This document is for authors of an external agent harness that addresses terminal coding agents through a terminal supervisor. It describes addressing, capability declaration, and dispatch semantics from [AGENT-SESSION-CONTRACT-v0.1.md](AGENT-SESSION-CONTRACT-v0.1.md) sections 8 and 9. Pida does not run, spawn, or talk to external processes in this slice; it supplies shared types and validators only.

## Target address

A harness selects one registered external agent with four fields:

```json
{
  "supervisor_id": "sup-local",
  "org_id": "org-1",
  "agent_id": "agent-a",
  "kind": "grok"
}
```

- `supervisor_id` is a harness-local alias for one terminal supervisor instance (`^[a-z][a-z0-9_-]{0,31}$`).
- `org_id` and `agent_id` are opaque supervisor-issued identifiers (`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$`).
- `kind` is one of `claude-code`, `codex`, `grok`, or `agy` (see contract section 3).

`parseExternalHarnessTarget` in `src/external-harness-contract.ts` validates this shape.

## Capability declaration (`external-harness.capabilities/0.1`)

Before integration, the harness publishes what it can observe and control for a target:

| Field | Meaning |
| --- | --- |
| `status` | `agent-reported` when OSC 7501 (or equivalent) status is available; otherwise `none`. |
| `resume` | `reported`, `kind-default`, or `none` per contract section 3. |
| `prompt` | `digest-bound-dispatch` when section 9 dispatch is supported; otherwise `none`. |
| `wait` / `cancel` | Whether bounded wait and cancel are available. |
| `tool_authorization` | Always `unavailable` for external agents in v0.1. |
| `event_visibility` | `status-only` in v0.1 (no full transcript export). |

Unknown or unsupported capabilities must be stated explicitly; validators reject undeclared enum values and any `tool_authorization` value other than `unavailable`.

## Dispatch semantics (section 9)

Prompt delivery is receipt-based:

1. The caller builds `{request_id, dispatch_receipt_id, target, payload_digest, expires_at}` where `payload_digest` is `sha256:<hex>` over the exact bytes to write and `request_id` is an idempotency key.
2. Delivery rules (enforced by the supervisor, not pida): digest match, unexpired unused receipt, agent status `idle` or queued from `working`; `blocked` is refused; `unknown` requires human confirmation.
3. Receipt states include `queued`, `delivered`, `unknown`, and stable error codes such as `DISPATCH_EXPIRED` and `DISPATCH_DIGEST_MISMATCH`.
4. A timeout or `unknown` outcome never proves that nothing was written; read agent state before retrying the same prompt.

`parseDispatchRequest` checks structure, identifier patterns, digest form, and `expires_at` per [validators/EXTERNAL-HARNESS.md](validators/EXTERNAL-HARNESS.md).

## What pida claims and does not claim

| Claim | Does not claim |
| --- | --- |
| Validators for target, capability, and dispatch documents | Tool-level authorization for external agents |
| Alignment with the shared agent session contract | Inferring success, idle, or cache hits from missing telemetry |
| Types for receipt states defined in section 9 | Runtime wiring to a supervisor or PTY broker |

Pida's in-process per-tool permission checks do not govern an external process. See [ARCHITECTURE.md](ARCHITECTURE.md) and [HARNESS-ADOPTION-STRATEGY.md](HARNESS-ADOPTION-STRATEGY.md) for the broader harness strategy.

## Relation to the minimal integration contract

[HARNESS-ADOPTION-STRATEGY.md](HARNESS-ADOPTION-STRATEGY.md) defines a minimal integration surface for external harnesses: start a task, stream supported events, cancel, obtain outcome and evidence references, identify backend and version, and declare capabilities. External integration is planned, not implemented. This slice adds the addressing and capability declaration for long-running terminal agents that a terminal supervisor runs—distinct from one-shot JSON program proxies ([PROGRAM-PROXIES.md](PROGRAM-PROXIES.md)).