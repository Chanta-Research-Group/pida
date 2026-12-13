import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readdir } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as api from '../dist/index.js';
import { createWorkspace, initWorkspace, readConfig } from '../dist/workspace.js';

test('local memory remains the sole default despite legacy PATH and interpreter settings', async t => {
  const dir = await mkdtemp(fileURLToPath(new URL('../.pida-test-isolated-', import.meta.url)));
  const envKey = 'PIDA_PERSONA_SUBSTRATE_PYTHON';
  const oldPath = process.env.PATH, oldPython = process.env[envKey];
  t.after(async () => {
    process.env.PATH = oldPath;
    if (oldPython === undefined) delete process.env[envKey];
    else process.env[envKey] = oldPython;
    await rm(dir, {force:true, recursive:true});
  });
  const win = process.platform === 'win32';
  const interpreter = join(dir, win ? 'python.exe' : 'python3');
  await writeFile(interpreter, '');
  await writeFile(join(dir, win ? 'persona-substrate.exe' : 'persona-substrate'), '');
  process.env.PATH = dir + delimiter + oldPath;
  initWorkspace(dir);
  const cfg = readConfig(dir);
  Object.assign(cfg, {preset:'personal', workbench:{enabled:false}, codingPacks:[], permissions:['lots:read']});
  await writeFile(join(dir,'pida.config.json'), JSON.stringify(cfg));
  const principal = { id:'local-user', permissions:['lots:read'] };
  for (const explicit of [false,true]) {
    if (explicit) process.env[envKey] = interpreter;
    else delete process.env[envKey];
    const app = await createWorkspace(dir);
    try {
      const catalogue = app.agents.listPersonaSources(principal);
      assert.equal(catalogue.defaultSourceId, 'local');
      assert.deepEqual(catalogue.sources.map(s => s.id), ['local']);
      const session = await app.runtime.createSession(principal);
      const response = await app.runtime.run(session.sessionId, principal, 'LOT-001');
      assert.equal(response.status, 'completed', JSON.stringify(response));
      assert.equal(app.runtime.getSession(session.sessionId, principal).contextDescriptor.personaBinding.authority, 'pida-local');
      assert.ok(!(await readdir(join(dir, cfg.stateDir))).includes('persona-stores'));
    } finally { await app.close(); }
  }
});

test('the public API has generic memory and no external adapter or contract reader', () => {
  assert.equal(typeof api.createLocalPersonaProvider, 'function');
  assert.deepEqual(Object.keys(api).filter(name => /substrate/i.test(name)), []);
});
