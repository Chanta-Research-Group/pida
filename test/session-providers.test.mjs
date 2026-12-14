import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { initWorkspace, createWorkspace, workspaceEnvironment, validateConfig } from "../dist/workspace.js";
import { PidaClient } from "../dist/client.js";

test("session provider selection isolates credentials and messages and pins the approved route across restarts",async t=>{
  const root=mkdtempSync(fileURLToPath(new URL("../.pida-test-routes-",import.meta.url)));
  initWorkspace(root);
  const file=join(root,"pida.config.json"), config=JSON.parse(readFileSync(file,"utf8"));
  const calls=[], servers=[];
  let app;
  const stop=async()=>{ if(app){await app.close();app.server.closeAllConnections();await new Promise(r=>app.server.close(r));app=undefined;} };
  t.after(async()=>{await stop();for(const server of servers){server.closeAllConnections();server.close();}rmSync(root,{recursive:true,force:true});});
  config.agentProviders=[];
  for(const id of ["cpu","accel"]){
    const server=createServer(async(req,res)=>{
      let raw="";for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);
      calls.push({id,model:body.model,auth:req.headers.authorization,raw});
      res.writeHead(200,{"content-type":"text/event-stream"});
      for(const stop of [false,true])res.write("data: "+JSON.stringify({id:"reply",object:"chat.completion.chunk",created:1,model:id,choices:[{index:0,delta:stop?{}:{role:"assistant",content:id+" answer"},finish_reason:stop?"stop":null}]})+"\n\n");
      res.end("data: [DONE]\n\n");
    }).listen(0,"127.0.0.1");
    servers.push(server); await once(server,"listening");
    const apiKeyEnv="PIDA_TEST_ROUTE_"+id;
    appendFileSync(join(root,".env"),apiKeyEnv+"=synthetic-"+id+"\n");
    config.agentProviders.push({id,provider:{kind:"endpoint",api:"openai-completions",modelId:id,apiKeyEnv,
      baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",allowInsecureHttp:true,contextWindow:32000,maxTokens:512}});
  }
  assert.throws(()=>validateConfig({...config,agentProviders:Array(2).fill(config.agentProviders[0])},root),/AGENT_PROVIDER_INVALID/);
  const start=async()=>{
    writeFileSync(file,JSON.stringify(config));
    app=await createWorkspace(root);
    app.server.listen(0,"127.0.0.1");await once(app.server,"listening");
    return new PidaClient({baseUrl:"http://127.0.0.1:"+app.server.address().port,token:()=>workspaceEnvironment(root).PIDA_API_TOKEN});
  };
  let client=await start();
  const overview=await client.getAgentOverview();
  assert.deepEqual(overview.providerRoutes.map(r=>r.id),["cpu","accel"]);
  assert.doesNotMatch(JSON.stringify(overview),/127\.0\.0\.1|PIDA_TEST_ROUTE|synthetic-/);
  await assert.rejects(client.createAgent({name:"test",providerRef:"other"}));
  const agents=await Promise.all(["cpu","accel"].map(providerRef=>client.createAgent({name:"same",providerRef})));
  async function run(a,requestId){
    const job=await client.enqueueAgentJob(a.id,{input:"prompt-"+a.providerRef,requestId});
    for(let i=0;i<300;i++){
      const j=await client.getAgentJob(a.id,job.id);
      if(!["queued","running"].includes(j.status))return j;
      await delay(20);
    }
    assert.fail("job did not settle");
  }
  const jobs=await Promise.all(agents.map(a=>run(a,"initial")));
  for(const [i,j] of jobs.entries())assert.equal(j.result?.text,agents[i].providerRef+" answer",j.code);
  const lead=agents[0].id;
  assert.throws(()=>validateConfig({...config,agents:{enabled:true,team:{lead,workers:[lead]}}},root),/AGENT_TEAM_INVALID/);
  config.agents={enabled:true,team:{lead,workers:[agents[1].id]}};
  await stop();client=await start();
  assert.equal((await run(agents[0],"resume")).sessionId,jobs[0].sessionId);
  await run(agents[1],"worker");
  assert.equal(calls.length,4);
  assert.deepEqual(calls.map(c=>(JSON.parse(c.raw).tools??[]).some(t=>t.function.name==="agent_delegate_batch")),[false,false,true,false]);
  assert.deepEqual((await client.workInbox()).reports,[]);
  for(const c of calls){
    assert.equal(c.model,c.id);assert.equal(c.auth,"Bearer synthetic-"+c.id);
    assert.ok(c.raw.includes("prompt-"+c.id));
    assert.ok(!c.raw.includes("prompt-"+(c.id==="cpu"?"accel":"cpu")));
  }
  await stop();
  config.agentProviders[0].provider.modelId="changed";
  client=await start();
  assert.notEqual((await run(agents[0],"changed")).status,"completed");
  assert.equal(calls.length,4);
});
