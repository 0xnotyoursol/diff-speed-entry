# AGENTS.md

Entry for make.fun bounty `diff-speed-01-run-20261126`
("Diff two texts faster, 27 November 2026", $100, 10 places x $10,
entries close 2026-11-29 13:07 WIB).

- `solve.js` (ES module, Node 22, stdlib only, no network): `run(input)`
  returns exactly what makefun-diff 1.0.0 returns for `{ old, new }`.
  Lines are interned to integer ids once per case; Myers runs on one flat
  typed-array scratch buffer (reused across cases; it holds no answer, every
  slot a run reads was written earlier in that same run); only diagonal
  k = N - M can reach both ends, so the end is checked once per level.
  Bare last lines get negative ids and never equal `\n`-terminated lines.
- `main.ts`: the program the harness runs; reads every case from
  `/input/cases.json`, answers each alone with `run`, writes
  `/output/answers.json`. Turns V8 incremental marking off before importing
  solve.js, like the house baseline.
- Run: `MAKEFUN_INPUT_DIR=<in> MAKEFUN_OUTPUT_DIR=<out> node main.ts`
- Correctness bar: 0 mismatches vs the house baseline on the practice set,
  on freshly drawn generator sets, and on differential fuzzing (edges,
  CRLF, bare endings, repeated lines, moved blocks, identical texts).
  Never trade exactness for speed: the tie-break (deletion wins ties),
  the guards (never past either text's end), and the patch format
  (`makefun-diff/1` header, `@` hunks, `%` after bare lines) must match
  makefun-diff 1.0.0 exactly.
