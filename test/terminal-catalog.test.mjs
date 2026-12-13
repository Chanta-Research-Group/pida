import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listCodingTerminals } from "../dist/index.js";

test("terminal discovery is noninteractive, structured and never launches a candidate", t => {
  const dir = mkdtempSync(join(tmpdir(),"catalog-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const marker=join(dir,"started");
  writeFileSync(join(dir,process.platform==="win32"?"grok.exe":"grok"),'#!/bin/sh\necho ran > "$MARKER"\n',{mode:0o700});
  const run=spawnSync(process.execPath,["dist/cli.js","terminal","list","--json"],
    {encoding:"utf8",env:{...process.env,PATH:dir,MARKER:marker}});
  assert.equal(run.status,0,run.stderr);
  const {version,terminals}=JSON.parse(run.stdout);
  assert.equal(version,1);
  assert.deepEqual(terminals,listCodingTerminals().map(x=>({...x,available:x.command==="grok"})));
  assert.equal(terminals.find(x=>x.available)?.adapterId,"grok-build");
  assert.ok(!run.stdout.includes(dir) && !existsSync(marker));
});
