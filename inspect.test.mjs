import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectSql, scanSql } from './index.mjs';
const ids=(text,options)=>inspectSql(text,options).diagnostics.map(d=>d.code);
const tx=sql=>'BEGIN; '+sql+'; COMMIT;';
for (const [sql,id] of [
  ['CREATE INDEX CONCURRENTLY idx ON t(a)','TX001'],
  ['create unique index concurrently idx on t(a)','TX001'],
  ['DROP INDEX CONCURRENTLY IF EXISTS idx','TX002'],
  ['VACUUM (ANALYZE) t','TX003'],
  ['CREATE DATABASE db','TX004'],
  ['DROP DATABASE db','TX005'],
  ['ALTER SYSTEM RESET ALL','TX006'],
  ["CREATE TABLESPACE ts LOCATION '/tmp/x'",'TX007'],
  ['DROP TABLESPACE ts','TX008'],
  ['REINDEX (VERBOSE) INDEX CONCURRENTLY idx','TX009'],
  ['REINDEX TABLE CONCURRENTLY t','TX009'],
  ['REINDEX SCHEMA s','TX009'],
  ['REINDEX DATABASE db','TX009'],
  ['REINDEX SYSTEM db','TX009']
]) {
  test(id+' '+sql,()=>{
    assert.deepEqual(ids(tx(sql)),[id]);
    assert.deepEqual(ids(sql),[]);
    assert.deepEqual(ids(sql,{assumeTransaction:true}),[id]);
  });
}
test('ordinary indexes and nonconcurrent unpartitioned reindex are not diagnosed',()=>{
  assert.deepEqual(ids(tx('CREATE INDEX idx ON t(a); DROP INDEX idx; REINDEX INDEX idx; REINDEX TABLE t')),[]);
});
test('explicit transaction begins, closes, and starts again',()=>{
  assert.deepEqual(ids('VACUUM; START TRANSACTION; VACUUM; END; VACUUM; BEGIN; VACUUM; ABORT; VACUUM'),['TX003','TX003']);
});
test('rollback to savepoint retains transaction',()=>{
  assert.deepEqual(ids('BEGIN; SAVEPOINT x; ROLLBACK WORK TO SAVEPOINT x; VACUUM; COMMIT'),['TX003']);
});
test('AND CHAIN retains explicit transaction, AND NO CHAIN closes it',()=>{
  assert.deepEqual(ids('BEGIN; COMMIT AND CHAIN; VACUUM; ROLLBACK AND NO CHAIN; VACUUM'),['TX003']);
});
test('prepared transaction commands do not accidentally alter state',()=>{
  assert.deepEqual(ids("BEGIN; PREPARE TRANSACTION 'x'; VACUUM; BEGIN; COMMIT PREPARED 'x'; VACUUM"),['TX003']);
});
test('runner transaction assumption survives explicit COMMIT',()=>{
  assert.deepEqual(ids('BEGIN; COMMIT; VACUUM',{assumeTransaction:true}),['TX003']);
});
test('comments and nested block comments are not commands',()=>{
  assert.deepEqual(ids("BEGIN; -- VACUUM;\n /* outer /* inner */ CREATE DATABASE foo; */ SELECT 1; COMMIT;"),[]);
});
test('keywords separated by comments are recognized',()=>{
  assert.deepEqual(ids('BEGIN; CREATE /* x */ UNIQUE -- y\n INDEX CONCURRENTLY idx ON t(a)'),['TX001']);
});
test('doubled single quotes and quoted identifiers are opaque',()=>{
  assert.deepEqual(ids(`BEGIN; SELECT 'can''t; VACUUM', "x""; VACUUM"; SELECT "VACUUM"; COMMIT`),[]);
});
test('escape string delimiter is opaque',()=>{
  const input=String.raw`BEGIN; SELECT E'it\'s; VACUUM'; SELECT 1; COMMIT;`;
  assert.equal(inspectSql(input).incomplete,null);
  assert.deepEqual(ids(input),[]);
});
test('dollar-quoted routine and tagged body are opaque',()=>{
  assert.deepEqual(ids("BEGIN; CREATE FUNCTION f() RETURNS void LANGUAGE plpgsql AS $body$ BEGIN PERFORM 'VACUUM'; END; $body$; SELECT $$BEGIN; VACUUM;$$; COMMIT"),[]);
});
test('dollar in an unquoted identifier is part of the identifier',()=>{
  assert.equal(scanSql('SELECT column$tag$ FROM t;').incomplete,null);
});
test('semicolon inside rule parentheses is not a statement boundary',()=>{
  assert.deepEqual(ids("BEGIN; CREATE RULE r AS ON INSERT TO t DO ALSO (INSERT INTO c VALUES (1); INSERT INTO c VALUES (2)); VACUUM; COMMIT;"),['TX003']);
});
test('source positions with CRLF and indentation',()=>{
  const [d]=inspectSql('BEGIN;\r\n  VACUUM;\r\nCOMMIT;').diagnostics;
  assert.deepEqual([d.line,d.column,d.offset],[2,3,10]);
});
test('standalone final statement without semicolon',()=>{
  assert.deepEqual(ids('BEGIN; VACUUM'),['TX003']);
});
test('empty and comments-only input',()=>{
  assert.deepEqual(inspectSql(' -- nothing\n; /* x */'),{diagnostics:[],incomplete:null,statementCount:0,assumeTransaction:false});
});
for(const [input,code] of [
  ["SELECT 'unterminated",'UNCLOSED_QUOTE'],
  ['SELECT "unterminated','UNCLOSED_QUOTE'],
  ['SELECT $tag$unterminated','UNCLOSED_DOLLAR_QUOTE'],
  ['/* outer /* inner */','UNCLOSED_COMMENT'],
  ['SELECT (1','UNCLOSED_PAREN'],
  ['SELECT 1)','UNMATCHED_PAREN'],
  [String.raw`\i included.sql`,'UNSUPPORTED_META_COMMAND'],
  ['COPY t FROM STDIN;\nBEGIN; VACUUM;\n\\.','UNSUPPORTED_COPY_STDIN'],
  ['CREATE FUNCTION f() RETURNS int LANGUAGE SQL BEGIN ATOMIC SELECT 1; END;','UNSUPPORTED_ATOMIC_BODY']
]){
  test(code,()=>assert.equal(inspectSql(input).incomplete?.code,code));
}
test('previous findings survive later unsupported syntax',()=>{
  const r=inspectSql("BEGIN; VACUUM; SELECT 'bad");
  assert.deepEqual(r.diagnostics.map(d=>d.code),['TX003']);
  assert.equal(r.incomplete.code,'UNCLOSED_QUOTE');
});
test('SQL is not silently coerced',()=>{
  assert.throws(()=>inspectSql(null),TypeError);
  assert.throws(()=>inspectSql('SELECT 1',{assumeTransaction:'yes'}),TypeError);
});

for (const option of ['CONCURRENTLY','CONCURRENTLY TRUE','CONCURRENTLY ON','CONCURRENTLY 1',"CONCURRENTLY 'yes'","CONCURRENTLY 't'",'VERBOSE, CONCURRENTLY','CONCURRENTLY /* flag */ TRUE, VERBOSE']) {
  test('REINDEX enabled boolean option: '+option,()=>{
    assert.deepEqual(ids(tx('REINDEX ('+option+') INDEX idx')),['TX009']);
    assert.deepEqual(ids('REINDEX ('+option+') TABLE t'),[]);
    assert.deepEqual(ids('REINDEX ('+option+') TABLE t',{assumeTransaction:true}),['TX009']);
  });
}
for (const option of ['CONCURRENTLY FALSE','CONCURRENTLY OFF','CONCURRENTLY 0',"CONCURRENTLY 'no'","CONCURRENTLY 'f'",'VERBOSE, CONCURRENTLY FALSE','TABLESPACE "concurrently"']) {
  test('REINDEX disabled/unrelated boolean option: '+option,()=>{
    assert.deepEqual(ids(tx('REINDEX ('+option+') INDEX idx')),[]);
  });
}
test('REINDEX transaction-incompatible scope remains a finding despite disabled concurrent flag',()=>{
  assert.deepEqual(ids(tx('REINDEX (CONCURRENTLY FALSE) SCHEMA public')),['TX009']);
});
test('unsupported boolean encoding cannot silently pass inside a transaction',()=>{
  const r=inspectSql(String.raw`BEGIN; REINDEX (CONCURRENTLY E'\x74') INDEX idx;`);
  assert.equal(r.incomplete?.code,'UNSUPPORTED_BOOLEAN_OPTION');
  assert.equal(r.diagnostics.length,0);
});
