import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("operator sessions pin the profile and block uncertain continuation", {skip:process.platform==="win32"}, t=>{
  const home=mkdtempSync(join(tmpdir(),"harness-")), checkout=join(home,"repo");
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(checkout);
  const executable=join(home,"fixture"), profile=join(home,"profile.json");
  writeFileSync(executable,`#!/usr/bin/env node
const fs=require("node:fs"), task=fs.readFileSync(0,"utf8");
fs.appendFileSync(process.env.HOME+"/calls","1");
if(process.env.PRIVATE_SENTINEL || process.argv.slice(2).join(" ")!=="run --format json --agent plan"+(task==="first"?"":" --session ses_a"))process.exit(2);
for(const type of ["step_start","text","step_finish"])
 console.log(JSON.stringify({type,sessionID:task==="wrong"?"ses_b":"ses_a",part:{reason:"stop",text:task}}));
`,{mode:0o700});
  const configure=model=>writeFileSync(profile,JSON.stringify({home,checkout,executable,kind:"opencode",model}));
  configure();
  const invoke=(input,ref)=>spawnSync(process.execPath,["--input-type=module","--eval",
    'import { harnessCommand } from "./dist/harness.js"; await harnessCommand(process.argv.slice(1));',
    ...(ref?
    ["resume",profile,ref]:["new",profile])],{input,encoding:"utf8",env:{...process.env,PRIVATE_SENTINEL:"x"}});
  const first=invoke("first");
  assert.equal(first.status,0,first.stderr);
  const {sessionRef}=JSON.parse(first.stdout);
  assert.ok(sessionRef);
  assert.notEqual(invoke("task","../bad").status,0);
  configure("other");
  assert.match(invoke("task",sessionRef).stderr,/DRIFT/);
  configure();
  assert.equal(JSON.parse(invoke("--literal 한글",sessionRef).stdout).report,"--literal 한글");
  assert.match(invoke("wrong",sessionRef).stderr,/INCOMPLETE/);
  assert.match(invoke("again",sessionRef).stderr,/BUSY_OR_UNKNOWN/);
  assert.equal(readFileSync(join(home,"calls"),"utf8"),"111");
});

test("missing local history blocks Pi and OMP before starting a replacement", {skip:process.platform==="win32"}, t=>{
  const home=mkdtempSync(join(tmpdir(),"hist-")), checkout=join(home,"repo");
  mkdirSync(checkout);
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const executable=join(home,"fixture"), profile=join(home,"profile.json");
  writeFileSync(executable,`#!/usr/bin/env node
const fs=require("node:fs"), args=process.argv, dir=args[args.indexOf("--session-dir")+1],
 id=args[args.indexOf("--session-id")+1], header={type:"session",id};
fs.readFileSync(0);
fs.appendFileSync(process.env.HOME+"/calls","1");
fs.writeFileSync(dir+"/test_"+id+".jsonl",JSON.stringify(header)+"\\n");
for(const e of [header,{type:"agent_start"},{type:"agent_end",messages:[
 {role:"assistant",stopReason:"stop",content:[{type:"text",text:"ok"}]}]}])console.log(JSON.stringify(e));
`,{mode:0o700});
  const call=(...args)=>spawnSync(process.execPath,["--input-type=module","--eval",
    'import { harnessCommand } from "./dist/harness.js"; await harnessCommand(process.argv.slice(1));',...args],
    {input:"task",encoding:"utf8"});
  for (const kind of ["pi","omp"]) {
    writeFileSync(profile,JSON.stringify({home,checkout,executable,kind}));
    const {sessionRef}=JSON.parse(call("new",profile).stdout);
    rmSync(join(profile+".sessions",sessionRef,"test_"+sessionRef+".jsonl"));
    assert.notEqual(call("resume",profile,sessionRef).status,0);
  }
  assert.equal(readFileSync(join(home,"calls"),"utf8"),"11");
});
