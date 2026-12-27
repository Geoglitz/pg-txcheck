/** Offline, conservative SQL scanning; not a PostgreSQL parser. */
const wordStart = c => c !== undefined && /[A-Za-z_\u0080-\uFFFF]/u.test(c);
const wordPart = c => c !== undefined && /[A-Za-z0-9_$\u0080-\uFFFF]/u.test(c);
const tagPart = c => c !== undefined && /[A-Za-z0-9_\u0080-\uFFFF]/u.test(c);
const space = c => c !== undefined && /\s/u.test(c);
const kw = (tokens, i, value) => tokens[i]?.kind === 'word' && tokens[i].value === value;
function prefix(tokens, ...words) { return words.every((w,i) => kw(tokens,i,w)); }

function lineStarts(sql) {
  const starts = [0];
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === '\r') {
      if (sql[i+1] === '\n') i++;
      starts.push(i+1);
    } else if (sql[i] === '\n') starts.push(i+1);
  }
  return starts;
}
function location(starts, offset) {
  let lo = 0, hi = starts.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid;
  }
  return { offset, line: lo + 1, column: offset - starts[lo] + 1 };
}
function dollarTag(sql, i) {
  if (sql[i] !== '$') return null;
  let j = i + 1;
  if (sql[j] === '$') return '$$';
  if (!wordStart(sql[j])) return null;
  while (tagPart(sql[j])) j++;
  return sql[j] === '$' ? sql.slice(i,j+1) : null;
}
function detectUnsupported(tokens) {
  // COPY data is not SQL. Refuse inline COPY rather than parse payload as commands.
  if (kw(tokens,0,'COPY')) {
    let level=0;
    for (let k=1;k<tokens.length;k++) {
      if (tokens[k].value==='(') level++;
      else if (tokens[k].value===')') level--;
      else if (level===0 && kw(tokens,k,'FROM') && kw(tokens,k+1,'STDIN')) {
        return { offset:tokens[k].offset, reason:'Inline COPY FROM STDIN data is not supported.' };
      }
    }
  }
  return null;
}

/** Return statements and first unsupported/unclosed construct, if any. */
export function scanSql(sql) {
  if (typeof sql !== 'string') throw new TypeError('SQL must be a string');
  const statements=[], starts=lineStarts(sql); let tokens=[], i=0, incomplete=null, parens=[];
  const pos = offset => location(starts,offset);
  const error = (offset, code, message) => { incomplete={code,message,...pos(offset)}; };
  const push = (kind,value,offset,endOffset) => tokens.push({kind,value,offset,...(endOffset===undefined?{}:{endOffset})});
  const finish = end => {
    if (!tokens.length) return;
    const unsupported=detectUnsupported(tokens);
    if (unsupported) { error(unsupported.offset,'UNSUPPORTED_COPY_STDIN',unsupported.reason); return; }
    statements.push({ tokens, start:pos(tokens[0].offset), end:pos(end) });
    tokens=[];
  };
  while (i<sql.length && !incomplete) {
    const c=sql[i], n=sql[i+1];
    if (space(c)) { i++; continue; }
    if (c==='-' && n==='-') { i+=2; while (i<sql.length && sql[i]!=='\r' && sql[i]!=='\n') i++; continue; }
    if (c==='/' && n==='*') {
      const start=i; let depth=1; i+=2;
      while (i<sql.length && depth) {
        if (sql.slice(i,i+2)==='/*') { depth++; i+=2; }
        else if (sql.slice(i,i+2)==='*/') {depth--; i+=2;}
        else i++;
      }
      if(depth) error(start,'UNCLOSED_COMMENT','Unclosed block comment.');
      continue;
    }
    if(c==='\\') { error(i,'UNSUPPORTED_META_COMMAND','Backslash/psql metacommands are not supported.'); break; }
    if(c===';' && !parens.length) { finish(i+1); i++; continue; }
    if(c==='(') parens.push(i);
    if(c===')') {
      if(!parens.length) {error(i,'UNMATCHED_PAREN','Unmatched closing parenthesis.');break;}
      parens.pop();
    }
    const tag=dollarTag(sql,i);
    if(tag) {
      const start=i, end=sql.indexOf(tag,i+tag.length);
      if(end===-1) {error(start,'UNCLOSED_DOLLAR_QUOTE','Unclosed dollar-quoted literal.');break;}
      i=end+tag.length; push('literal','',start,i); continue;
    }
    // E'...' has backslash escapes; ordinary strings assume standard_conforming_strings=on.
    const escapeString=(c==='E'||c==='e') && n==="'";
    const unicodeQuoted=(c==='U'||c==='u') && n==='&' && (sql[i+2]==="'"||sql[i+2]==='"');
    if(c==="'" || c==='"' || escapeString || unicodeQuoted) {
      const start=i;
      if(escapeString) i++;
      if(unicodeQuoted) i+=2;
      const quote=sql[i++]; let closed=false;
      while(i<sql.length) {
        if(escapeString && sql[i]==='\\') {i+=2;continue;}
        if(sql[i]===quote) {
          if(sql[i+1]===quote) {i+=2; continue;}
          i++; closed=true; break;
        }
        i++;
      }
      if(!closed) {error(start,'UNCLOSED_QUOTE','Unclosed quoted literal or identifier.');break;}
      push(quote==='"'?'identifier':'literal','',start,i); continue;
    }
    if(wordStart(c)) {
      const start=i++;
      while(wordPart(sql[i])) i++;
      push('word',sql.slice(start,i).toUpperCase(),start);
      // SQL-standard unquoted compound routine bodies can contain semicolons.
      const routine=prefix(tokens,'CREATE','FUNCTION')||prefix(tokens,'CREATE','PROCEDURE')||
        prefix(tokens,'CREATE','OR','REPLACE','FUNCTION')||prefix(tokens,'CREATE','OR','REPLACE','PROCEDURE');
      if(routine && kw(tokens,tokens.length-2,'BEGIN') && kw(tokens,tokens.length-1,'ATOMIC')) {
        error(tokens[tokens.length-2].offset,'UNSUPPORTED_ATOMIC_BODY','Unquoted BEGIN ATOMIC routine bodies are not supported.');
      }
      continue;
    }
    push('symbol',c,i++);
  }
  if(!incomplete && parens.length) error(parens[0],'UNCLOSED_PAREN','Unclosed parenthesis.');
  if(!incomplete) finish(sql.length);
  return {statements,incomplete};
}
const rule = (code, command, page) => Object.freeze({code,command,docs:'https://www.postgresql.org/docs/current/'+page});
const rules = Object.freeze({
  createIndex:rule('TX001','CREATE INDEX CONCURRENTLY','sql-createindex.html'),
  dropIndex:rule('TX002','DROP INDEX CONCURRENTLY','sql-dropindex.html'),
  vacuum:rule('TX003','VACUUM','sql-vacuum.html'),
  createDatabase:rule('TX004','CREATE DATABASE','sql-createdatabase.html'),
  dropDatabase:rule('TX005','DROP DATABASE','sql-dropdatabase.html'),
  alterSystem:rule('TX006','ALTER SYSTEM','sql-altersystem.html'),
  createTablespace:rule('TX007','CREATE TABLESPACE','sql-createtablespace.html'),
  dropTablespace:rule('TX008','DROP TABLESPACE','sql-droptablespace.html'),
  reindex:rule('TX009','REINDEX (concurrent or schema/database/system scope)','sql-reindex.html'),
});
// REINDEX accepts CONCURRENTLY both as a keyword and as a boolean option.
function booleanOption(tokens, sql) {
  if (!tokens.length) return true; // omitted argument means true
  let value;
  if (tokens.length===1) {
    const token=tokens[0];
    if (token.kind==='word'||token.kind==='symbol') value=token.value;
    else {
      const raw=sql.slice(token.offset,token.endOffset);
      // Standard strings, simple escape strings, identifiers, and dollar quotes.
      const quoted=raw.match(/^(?:[eE])?'([^'\\]*)'$/u)||raw.match(/^"([^"]*)"$/u);
      if (quoted) value=quoted[1];
      else {
        const tag=dollarTag(raw,0);
        if(tag) value=raw.slice(tag.length,-tag.length);
      }
    }
  }
  if (value===undefined) return null;
  value=value.trim().toUpperCase();
  const yes=['TRUE','YES','ON','1'].some(v=>value && v.startsWith(value));
  const no=['FALSE','NO','OFF','0'].some(v=>value && v.startsWith(value));
  return yes===no?null:yes;
}
function reindexOptions(tokens, sql) {
  let index=1, concurrent=false, unknown=null;
  if(tokens[index]?.kind!=='symbol'||tokens[index].value!=='(') return {index,concurrent,unknown};
  index++;
  // For valid SQL the options are a flat comma-separated list. Quoted values
  // are opaque, so a tablespace called "concurrently" isn't an option.
  let option=[];
  const finish=()=>{
    if(kw(option,0,'CONCURRENTLY')) {
      const enabled=booleanOption(option.slice(1),sql);
      if(enabled===null) unknown=option[0].offset;
      else {concurrent=enabled;unknown=null;}
    }
    option=[];
  };
  while(index<tokens.length) {
    const t=tokens[index++];
    if(t.kind==='symbol'&&t.value===')') {finish();break;}
    if(t.kind==='symbol'&&t.value===',') {finish();continue;}
    option.push(t);
  }
  return {index,concurrent,unknown};
}
function incompatible(tokens, sql) {
  if(prefix(tokens,'CREATE','INDEX','CONCURRENTLY') || prefix(tokens,'CREATE','UNIQUE','INDEX','CONCURRENTLY')) return rules.createIndex;
  if(prefix(tokens,'DROP','INDEX','CONCURRENTLY')) return rules.dropIndex;
  if(prefix(tokens,'VACUUM')) return rules.vacuum;
  if(prefix(tokens,'CREATE','DATABASE')) return rules.createDatabase;
  if(prefix(tokens,'DROP','DATABASE')) return rules.dropDatabase;
  if(prefix(tokens,'ALTER','SYSTEM')) return rules.alterSystem;
  if(prefix(tokens,'CREATE','TABLESPACE')) return rules.createTablespace;
  if(prefix(tokens,'DROP','TABLESPACE')) return rules.dropTablespace;
  if(prefix(tokens,'REINDEX')) {
    const {index:j,concurrent,unknown}=reindexOptions(tokens,sql);
    const scope=tokens[j];
    if(scope?.kind==='word' && (['SCHEMA','DATABASE','SYSTEM'].includes(scope.value) ||
      (['INDEX','TABLE'].includes(scope.value) && (concurrent||kw(tokens,j+1,'CONCURRENTLY'))))) return rules.reindex;
    if(scope?.kind==='word' && ['INDEX','TABLE'].includes(scope.value) && unknown!==null) return {unknown};
  }
  return null;
}
function transactionChange(tokens) {
  if(prefix(tokens,'BEGIN') || prefix(tokens,'START','TRANSACTION')) return 'begin';
  if(prefix(tokens,'PREPARE','TRANSACTION')) return 'end';
  if(prefix(tokens,'COMMIT','PREPARED') || prefix(tokens,'ROLLBACK','PREPARED')) return null;
  if(prefix(tokens,'ROLLBACK')) {
    let j=1;
    if(kw(tokens,j,'TRANSACTION')||kw(tokens,j,'WORK')) j++;
    if(kw(tokens,j,'TO')) return null;
  }
  if(['COMMIT','END','ROLLBACK','ABORT'].some(w=>kw(tokens,0,w))) {
    // AND NO CHAIN closes; AND CHAIN reopens only an existing transaction.
    return tokens.some((_,i)=>kw(tokens,i,'AND')&&kw(tokens,i+1,'CHAIN'))?'chain':'end';
  }
  return null;
}

/**
 * Inspect static text. assumeTransaction models runners that wrap an entire file;
 * explicit COMMIT does not override this assumption. Review runner configuration.
 * Diagnostics are not proof of executable SQL or migration safety.
 */
export function inspectSql(sql,{assumeTransaction=false}={}) {
  if(typeof assumeTransaction!=='boolean') throw new TypeError('assumeTransaction must be boolean');
  const scanned=scanSql(sql);
  const {statements}=scanned; let incomplete=scanned.incomplete;
  const diagnostics=[]; let explicit=false;
  for(const statement of statements) {
    const {tokens,start}=statement;
    const match=incompatible(tokens,sql);
    if(match && (explicit||assumeTransaction)){
      if(match.unknown!==undefined) {
        incomplete={code:'UNSUPPORTED_BOOLEAN_OPTION',message:'Could not determine the value of the REINDEX CONCURRENTLY option.',...location(lineStarts(sql),match.unknown)};
        break;
      }
      const context=explicit?'explicit transaction':'assumed migration-runner transaction';
      diagnostics.push({...match,...start,context,
        message:`${match.command} is incompatible with a transaction block; review migration runner settings and move it to a separate non-transactional migration.`});
    }
    const change=transactionChange(tokens);
    if(change==='begin') explicit=true;
    if(change==='end') explicit=false;
  }
  return {diagnostics,incomplete,statementCount:statements.length,assumeTransaction};
}
