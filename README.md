# pg-txcheck

A dependency-free, offline PostgreSQL migration preflight for a specific problem: a migration runner wraps SQL in a transaction, but some commands cannot execute in that context. The failure may not surface until deployment.

**pg-txcheck checks source files before deployment. It never connects to a database, reads environment credentials, runs a command from SQL, or changes your files.** It intentionally does not claim to validate all SQL or guarantee a migration is safe.

## Getting started

Requires Node.js 20 or later. Clone the public repository, then run:

```sh
git clone https://github.com/Geoglitz/pg-txcheck.git
cd pg-txcheck
npm ci
npm test
node cli.mjs example-fails.sql
```

The failing example exits with code 1 and prints a source location and diagnostic ID. For migration tools you know wrap each file in a transaction:

```sh
node cli.mjs --assume-transaction path/to/migration.sql
node cli.mjs --assume-transaction --json migrations/*.sql
```

For stdin, use `-` as the file name. If your runner issues separate statements in autocommit mode, don't add `--assume-transaction`; the default checks explicit transaction blocks only. Different runners and versions handle transactions differently: check your own settings rather than assuming the behavior.

## Library API

```js
import { inspectSql } from './index.mjs';

const result = inspectSql('BEGIN; VACUUM; COMMIT;');
console.log(result.diagnostics[0].code); // TX003
```

Result fields:
- `diagnostics`: stable rule code, command, message, documentation URL, zero-based UTF-16 offset, one-based line/column and transaction context.
- `incomplete`: null, or the first unsupported/unclosed construct with its location, code and message.
- `statementCount`: number of complete scanned statements, including transaction commands.
- `assumeTransaction`: the supplied runner assumption.

### GitHub Actions integration

Run the checker as a CI step against your migration files (use separate runner assumptions for files with different transaction policies):

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with:
    node-version: 22
- run: node path/to/pg-txcheck/cli.mjs --github --assume-transaction migrations/*.sql
```

Here `path/to/pg-txcheck` is a local checkout of this repository; the npm package is not yet published. `--github` emits source-file error annotations for findings and incomplete analysis, with the same exit codes as the default output. Use relative paths from the workflow workspace. `--github` and `--json` are mutually exclusive.

CLI exit codes: **0** no findings in supported input; **1** at least one finding; **2** incomplete inspection or input error (takes precedence over 1). JSON output has `status` and one `results` entry per input.

## Supported rules

| Code | Transaction-incompatible command |
|---|---|
| TX001 | [CREATE INDEX CONCURRENTLY / CREATE UNIQUE INDEX CONCURRENTLY](https://www.postgresql.org/docs/current/sql-createindex.html) |
| TX002 | [DROP INDEX CONCURRENTLY](https://www.postgresql.org/docs/current/sql-dropindex.html) |
| TX003 | [VACUUM](https://www.postgresql.org/docs/current/sql-vacuum.html) |
| TX004 | [CREATE DATABASE](https://www.postgresql.org/docs/current/sql-createdatabase.html) |
| TX005 | [DROP DATABASE](https://www.postgresql.org/docs/current/sql-dropdatabase.html) |
| TX006 | [ALTER SYSTEM](https://www.postgresql.org/docs/current/sql-altersystem.html) |
| TX007 | [CREATE TABLESPACE](https://www.postgresql.org/docs/current/sql-createtablespace.html) |
| TX008 | [DROP TABLESPACE](https://www.postgresql.org/docs/current/sql-droptablespace.html) |
| TX009 | [REINDEX concurrently (keyword or parenthesized boolean option) or at schema, database or system scope](https://www.postgresql.org/docs/current/sql-reindex.html) |

The scanner recognizes explicit BEGIN/START TRANSACTION, COMMIT/END, ROLLBACK/ABORT, AND CHAIN, rollback-to-savepoint, and PREPARE TRANSACTION. It skips comments (including nested block comments), quoted strings and identifiers, escape strings, dollar quotes, and semicolons inside balanced parentheses. It reports incomplete analysis instead of guessing about inline COPY FROM STDIN data, psql metacommands, unquoted BEGIN ATOMIC routine bodies, or unclosed delimiters.

## Limitations and remediation

- Not a full PostgreSQL grammar, executor, safety auditor or migration-framework adapter. It cannot inspect dynamic SQL, included files, database schemas, permissions, locks, partitioned objects, or extensions. It assumes standard-conforming strings and does not track session lexical settings.
- Plain REINDEX INDEX/TABLE can also be forbidden for partitioned objects; static text cannot determine that. For parenthesized CONCURRENTLY, common boolean spellings are recognized; unusual encodings that cannot be resolved cause incomplete analysis in a transaction. Other transaction restrictions not listed above are outside this first release.
- `--assume-transaction` is deliberately conservative and treats all statements as wrapped, even after a textual COMMIT. A migration runner may use different semantics.
- A finding is a reason to review configuration and split transaction-incompatible operations into appropriate separately executed migrations. Do not blindly remove transaction boundaries; that can change atomicity and failure recovery.
- The examples are not deployment instructions and are not intended to be applied to a real database.
- An exit code of 0 is not evidence that a migration is valid or safe. Use a disposable staging database and your actual runner for integration tests.

## Development and contributions

See [CONTRIBUTING.md](CONTRIBUTING.md). Current focus is reliable parsing of the supported subset, reproducible false-positive/false-negative reports, and independent validation against real PostgreSQL versions. The initial release has no measured external adoption; feedback is welcome.

MIT licensed. No telemetry or runtime dependencies.
