# Optional analysis delegation

The SDK exports a host factory for one assigned agent and one approved source snapshot.
It does not install a CLI, register tools by default, or grant access to a project.
Use a trusted host with a dedicated private state directory outside the target, a
read-only isolated checkout and a restricted provider environment. The host is
responsible for preventing changes to the snapshot during execution and verifying
its revision. OpenCode plan mode alone does not isolate code or restrict networking.

```js
import { createAnalysisDelegation, openCodeAnalysis } from "pida-core";

export function analysisTool(host) {
  return createAnalysisDelegation({
    directory: host.privateLedger,
    workspaceId: host.workspaceId,
    agentId: host.assignedAgentId,
    targetRef: "source",
    adapter: openCodeAnalysis({
      executable: host.approvedBinary,
      checkout: host.isolatedSnapshot,
      env: host.cliEnvironment,
      timeoutMs: 60000,
      isolatedHost: true
    }),
    authorize(ctx) {
      // Synchronous current authorization and snapshot check. Return undefined on denial.
      return host.resolveAnalysisGrant(ctx.principal.id, ctx.sessionId, ctx.taskId);
    }
  });
}
```

Register the returned tool in PidaRuntime.tools and grant delegate:analyze only to
approved principals. For each approved logical analysis the host must provide
a stable { requestId, revision } across retries, including after restart. Allocate
a fresh request ID for a new task. Never derive it solely from a run or tool call.
Start a new analysis with this payload.

```json
{"capability":"code.analyze","mode":"new","targetRef":"source","instruction":"Describe the parser."}
```

The private ledger stores the first dispatch context, input digest and bounded
report. Protect reports as private data. One instance coalesces concurrent requests.
A competing process seeing an incomplete record gets DELEGATION_UNKNOWN. Check
external effects before resolving interruptions. Never delete a receipt to retry.
An identical completed request reuses its unverified report after authorization.
A changed input or revision under that key conflicts. No edit, automatic
replay or acceptance of model claims is provided. Cancellation cannot guarantee
termination of a remote service or Windows descendants.

Run node --test test/analysis-delegation.test.mjs after building. To run the
additional loopback check set OPENCODE_TEST_BIN to an approved absolute native
executable and run node --test scripts/check-opencode-analysis.mjs. It uses a
temporary Git repository and synthetic model responses, not production credentials.

## Exact follow-up

If the result includes a resumeRef, the host can authorize a fresh logical request
in the same Pida session. Pass the previous result's opaque reference verbatim.

```js
const followUp = {
  capability: "code.analyze", mode: "resume", targetRef: "source",
  resumeRef: previous.resumeRef, instruction: "Which tests cover that case?"
};
```

The grant revision, principal, workspace, assigned agent, local session, target
and adapter binding must still match. Keep the OpenCode executable path, working
directory and environment stable. The host must pin executable contents, CLI
configuration, account and snapshot outside the ledger. A reference grants no
authority by itself. Retain the whole chain of private receipts and the CLI's
own session data. Do not branch from an old receipt. Each receipt permits one
successor, including when a launch has an uncertain outcome. Replay the same
logical request to retrieve its completed report. A stale branch or an interrupted
dispatch requires inspection. There is no fallback to the latest or a new session.

Existing analyze-only adapters still handle new requests. Adapters advertising
turn must supply a stable binding and return a nonempty sessionId and report.
The adapter must insist on that same ID when resuming. Only the host ledger
stores the external identifier as metadata. Treat report contents as untrusted.
Pre-upgrade OpenCode receipts lack a binding and cannot be resumed or reused
under the new binding. Do not automatically resubmit such requests.

For future transports, negotiate capabilities at connection time (for example
ACP session loading). Intersect them with explicit host policy and verified
adapter behavior. Keep edit, command execution, cancellation and verification
as separate capabilities. The adapters below use native, noninteractive CLIs.

## Host-approved adapter selection

The foreground command in [the CLI reference](COMMANDS.md) hands the current
terminal to a human operator. It does not create a delegation, capture keystrokes,
parse screen output or answer approval prompts. The SDK path below uses a separate
private CLI home and isolated checkout per approved profile. Do not open a managed
session interactively during a delegation.

| adapterId | SDK factory | Native program | Analysis transport |
| --- | --- | --- | --- |
| opencode | openCodeAnalysis | opencode | run, JSON events, plan |
| codex | codexAnalysis | codex | exec, read-only sandbox, JSON events |
| claude-code | claudeCodeAnalysis | claude | print, plan, JSON result |
| grok-build | grokBuildAnalysis | grok | single turn, plan requested, JSON result |
| deepseek-harness | deepSeekHarnessAnalysis | dsh | headless, read-only preset, JSON events |

```js
import {
  createAnalysisDelegation, openCodeAnalysis, codexAnalysis,
  claudeCodeAnalysis, grokBuildAnalysis, deepSeekHarnessAnalysis
} from "pida-core";

export function buildReviewTool(host) {
  return createAnalysisDelegation({
    directory: host.privateLedger, workspaceId: host.workspaceId,
    agentId: host.assignedAgentId, targetRef: "source",
    adapter: openCodeAnalysis(host.profiles.opencode),
    alternatives: [
      codexAnalysis(host.profiles.codex),
      claudeCodeAnalysis(host.profiles.claude),
      grokBuildAnalysis(host.profiles.grok),
      deepSeekHarnessAnalysis(host.profiles.dsh)
    ],
    authorize(ctx, adapterId) {
      return host.resolveAnalysisGrant(ctx.principal.id, ctx.sessionId, ctx.taskId, adapterId);
    }
  });
}
```

Each profile supplies the absolute executable, checkout, restricted env and
isolatedHost acknowledgement shown above. Include only provisioned adapters.
The host must enforce read-only access and network policy independently of CLI
flags. CLI versions may change permission defaults or load local configuration.
Never forward the parent environment or give the model access to these profiles.

```json
{"capability":"code.analyze","mode":"new","targetRef":"source","adapterId":"grok-build","instruction":"Find the parser tests."}
```

Omitting adapterId selects the primary adapter. For a follow-up send the same
adapterId and the previous resumeRef. Each separate review needs a fresh host
request ID. A missing or denied adapter fails without routing the task elsewhere.
A successful CLI response remains pending independent verification.

After building, set the absolute executable paths in CODEX_TEST_BIN, CLAUDE_TEST_BIN,
GROK_TEST_BIN and DSH_TEST_BIN, then run `node --test scripts/check-coding-analysis.mjs`.
Unset entries skip. The fixture uses disposable homes and synthetic loopback responses.
Codex requires a host that permits its read-only sandbox to initialize.
