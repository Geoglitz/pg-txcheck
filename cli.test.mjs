import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url));
const run=(args,input)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',input});
test('stdin without findings',()=>{const r=run(['-'],'SELECT 1');assert.equal(r.status,0);assert.match(r.stdout,/no findings/);});
test('stdin with findings and stable JSON',()=>{
  const r=run(['--json','--assume-transaction','-'],'VACUUM;');
  assert.equal(r.status,1);
  const json=JSON.parse(r.stdout);assert.equal(json.status,1);assert.equal(json.results[0].diagnostics[0].code,'TX003');
});
test('incomplete input takes precedence',()=>{
  const r=run(['--json','-'],"BEGIN; VACUUM; SELECT 'bad");
  assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).results[0].incomplete.code,'UNCLOSED_QUOTE');
});
test('missing file and unknown option return 2',()=>{
  assert.equal(run(['no-such-file-018236.sql']).status,2);
  assert.equal(run(['--wat']).status,2);
});
test('no args is usage error; help succeeds',()=>{assert.equal(run([]).status,2);assert.equal(run(['--help']).status,0);});
