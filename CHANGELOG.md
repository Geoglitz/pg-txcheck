# Changelog

## 0.1.1

- Fix TX009 for the parenthesized REINDEX CONCURRENTLY option, including omitted, true and false arguments. Return incomplete analysis when a relevant boolean argument cannot be resolved.
- Add the `--github` output format for GitHub Actions error annotations, with escaping for workflow command fields and data.
- Fix `--` option termination for literal filenames such as `--help`.
- Add regression coverage for both behavior changes.

## 0.1.0

- Initial offline SQL inspection library and CLI, including nine transaction-related diagnostics, explicit transaction tracking, a runner transaction assumption, JSON output and source locations.
