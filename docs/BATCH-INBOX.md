# Background delegation and work reports

This SDK extension combines native child admission and a required batch join.
The coordinator ends its current run after registration. Once all required children
succeed, the supervisor schedules a continuation in the coordinator session.
A tool result or continuation is not an independent acceptance check.

## Standalone workspace

Enable agents, start the workspace and create the lead and workers with
`client.createAgent({name, role, providerRef})`. Choose configured provider
references or omit them to inherit the workspace model. Persist the returned
IDs. Set this section in `pida.config.json` with real IDs and restart.

```json
{"agents":{"enabled":true,"team":{"lead":"LEAD_ID","workers":["ANALYST_ID","REVIEWER_ID"]}}}
```

Submit a request via `client.enqueueAgentJob(lead.id,{input,requestId})` and
include the worker IDs and roles in the instructions. Inspect
`client.workInbox()` and the individual jobs for outcomes. The team setting
only restricts the batch tool. Existing single-job tools retain their own
permissions. Omit team to disable batch admission. External analysis requires
separate host wiring. Interactive terminal sessions remain independent.

## Host wiring

Use the existing supervisor and registered agents. Add the batch tool only to the
coordinator runtime. Keep the worker allowlist under host control.

```js
import { createBatchDelegationTool } from "pida-core";
const batch = createBatchDelegationTool(supervisor, lead.id, [analyst.id, reviewer.id]);
// Include batch in the lead runtime's tools. Grant agent:delegate to its principal.
// The analyst runtime may separately receive the approved delegate_work tool.
```

See [analysis delegation](ANALYSIS-DELEGATION.md) for worker setup. The coordinator
runs as a native job. It may invoke agent_delegate_batch once per parent job with
one to sixteen required assignments. Model input example (synthetic IDs):

```json
{"assignments":[{"agentId":"00000000-0000-4000-8000-000000000001","input":"Analyze the parser."},{"agentId":"00000000-0000-4000-8000-000000000002","input":"Review the acceptance criteria."}]}
```

The host enforces ancestry, membership, admission limits and request identity.
Job creation is staged synchronously with the join. Failure before persistence
discards staged jobs. A storage fault requires reopening the supervisor. Matching
retries return the original join. Changed assignments conflict. Only existing
native jobs enter the join. Never substitute process IDs or external session IDs.
Use ordinary agent_delegate and agent_join for optional children.

Parallel activity requires independent workspace leases and free execution
slots. Shared workspaces remain serialized. A separate agent can handle an
unrelated question while the workers run. Concurrent writes into a single
conversation are not provided.

## Reconnect and acknowledge

With pida:agents access, call GET /v1/organizations/inbox or client.workInbox().
The reports array contains one entry per retained terminal work session of the
caller, including failed, cancelled, expired and unknown outcomes. Entries hold
IDs, recorded status and a read flag only. Fetch details using getWorkSession
and getAgentJob. Check currentAcceptance separately before relying on a result.

```js
const { reports } = await client.workInbox();
for (const report of reports.filter(r => !r.read)) {
  await displayOnce(report.id, await client.getWorkSession(report.workSessionId));
  await client.acknowledgeWorkReport(report.id);
}
```

POST /v1/organizations/inbox/{id}/ack with an empty JSON object is idempotent.
Read status is shared by clients of the same owner. Persist display IDs locally
if a crash between rendering and acknowledgment would cause duplicate notices.
The inbox is pulled on demand. No push service or background network polling is installed.
