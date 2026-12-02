[![make.fun bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/indrairawan4503-cmd/nonogram-solver-01-run-20261202-entry/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/indrairawan4503-cmd/nonogram-solver-01-run-20261202-entry/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver — Probe-first + Ordered Restarts

A fast, deterministic nonogram solver for the make.fun bounty "Build the best
nonogram solver, 2 December 2026". It combines a DP line solver (forward /
backward placement DP finds every cell forced in all consistent placements),
worklist propagation to a fixpoint, exhaustive probing (every unknown cell
tried filled and empty, contradictions force the opposite value), and DFS
with chronological backtracking plus ordered restarts under deterministic,
size-scaled work budgets. It always writes a format-valid grid for every
puzzle, even one it could not finish.

Run it:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Built for make.fun — try it yourself with my referral link: https://make.fun/r/8dxq9bq0
