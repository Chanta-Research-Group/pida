import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createAnalysisDelegation, openCodeAnalysis } from "../dist/index.js";

const args = { mode:"new", capability:"code.analyze", targetRef:"source", instruction:"Check the parser" };
const ctx = { principal:{ id:"owner",permissions:["delegate:analyze"] }, sessionId:"session",
  runId:"run", taskId:"task", signal:new AbortController().signal };
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),"analysis-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  return { directory:join(root,"private"), workspaceId:"workspace", agentId:"assigned",
    targetRef:"source", authorize: c=> c.principal.id==="owner" && c.sessionId==="session"
      ? {requestId:"request",revision:"snapshot"} : undefined,
    adapter:{id:"fixture",analyze:async()=>"Synthetic report"} };
}
test("single logical dispatch across concurrent callers and reopen, with attribution",async t=>{
  const o=setup(t);
  let calls=0;
  o.adapter.analyze=async()=>{ calls++; return "Report"; };
  const tool=createAnalysisDelegation(o);
  const first=tool.execute(args,ctx);
  const duplicate=tool.execute(args,ctx);
  const [a,b]=await Promise.all([first,duplicate]);
  assert.deepEqual(a,b);
  assert.equal(a.verification,"pending");
  assert.deepEqual(await createAnalysisDelegation(o).execute(args,{...ctx,runId:"next"}),a);
  await assert.rejects(tool.execute({...args,instruction:"Different"},ctx),/CONFLICT/);
  const receipt=JSON.parse(readFileSync(join(o.directory,readdirSync(o.directory)[0],"receipt.json"),"utf8"));
  assert.equal(receipt.agentId,"assigned");
  assert.equal(receipt.taskId,"task");
  assert.equal(receipt.runId,"run");
  assert.equal(calls,1);
});
test("reject unexpected input and recheck host authority even for cached results",async t=>{
  const o=setup(t);
  let allowed=true;
  const tool=createAnalysisDelegation({...o,authorize:c=>allowed?o.authorize(c):undefined});
  for(const extra of [{path:"other"},{mode:"resume"},{targetRef:"other"},{instruction:" "}])
    await assert.rejects(tool.execute({...args,...extra},ctx),/INPUT/);
  await assert.rejects(tool.execute(args,{...ctx,sessionId:"other"}),/FORBIDDEN/);
  await assert.rejects(tool.execute(args,{...ctx,principal:{...ctx.principal,permissions:[]}}),/FORBIDDEN/);
  await tool.execute(args,ctx);
  allowed=false;
  await assert.rejects(tool.execute(args,ctx),/FORBIDDEN/);
});
test("unknown outcome or incomplete receipt never starts a replacement",async t=>{
  const o=setup(t);
  let calls=0;
  o.adapter.analyze=async()=>{calls++;throw Error("private diagnostic");};
  await assert.rejects(createAnalysisDelegation(o).execute(args,ctx),/DELEGATION_UNKNOWN/);
  await assert.rejects(createAnalysisDelegation(o).execute(args,ctx),/DELEGATION_UNKNOWN/);
  const dir=join(o.directory,readdirSync(o.directory)[0]);
  rmSync(dir,{recursive:true}); mkdirSync(dir);
  await assert.rejects(createAnalysisDelegation(o).execute(args,ctx),/DELEGATION_UNKNOWN/);
  assert.equal(calls,1);
});
test("OpenCode argv is fixed, stdin is literal, mixed sessions and incomplete streams fail",
  {skip:process.platform==="win32"},async t=>{
  const o=setup(t);
  const executable=join(o.directory,"cli");
  mkdirSync(o.directory);
  writeFileSync(executable,`#!/usr/bin/env node
const task=require('fs').readFileSync(0,'utf8');
if(process.argv.slice(2).join(' ')!=='run --format json --agent plan')process.exit(2);
const event=(type,part,sessionID='session')=>console.log(JSON.stringify({type,part,sessionID}));
event('step_start');event('text',{text:task});
if(task==='wait')setTimeout(()=>{},5000);
else if(task!=='partial')event('step_finish',{reason:'stop'},task==='mixed'?'other':'session');
`,{mode:0o700});
  const opts={executable,checkout:o.directory,env:{PATH:process.env.PATH},isolatedHost:true};
  const adapter=openCodeAnalysis(opts);
  assert.equal(await adapter.analyze("--example 한글",ctx.signal),"--example 한글");
  for(const task of ["partial","mixed"])await assert.rejects(adapter.analyze(task,ctx.signal),/INCOMPLETE/);
  await assert.rejects(openCodeAnalysis({...opts,timeoutMs:50}).analyze("wait",ctx.signal),/INCOMPLETE/);
  await assert.rejects(adapter.analyze("wait",AbortSignal.timeout(50)),/INCOMPLETE/);
});

test("resume binds the caller and target, advances once and replays after restart",async t=>{
  const o=setup(t), calls=[];
  o.adapter.binding="profile";
  o.adapter.turn=async(_,signal,id)=>{calls.push(id);return {report:"ok",sessionId:"ses_private"}};
  const run=(requestId,input,opts={},context=ctx,revision="rev")=>createAnalysisDelegation({
    ...o,authorize:()=>({requestId,revision}),...opts}).execute(input,context);
  const first=await run("first",args);
  assert.ok(!JSON.stringify(first).includes("ses_private"));
  const next={...args,mode:"resume",resumeRef:first.resumeRef};
  for(const change of [{agentId:"other"},{workspaceId:"other"},{adapter:{...o.adapter,binding:"other"}}])
    await assert.rejects(run("next",next,change),/RESUME/);
  await assert.rejects(run("next",next,{},ctx,"changed"),/RESUME/);
  await assert.rejects(run("next",next,{}, {...ctx,sessionId:"other"}),/RESUME/);
  await assert.rejects(run("next",next,{}, {...ctx,principal:{...ctx.principal,id:"other"}}),/RESUME/);
  const second=await run("next",next);
  assert.deepEqual(await run("next",next),second);
  await assert.rejects(run("fork",next),/UNKNOWN/);
  assert.deepEqual(calls,[undefined,"ses_private"]);
  o.adapter.turn=async()=>({report:"wrong",sessionId:"other"});
  await assert.rejects(run("third",{...next,resumeRef:second.resumeRef}),/UNKNOWN/);
});
