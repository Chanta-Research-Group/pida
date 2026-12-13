import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile, execFileSync } from "node:child_process";

for (const kind of ["pi","omp","opencode"]) {
  const executable = process.env[kind.toUpperCase()+"_TEST_BIN"];
  test(kind+" recovers the prior reply via a second CLI process", {skip:!executable,timeout:200000}, async t=>{
    const home=mkdtempSync(join(tmpdir(),"test-harness-")), checkout=join(home,"repo");
    mkdirSync(checkout);
    execFileSync("git",["init","-q",checkout]);
    const server=createServer(async(req,res)=>{
      let raw=""; for await(const part of req) raw+=part;
      if(!req.url.endsWith("/chat/completions")) { res.writeHead(404); res.end(); return; }
      res.writeHead(200,{"content-type":"text/event-stream"});
      const text=raw.includes("SECOND_TASK") && raw.includes("FIRST_REPLY")?"SECOND_REPLY":
        raw.includes("FIRST_TASK")?"FIRST_REPLY":"MISSING";
      for(const finish_reason of [null,"stop"]) res.write("data: "+JSON.stringify({
        id:"chatcmpl_1",object:"chat.completion.chunk",created:1,model:"test",
        choices:[{index:0,delta:finish_reason?{}:{role:"assistant",content:text},finish_reason}]
      })+"\n\n");
      res.end("data: [DONE]\n\n");
    }).listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(()=>{server.closeAllConnections();server.close();rmSync(home,{recursive:true,force:true})});
    const base="http://127.0.0.1:"+server.address().port+"/v1";
    const env={HOME:home,PATH:process.env.PATH,PI_CODING_AGENT_DIR:home,PI_OFFLINE:"1",
      OPENCODE_DISABLE_MODELS_FETCH:"1",OPENCODE_DISABLE_AUTOUPDATE:"1",
      OPENCODE_CONFIG_CONTENT:JSON.stringify({model:"localtest/test",enabled_providers:["localtest"],
        provider:{localtest:{npm:"@ai-sdk/openai-compatible",name:"Local",options:{baseURL:base,apiKey:"test"},
          models:{test:{name:"Test"}}}},permission:"deny"})};
    writeFileSync(join(home,kind==="pi"?"models.json":"models.yml"),JSON.stringify({providers:{
      localtest:{api:"openai-completions",baseUrl:base,apiKey:"test",
        models:[{id:"test",name:"Test",contextWindow:32000,maxTokens:512}]}}}));
    const profile=join(home,"profile.json");
    writeFileSync(profile,JSON.stringify({kind,home,checkout,executable,model:"localtest/test",envKeys:Object.keys(env)}));
    function call(task,ref) {
      return new Promise((resolve,reject)=>{
        const cmd=execFile(process.execPath,["dist/cli.js","harness",...(ref?["resume",profile,ref]:["new",profile])],
          {env},(err,out)=>err?reject(err):resolve(out));
        cmd.stdin.end(task);
      }).then(JSON.parse);
    }
    const first=await call("FIRST_TASK");
    assert.match(first.report,/FIRST_REPLY/);
    const second=await call("SECOND_TASK",first.sessionRef);
    assert.match(second.report,/SECOND_REPLY/);
    assert.equal(second.sessionRef,first.sessionRef);
  });
}
