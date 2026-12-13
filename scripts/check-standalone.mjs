import assert from 'node:assert/strict';
import { readFileSync, readdirSync, lstatSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const manifest = json('package.json');
const lock = json('npm-shrinkwrap.json');
const bom = json('docs/npm.cdx.json');
assert.equal(manifest.private, true);
assert.equal(manifest.license, 'MIT');
assert.equal(manifest.name, 'pida-core');
assert.match(manifest.version, /-standalone\.\d+$/);
for (const root of [lock, lock.packages[''], bom.metadata.component]) {
  assert.equal(root.name, manifest.name);
  assert.equal(root.version, manifest.version);
}
for (const key of ['dependencies','devDependencies','optionalDependencies']) {
  assert.deepEqual(manifest[key], lock.packages[''][key]);
}
assert.match(read('LICENSE'), /Copyright \(c\) 2026 Chanta Research Group/);
assert.match(read('THIRD_PARTY_NOTICES.md'), /DeepSeek Harness/);
assert.match(read('licenses/PIX.txt'), /Apache License/);
assert.match(read('packs/licenses/superpowers.txt'), /Permission is hereby granted/);
for (const entry of json('test/fixtures/pix-profiles/source.json').files) {
  const data = readFileSync('test/fixtures/pix-profiles/' + entry.file);
  assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, entry.file);
}

// Scan release inputs and compiled outputs. Only this guard and its negative test refer to old names.
const forbidden = /substrate|persona-stores|ps-v2-demo|PIDA_PERSONA_CATALOGUE/i;
function scan(path) {
  const stat = lstatSync(path);
  assert(!stat.isSymbolicLink(), path);
  assert.doesNotMatch(path, forbidden);
  if (stat.isDirectory()) {
    for (const file of readdirSync(path)) scan(path + '/' + file);
  } else if (!['scripts/check-standalone.mjs','test/standalone.test.mjs'].includes(path)) {
    assert.doesNotMatch(read(path), forbidden, path);
  }
}
for (const path of ['src','dist','test','scripts','examples','packs','fixtures','licenses','package.json','npm-shrinkwrap.json']) scan(path);
assert(existsSync('dist/index.js'), 'run npm run build first');
const reviewed = new Set(['MIT','Apache-2.0','BSD-3-Clause','ISC','BlueOak-1.0.0','Unlicense','0BSD']);
const components = new Map(bom.components.map(c => [c.name + '@' + c.version,c]));
const inventory = ['install_path,version,declared_license,dev,optional,source,integrity'];
let installed = 0;
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path) continue;
  const name = path.split('node_modules/').at(-1);
  assert(reviewed.has(entry.license), 'Review license for ' + name);
  assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//);
  assert.match(entry.integrity, /^sha512-/);
  const component = components.get(name + '@' + entry.version);
  assert(component, name);
  assert.equal(component.licenses[0].license.id, entry.license, name);
  const sha = Buffer.from(entry.integrity.slice(7),'base64').toString('hex');
  assert(component.hashes.some(h => h.alg === 'SHA-512' && h.content === sha), name);
  assert(component.externalReferences.some(r => r.type === 'distribution' && r.url === entry.resolved), name);
  if (existsSync(path + '/package.json')) {
    const pkg = json(path + '/package.json');
    assert.equal(pkg.name, name);
    assert.equal(pkg.version, entry.version, name);
    assert.equal(pkg.license, entry.license, name);
    installed++;
  } else {
    assert.equal(entry.optional, true, 'Missing required dependency ' + name);
  }
  const fields = [path, entry.version, entry.license, !!entry.dev, !!entry.optional, entry.resolved, entry.integrity];
  inventory.push(fields.map(field => '"' + String(field).replaceAll('"','""') + '"').join(','));
}
assert.equal(inventory.length - 1, bom.components.length);
const csv = inventory.join('\n') + '\n';
if (process.argv.includes('--write-inventory')) writeFileSync('docs/COMPONENTS.csv',csv);
assert.equal(read('docs/COMPONENTS.csv'),csv);
console.log('Standalone checks passed. Locked:',inventory.length - 1,'Installed:',installed);
