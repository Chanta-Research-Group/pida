import test from "node:test";
import assert from "node:assert/strict";
import { AgentWorkspaceController } from "../dist/agent-workspace-controller.js";
import { WorkspaceLayout } from "../dist/workspace-layout.js";

const id = () => crypto.randomUUID();
function setup() {
  const a = { id: id(), sessionId: id(), name: "same" };
  const b = { id: id(), sessionId: id(), name: "same" };
  const jobs = [];
  const client = {
    async getAgentOverview() {
      return { scopeId: "demo", agents: [a,b].map(profile => ({
        profile: {...profile}, jobs: jobs.filter(j => j.agentId === profile.id)
      })) };
    },
    async getAgentJob(agentId, jobId) { return jobs.find(j => j.id === jobId); },
    async enqueueAgentJob(agentId, input) {
      const job = { ...input, id: id(), agentId, sessionId: a.sessionId };
      jobs.push(job);
      return job;
    }
  };
  return { a,b,jobs,client };
}
test("pin legacy layout, swap during delivery and refuse stale session after reconnect", async t => {
  const {a,b,jobs,client} = setup();
  const old = new WorkspaceLayout(), first = old.panes[0].id;
  old.bind(first,{agentId:a.id,view:"chat"});
  const c = new AgentWorkspaceController(client,{pollMs:0,loadLayout:()=>old.serialize()});
  t.after(()=>c.close());
  await c.start();
  assert.equal(c.layout.find(first).binding.sessionId,a.sessionId);
  const second = c.layout.split(first,"horizontal").id;
  c.bind(second,{agentId:b.id,view:"chat"});
  c.setDraft(second,"한글 초안");
  c.setDraft(first,"A");
  const sending = c.submit(first);
  c.layout.swap(first,second);
  await sending;
  assert.equal(c.job(first).input,"A");
  assert.equal(c.job(second),undefined);
  assert.equal(c.draft(second),"한글 초안");
  const saved = c.layout.serialize();
  assert.ok(!saved.includes("한글 초안"));
  c.close();
  a.sessionId = id();
  const next = new AgentWorkspaceController(client,{pollMs:0,loadLayout:()=>saved});
  t.after(()=>next.close());
  await next.start();
  assert.equal(next.entry(first),undefined);
  assert.equal(next.job(first),undefined);
  next.setDraft(first,"stale");
  await next.submit(first);
  assert.equal(jobs.length,1);
});
test("two panels share pending delivery, not drafts or automatic retries",async t=>{
  const {a,client}=setup();
  let calls=0;
  client.enqueueAgentJob=async()=>{ calls++; throw Error("lost acknowledgement"); };
  const c=new AgentWorkspaceController(client,{pollMs:0});
  t.after(()=>c.close());
  await c.start();
  const first=c.layout.panes[0].id;
  c.bind(first,{agentId:a.id,view:"chat"});
  const second=c.layout.split(first,"horizontal").id;
  for (const p of [first,second]) c.setDraft(p,"repeat");
  await Promise.all([c.submit(first),c.submit(second)]);
  assert.equal(c.isUncertain(second),true);
  c.layout.closePane(first);
  await c.submit(second);
  assert.equal(calls,1);
  assert.equal(c.draft(second),"repeat");
});
