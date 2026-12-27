# Contributing

Meaningful improvements are welcome. Please start with a reproducible example of a concrete problem, not just a request for additional rules.

1. Check open issues and discuss new behavior if it changes diagnostics or compatibility.
2. Add a minimal SQL fixture or regression test before changing the scanner.
3. Link official PostgreSQL documentation for a new rule; test relevant positive and negative cases.
4. Run `npm ci` and `npm test`. Do not include real credentials, private migrations, or production data.
5. Explain limitations and behavior changes. Keep changes focused and reviewable.

Maintainability, reliability, and actual downstream usefulness matter more than contribution counts. Do not submit automated, duplicate, or low-value changes just to earn contribution credit. Review and understand any tool-assisted code; follow the destination project's contribution and disclosure rules when contributing upstream.

For a suspected security issue in this tool, avoid posting sensitive details publicly. Report via GitHub private vulnerability reporting if enabled, or open a minimal issue without secrets asking for a private channel.
