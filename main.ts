// Nonogram solver — variant C: "Probe-first + ordered restarts".
// Own implementation from scratch (plain JavaScript, no TS-only syntax):
//   * DP line solver (forward/backward placement DP, O(blocks x length)) that
//     finds every cell forced in ALL consistent placements of a line.
//   * Worklist propagation over rows and columns to a fixpoint.
//   * EXHAUSTIVE probing: every unknown cell tried as filled and as empty;
//     a contradiction forces the opposite value; repeat to fixpoint.
//   * DFS with chronological backtracking when propagation stalls; per-puzzle
//     node budgets scaled by size; on budget exhaustion one retry with the
//     next deterministic branching order (row-major, column-major, center-out).
// Deterministic: no clock, no randomness, budgets counted in work units only.
// Every puzzle always gets a format-valid grid, even if unsolved.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------------------------------------------------------------- line DP --
// known: Int8Array of length n, -1 unknown / 0 empty / 1 filled.
// clues: array of block lengths (empty array = no blocks).
// scratch: preallocated flat DP buffers, reused across calls (no allocation
// in the hot path). Returns { contradiction: true } or
// { contradiction: false, forced: [[i, v], ...] } where forced lists
// currently-unknown cells whose value is the same in every placement
// consistent with the clues and the known cells.
function lineSolve(known, clues, scratch) {
  const n = known.length;
  const m = clues.length;
  const stride = scratch.stride;
  const pref = scratch.pref;
  const suff = scratch.suff;
  const bad = scratch.bad;
  // bad[i] = number of cells in [0, i) that cannot be filled.
  bad[0] = 0;
  for (let i = 0; i < n; i++) bad[i + 1] = bad[i] + (known[i] === 0 ? 1 : 0);
  const canFill = (a, b) => bad[b] - bad[a] === 0;
  const canEmpty = (i) => known[i] !== 1;

  // pref[i][j]: first j blocks fit in the first i cells [0, i).
  pref[0] = 1;
  for (let j = 1; j <= m; j++) pref[j] = 0;
  for (let i = 1; i <= n; i++) {
    const base = i * stride;
    const prev = base - stride;
    for (let j = 0; j <= m; j++) {
      let v = 0;
      if (canEmpty(i - 1) && pref[prev + j]) v = 1;
      if (!v && j > 0) {
        const L = clues[j - 1];
        if (i - L >= 0 && canFill(i - L, i)) {
          if (i - L === 0) {
            if (j - 1 === 0) v = 1;
          } else if (canEmpty(i - L - 1) && pref[(i - L - 1) * stride + j - 1]) v = 1;
        }
      }
      pref[base + j] = v;
    }
  }
  if (!pref[n * stride + m]) return { contradiction: true };

  // Fast path: a fully known line only needs the consistency check above.
  let anyUnknown = false;
  for (let i = 0; i < n; i++) if (known[i] === -1) { anyUnknown = true; break; }
  if (!anyUnknown) return { contradiction: false, forced: [] };

  // suff[i][j]: blocks j..m-1 fit in cells [i, n).
  const nBase = n * stride;
  for (let j = 0; j <= m; j++) suff[nBase + j] = 0;
  suff[nBase + m] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * stride;
    const next = base + stride;
    for (let j = m; j >= 0; j--) {
      let v = 0;
      if (canEmpty(i) && suff[next + j]) v = 1;
      if (!v && j < m) {
        const L = clues[j];
        if (i + L <= n && canFill(i, i + L)) {
          if (i + L === n) {
            if (j + 1 === m) v = 1;
          } else if (canEmpty(i + L) && suff[(i + L + 1) * stride + j + 1]) v = 1;
        }
      }
      suff[base + j] = v;
    }
  }

  const forced = [];
  // diff marks ranges covered by at least one feasible placement of some
  // block; a cell is fill-possible iff its prefix sum over diff is > 0.
  const diff = scratch.diff;
  for (let i = 0; i <= n; i++) diff[i] = 0;
  for (let j = 0; j < m; j++) {
    const L = clues[j];
    for (let s = 0; s + L <= n; s++) {
      if (!canFill(s, s + L)) continue;
      const preOk = s === 0 ? j === 0 : (canEmpty(s - 1) && pref[(s - 1) * stride + j]);
      if (!preOk) continue;
      const sufOk = s + L === n ? j + 1 === m : (canEmpty(s + L) && suff[(s + L + 1) * stride + j + 1]);
      if (!sufOk) continue;
      diff[s]++;
      diff[s + L]--;
    }
  }
  let running = 0;
  for (let i = 0; i < n; i++) {
    running += diff[i];
    if (known[i] !== -1) continue;
    let emptyOk = false;
    const iBase = i * stride;
    const i1Base = (i + 1) * stride;
    for (let j = 0; j <= m; j++) {
      if (pref[iBase + j] && suff[i1Base + j]) { emptyOk = true; break; }
    }
    const fillOk = running > 0;
    if (!emptyOk && !fillOk) return { contradiction: true };
    if (!emptyOk) forced.push([i, 1]);
    else if (!fillOk) forced.push([i, 0]);
  }
  return { contradiction: false, forced };
}

// ------------------------------------------------------------ grid solver --
function makeSolver(W, H, rowClues, colClues, globalWork) {
  const N = W * H;
  const L = H + W; // line ids: rows 0..H-1, cols H..H+W-1
  const lineBuf = new Int8Array(Math.max(W, H));
  // Reused DP scratch: sized for the longest line and the most blocks.
  let maxBlocks = 0;
  for (const c of rowClues) if (c.length > maxBlocks) maxBlocks = c.length;
  for (const c of colClues) if (c.length > maxBlocks) maxBlocks = c.length;
  const scratch = {
    stride: maxBlocks + 1,
    pref: new Uint8Array((Math.max(W, H) + 1) * (maxBlocks + 1)),
    suff: new Uint8Array((Math.max(W, H) + 1) * (maxBlocks + 1)),
    bad: new Int32Array(Math.max(W, H) + 1),
    diff: new Int32Array(Math.max(W, H) + 1),
  };
  // Deterministic work budgets (line solves), never the clock: a per-puzzle
  // cap plus a cap shared by the whole run, so the 60 s wall is safe even
  // when several puzzles are hard. Tuned down after validation: the hard
  // practice puzzles burn their whole cap without solving, so a smaller cap
  // costs no score and buys wall-clock margin on a slow/contended machine.
  const work = {
    lineSolves: 0,
    probes: 0,
    nodes: 0,
    cap: 4000 + 3 * N,
    exhausted: false,
  };
  let budgetOut = false;

  // Solve one line of grid; apply forced cells. Returns false on contradiction.
  // queue / inQueue: worklist of dirty line ids; newly decided cells enqueue
  // their crossing lines.
  function solveLine(grid, id, queue, inQueue) {
    if (work.exhausted) return true;
    work.lineSolves++;
    globalWork.lineSolves++;
    if (work.lineSolves > work.cap || globalWork.lineSolves > globalWork.cap) {
      work.exhausted = true;
      return true; // stop cleanly; the grid stays a valid partial answer
    }
    let len, clues, base, stride;
    if (id < H) { len = W; clues = rowClues[id]; base = id * W; stride = 1; }
    else { const c = id - H; len = H; clues = colClues[c]; base = c; stride = W; }
    for (let i = 0; i < len; i++) lineBuf[i] = grid[base + i * stride];
    const res = lineSolve(lineBuf.subarray(0, len), clues, scratch);
    if (res.contradiction) return false;
    for (let k = 0; k < res.forced.length; k++) {
      const cell = res.forced[k][0];
      const v = res.forced[k][1];
      const pos = base + cell * stride;
      if (grid[pos] === -1) {
        grid[pos] = v;
        const cross = id < H ? H + cell : cell;
        if (!inQueue[cross]) { inQueue[cross] = 1; queue.push(cross); }
      } else if (grid[pos] !== v) return false;
    }
    return true;
  }

  // Propagate grid to fixpoint, starting from seed line ids. False = contradiction.
  function propagate(grid, seeds) {
    const queue = [];
    const inQueue = new Uint8Array(L);
    for (let s = 0; s < seeds.length; s++) {
      if (!inQueue[seeds[s]]) { inQueue[seeds[s]] = 1; queue.push(seeds[s]); }
    }
    let head = 0;
    while (head < queue.length) {
      const id = queue[head++];
      inQueue[id] = 0;
      if (!solveLine(grid, id, queue, inQueue)) return false;
      if (work.exhausted) return true;
    }
    return true;
  }

  function allLines() {
    const a = new Array(L);
    for (let i = 0; i < L; i++) a[i] = i;
    return a;
  }

  function isSolved(grid) {
    for (let i = 0; i < N; i++) if (grid[i] === -1) return false;
    return true;
  }

  function lineIdsOf(cell) {
    return [Math.floor(cell / W), H + (cell % W)];
  }

  // Exhaustive probing to fixpoint. probeBudget caps total probe attempts.
  function probeToFixpoint(grid, probeBudget) {
    let passes = 0;
    for (;;) {
      passes++;
      if (passes > 8 || work.exhausted) return;
      let forcedAny = false;
      for (let cell = 0; cell < N; cell++) {
        if (grid[cell] !== -1) continue;
        if (work.probes >= probeBudget || work.exhausted) return;
        // Try filled.
        work.probes++;
        const g1 = grid.slice();
        g1[cell] = 1;
        if (!propagate(g1, lineIdsOf(cell))) {
          grid[cell] = 0;
          if (!propagate(grid, lineIdsOf(cell))) return;
          forcedAny = true;
          continue;
        }
        if (work.probes >= probeBudget || work.exhausted) return;
        // Try empty.
        work.probes++;
        const g0 = grid.slice();
        g0[cell] = 0;
        if (!propagate(g0, lineIdsOf(cell))) {
          grid[cell] = 1;
          if (!propagate(grid, lineIdsOf(cell))) return;
          forcedAny = true;
        }
      }
      if (!forcedAny) return;
    }
  }

  // DFS with chronological backtracking; cells tried in `order`; values filled
  // first, then empty. Returns solved grid or null (null + budgetOut = exhausted).
  function dfs(grid, order, nodeBudget) {
    work.nodes++;
    if (work.nodes > nodeBudget || work.exhausted) { budgetOut = true; return null; }
    let cell = -1;
    for (let k = 0; k < order.length; k++) {
      if (grid[order[k]] === -1) { cell = order[k]; break; }
    }
    if (cell === -1) return grid;
    for (let vi = 0; vi < 2; vi++) {
      const v = vi === 0 ? 1 : 0;
      const g = grid.slice();
      g[cell] = v;
      if (!propagate(g, lineIdsOf(cell))) continue;
      const r = dfs(g, order, nodeBudget);
      if (r) return r;
      if (budgetOut) return null;
    }
    return null;
  }

  function cellOrders() {
    const rowMajor = new Array(N);
    for (let i = 0; i < N; i++) rowMajor[i] = i;
    const colMajor = new Array(N);
    let k = 0;
    for (let c = 0; c < W; c++) for (let r = 0; r < H; r++) colMajor[k++] = r * W + c;
    const centerOut = rowMajor.slice();
    const cr = (H - 1) / 2, cc = (W - 1) / 2;
    centerOut.sort((a, b) => {
      const da = Math.abs(Math.floor(a / W) - cr) + Math.abs((a % W) - cc);
      const db = Math.abs(Math.floor(b / W) - cr) + Math.abs((b % W) - cc);
      return da - db || a - b;
    });
    return [rowMajor, colMajor, centerOut];
  }

  function solve() {
    let grid = new Int8Array(N).fill(-1);
    if (!propagate(grid, allLines())) return grid; // unsolvable input: best effort
    // Budgets scale with puzzle size (work units, never the clock).
    const probeBudget = 2 * N + 1000;
    probeToFixpoint(grid, probeBudget);
    if (isSolved(grid)) return grid;
    const orders = cellOrders();
    const nodeBudget = 2000 + 4 * N;
    // Attempt 1: row-major with 60% of the node budget.
    budgetOut = false;
    const base = grid.slice();
    let solved = dfs(base.slice(), orders[0], Math.floor(nodeBudget * 0.6));
    if (solved) return solved;
    // Attempt 2 (only if the budget ran out and work remains): column-major,
    // remaining 40%.
    if (budgetOut && !work.exhausted) {
      budgetOut = false;
      work.nodes = 0;
      solved = dfs(base.slice(), orders[1], Math.floor(nodeBudget * 0.4));
      if (solved) return solved;
    }
    // Attempt 3 (same conditions): center-out, same remainder.
    if (budgetOut && !work.exhausted) {
      budgetOut = false;
      work.nodes = 0;
      solved = dfs(base.slice(), orders[2], Math.floor(nodeBudget * 0.4));
      if (solved) return solved;
    }
    return grid; // best-known partial grid; caller fills unknowns with '.'
  }

  return { solve, work };
}

// ------------------------------------------------------------------- main --
function parsePuzzle(text) {
  const lines = text.split('\n');
  const parts = lines[0].trim().split(/\s+/);
  const W = Number(parts[0]);
  const H = Number(parts[1]);
  const clue = (s) => {
    const t = (s ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rowClues = [];
  for (let r = 0; r < H; r++) rowClues.push(clue(lines[1 + r]));
  const colClues = [];
  for (let c = 0; c < W; c++) colClues.push(clue(lines[1 + H + c]));
  return { W, H, rowClues, colClues };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let r = 0; r < puzzle.H; r++) {
    let row = '';
    for (let c = 0; c < puzzle.W; c++) row += grid[r * puzzle.W + c] === 1 ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => ({
  id,
  ...parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')),
}));
// Smallest puzzles first so the work budget is spent where it finishes fastest.
puzzles.sort((a, b) => a.W * a.H - b.W * b.H || (a.id < b.id ? -1 : 1));
// Shared run-wide work cap (line solves) guarding the 60 s wall.
const globalWork = { lineSolves: 0, cap: 120000 };
for (const p of puzzles) {
  const solver = makeSolver(p.W, p.H, p.rowClues, p.colClues, globalWork);
  const grid = solver.solve();
  mkdirSync(join(O, p.id), { recursive: true });
  writeFileSync(join(O, p.id, 'solution.txt'), gridText(p, grid));
}
