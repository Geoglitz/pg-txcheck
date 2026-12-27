#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { inspectSql } from './index.mjs';
const usage = `pg-txcheck [--assume-transaction] [--json] [--] <file.sql> ...
pg-txcheck [--assume-transaction] [--json] -

Checks selected PostgreSQL transaction-incompatible commands in SQL text.
Use '-' for stdin. Does not execute SQL or connect to any database.
Exit 0: no findings in supported input; 1: findings; 2: incomplete or input error.`;
async function main(args) {
  if(args.includes('--help')||args.includes('-h')) {console.log(usage);return 0;}
  let assumeTransaction=false, json=false, options=true; const paths=[];
  for(const arg of args) {
    if(options&&arg==='--') options=false;
    else if(options&&arg==='--assume-transaction') assumeTransaction=true;
    else if(options&&arg==='--json') json=true;
    else if(options&&arg.startsWith('-')&&arg!=='-'){console.error('Unknown option:',arg);return 2;}
    else paths.push(arg);
  }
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
      if(!json){
        for(const d of result.diagnostics) console.log(`${path}:${d.line}:${d.column} ${d.code} ${d.message} [${d.context}]`);
        if(result.incomplete) console.error(`${path}:${result.incomplete.line}:${result.incomplete.column} ${result.incomplete.code} ${result.incomplete.message}`);
        if(!result.diagnostics.length&&!result.incomplete) console.log(`${path}: no findings in supported input`);
      }
    } catch(err) {
      status=2;results.push({path,error:err instanceof Error?err.message:String(err)});
      if(!json)console.error(`${path}: ${results.at(-1).error}`);
    }
  }
  if(json) console.log(JSON.stringify({status,results},null,2));
  return status;
}
process.exitCode=await main(process.argv.slice(2));
