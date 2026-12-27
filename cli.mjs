#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { inspectSql } from './index.mjs';
const usage = `pg-txcheck [--assume-transaction] [--json | --github] [--] <file.sql> ...
pg-txcheck [--assume-transaction] [--json | --github] -

Checks selected PostgreSQL transaction-incompatible commands in SQL text.
Use '-' for stdin. --github emits GitHub Actions error annotations.
Does not execute SQL or connect to any database.
Exit 0: no findings in supported input; 1: findings; 2: incomplete or input error.`;
// GitHub workflow command fields have their own escaping rules. Never echo
// untrusted paths or filesystem error text as standalone workflow commands.
const escapeData=value=>String(value).replaceAll('%','%25').replaceAll('\r','%0D').replaceAll('\n','%0A');
const escapeProperty=value=>escapeData(value).replaceAll(':','%3A').replaceAll(',','%2C');
function annotation(path, finding) {
  const fields=[`title=${escapeProperty(finding.code)}`];
  if(path!=='-') fields.push(`file=${escapeProperty(path)}`);
  if(finding.line) fields.push(`line=${finding.line}`,`col=${finding.column}`);
  console.log(`::error ${fields.join(',')}::${escapeData(finding.message)}`);
}
async function main(args) {
  let assumeTransaction=false, json=false, github=false, options=true; const paths=[];
  for(const arg of args) {
    if(options&&arg==='--') options=false;
    else if(options&&(arg==='--help'||arg==='-h')) {console.log(usage);return 0;}
    else if(options&&arg==='--assume-transaction') assumeTransaction=true;
    else if(options&&arg==='--json') json=true;
    else if(options&&arg==='--github') github=true;
    else if(options&&arg.startsWith('-')&&arg!=='-'){console.error('Unknown option:',JSON.stringify(arg));return 2;}
    else paths.push(arg);
  }
  if(json&&github){console.error('Choose only one output format.');return 2;}
  if(paths.length===0||paths.filter(p=>p==='-').length>1){console.error(usage);return 2;}
  const results=[]; let status=0;
  for(const path of paths) {
    try {
      const sql=path==='-'?await new Promise((resolve,reject)=>{
        const chunks=[];process.stdin.setEncoding('utf8');process.stdin.on('data',v=>chunks.push(v));
        process.stdin.once('end',()=>resolve(chunks.join('')));process.stdin.once('error',reject);
      }):await readFile(path,'utf8');
      const result=inspectSql(sql,{assumeTransaction});
      results.push({path,...result});
      if(result.diagnostics.length) status=Math.max(status,1);
      if(result.incomplete) status=2;
      if(github){
        for(const d of result.diagnostics) annotation(path,d);
        if(result.incomplete) annotation(path,result.incomplete);
      } else if(!json){
        for(const d of result.diagnostics) console.log(`${path}:${d.line}:${d.column} ${d.code} ${d.message} [${d.context}]`);
        if(result.incomplete) console.error(`${path}:${result.incomplete.line}:${result.incomplete.column} ${result.incomplete.code} ${result.incomplete.message}`);
        if(!result.diagnostics.length&&!result.incomplete) console.log(`${path}: no findings in supported input`);
      }
    } catch(err) {
      status=2;results.push({path,error:err instanceof Error?err.message:String(err)});
      if(github) annotation(path,{code:'INPUT_ERROR',message:results.at(-1).error});
      else if(!json)console.error(`${path}: ${results.at(-1).error}`);
    }
  }
  if(json) console.log(JSON.stringify({status,results},null,2));
  return status;
}
process.exitCode=await main(process.argv.slice(2));
