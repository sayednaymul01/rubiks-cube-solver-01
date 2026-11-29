// Two-phase search (Kociemba): phase 1 reaches the subgroup where every
// corner and edge is oriented and the middle-slice edges are in the slice;
// phase 2, using only U, D and half turns of R, L, F, B, solves from there.
// Both phases are iterative-deepening depth-first searches over the
// coordinate tables, with the pruning tables as admissible heuristics.
// The search is a pure function of the cube: it is budgeted by a fixed
// number of expanded nodes, never by the wall clock, so two runs of the
// same program write the same bytes. A first solution is found fast and
// then shortened while the budget lasts.

import {
  applyMove,
  cloneState,
  isSolved,
  moveName,
  solvedState,
  type CubieState,
} from './cubie.ts';
import {
  PHASE2_MOVES,
  cpermOf,
  eperm8Of,
  flipOf,
  frtobrOf,
  h1,
  h2,
  sliceOf,
  twistOf,
  type MoveTables,
  type PruneTables,
} from './coord.ts';

export interface Tables {
  mt: MoveTables;
  pt: PruneTables;
}

/** A node budget shared by the two phases of one cube. */
export class Budget {
  count = 0;
  limit: number;
  constructor(limit: number) {
    this.limit = limit;
  }
  tick(): boolean {
    return ++this.count <= this.limit;
  }
  get spent(): number {
    return this.count;
  }
}

class BudgetOut extends Error {}

/** The face opposite a face (U<->D, R<->L, F<->B). */
function opposite(face: number): number {
  return face < 3 ? face + 3 : face - 3;
}

/**
 * Whether a move on `face` may follow a move on `prevFace`: never the
 * same face twice, and never the opposite face in the lower-first order
 * (U and D commute, so only one of the two orders is ever needed).
 */
function mayFollow(face: number, prevFace: number): boolean {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (face === opposite(prevFace) && face < prevFace) return false;
  return true;
}

/**
 * Merge adjacent moves on the same face (U U2 -> U', U U' -> nothing),
 * including across the phase boundary. One stack pass handles chains.
 */
export function simplify(moves: number[]): number[] {
  const stack: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const power = m % 3; // 0 = 1 quarter, 1 = 2, 2 = 3
    const top = stack.length > 0 ? stack[stack.length - 1] : -1;
    if (top >= 0 && (top / 3 | 0) === face) {
      const sum = ((top % 3) + 1 + power + 1) % 4;
      stack.pop();
      if (sum === 1) stack.push(face * 3);
      else if (sum === 2) stack.push(face * 3 + 1);
      else if (sum === 3) stack.push(face * 3 + 2);
    } else {
      stack.push(m);
    }
  }
  return stack;
}

/** The move string of a solution, for solution.txt. */
export function solutionText(moves: number[]): string {
  return moves.map(moveName).join(' ');
}

/** True when the moves solve the state (safety net on every answer). */
export function verifies(state: CubieState, moves: number[]): boolean {
  const s = cloneState(state);
  for (const m of moves) applyMove(s, m);
  return isSolved(s);
}

// ---- Phase 2: solve from the subgroup with the 10 subgroup moves ----

function phase2Coords(tables: Tables, s: CubieState): [number, number, number] {
  return [cpermOf(s), eperm8Of(s), frtobrOf(s)];
}

/**
 * Depth-first search for a phase-2 completion of at most `limit` moves.
 * Returns the move list (phase-2 move numbers) or null. The coordinates
 * travel as plain numbers so no object is allocated per node. The path
 * array is reused across calls: `depth` is how many moves are on it.
 *
 * Move ordering: the children are tried in ascending order of their
 * heuristic, so the search descends along the most promising move first
 * and finds a completion far sooner than fixed move order would.
 */
function phase2Search(
  tables: Tables,
  cperm: number,
  eperm8: number,
  fr: number,
  limit: number,
  depth: number,
  path: number[],
  budget: Budget,
  prevFace: number,
): number[] | null {
  if (!budget.tick()) throw new BudgetOut();
  const { mt, pt } = tables;
  const h = h2(pt, cperm, eperm8, fr);
  if (depth + h > limit) return null;
  if (h === 0) return path.slice(0, depth);
  // Candidate children, encoded as h * 16 + k so a plain numeric sort
  // orders them by heuristic (k < 10 < 16, so the code is unambiguous).
  // The child coordinates live in fixed slots indexed by k.
  const cands: number[] = [];
  const nc = new Array<number>(10).fill(0);
  const ne = new Array<number>(10).fill(0);
  const nf = new Array<number>(10).fill(0);
  for (let k = 0; k < 10; k++) {
    const m = PHASE2_MOVES[k];
    const face = (m / 3) | 0;
    if (!mayFollow(face, prevFace)) continue;
    const c0 = mt.cperm[cperm * 18 + m];
    const e0 = mt.eperm8[eperm8 * 10 + k];
    const f0 = mt.frtobr[fr * 10 + k];
    nc[k] = c0;
    ne[k] = e0;
    nf[k] = f0;
    cands.push(h2(pt, c0, e0, f0) * 16 + k);
  }
  cands.sort((a, b) => a - b);
  for (let i = 0; i < cands.length; i++) {
    const k = cands[i] % 16;
    const m = PHASE2_MOVES[k];
    path[depth] = m;
    const found = phase2Search(tables, nc[k], ne[k], nf[k], limit, depth + 1, path, budget, (m / 3) | 0);
    if (found !== null) return found;
  }
  return null;
}

// ---- Phase 1: reach the subgroup ----

/**
 * Depth-first search for phase-1 states (twist = flip = slice = 0) of at
 * most `limit` moves. Calls `onSolution` for each one found, in search
 * order; returns true when `onSolution` asks to stop. `tried` counts the
 * solutions handed to `onSolution`, so the caller can cap the attempts.
 * Only solutions at depth >= `minDepth` are reported: the caller walks
 * the depth up one at a time, so shallower solutions were already tried
 * and must not be re-reported. The coordinates travel as plain numbers
 * so no object is allocated.
 */
function phase1Search(
  tables: Tables,
  twist: number,
  flip: number,
  slice: number,
  limit: number,
  depth: number,
  path: number[],
  budget: Budget,
  prevFace: number,
  onSolution: (depth: number, path: number[]) => boolean,
  tried: { count: number; cap: number },
  minDepth: number,
): boolean {
  if (!budget.tick()) throw new BudgetOut();
  const { mt, pt } = tables;
  const h = h1(pt, slice, twist, flip);
  if (depth + h > limit) return false;
  if (h === 0) {
    if (depth < minDepth) return false;
    if (tried.count >= tried.cap) return false;
    tried.count++;
    return onSolution(depth, path);
  }
  // Try the children in ascending order of their heuristic, as in
  // phase 2: the search descends along the most promising move first.
  // Child coordinates live in fixed slots indexed by m.
  const cands: number[] = [];
  const nt = new Array<number>(18).fill(0);
  const nf2 = new Array<number>(18).fill(0);
  const ns = new Array<number>(18).fill(0);
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (!mayFollow(face, prevFace)) continue;
    const t0 = mt.twist[twist * 18 + m];
    const f0 = mt.flip[flip * 18 + m];
    const s0 = mt.slice[slice * 18 + m];
    nt[m] = t0;
    nf2[m] = f0;
    ns[m] = s0;
    cands.push(h1(pt, s0, t0, f0) * 32 + m);
  }
  cands.sort((a, b) => a - b);
  for (let i = 0; i < cands.length; i++) {
    const m = cands[i] % 32;
    path[depth] = m;
    if (
      phase1Search(tables, nt[m], nf2[m], ns[m], limit, depth + 1, path, budget, (m / 3) | 0, onSolution, tried, minDepth)
    ) {
      return true;
    }
  }
  return false;
}

function lastFace(path: number[], depth: number): number {
  return depth > 0 ? (path[depth - 1] / 3) | 0 : -1;
}

/** The cubie state after applying the first `depth` moves of `path`. */
function stateAfter(state: CubieState, path: number[], depth: number): CubieState {
  const s = cloneState(state);
  for (let i = 0; i < depth; i++) applyMove(s, path[i]);
  return s;
}

// ---- Whole-cube solve ----

/**
 * Solves the cube with a fixed node budget. Finds one solution fast, then
 * shortens it while the budget lasts. Returns the move list, or null when
 * the budget runs out before any solution is found.
 */
export function solveCube(tables: Tables, state: CubieState, budget: Budget): number[] | null {
  const startTwist = twistOf(state);
  const startFlip = flipOf(state);
  const startSlice = sliceOf(state);
  const h0 = h1(tables.pt, startSlice, startTwist, startFlip);
  const path: number[] = new Array(32).fill(0);
  let best: number[] | null = null;

  // Memo for phase-2 attempts, keyed by the subgroup state. A state
  // that already gave a completion of length L need not be searched
  // again for any limit >= L; a state that failed at limit F need not
  // be searched again for any limit <= F. Many phase-1 move sequences
  // land on the same subgroup state, so this also deduplicates them.
  const memo = new Map<string, { best: number[] | null; failedUpTo: number }>();

  const tryPhase2 = (depth: number, limit: number, target: number): number[] | null => {
    const s1 = stateAfter(state, path, depth);
    const [cperm, eperm8, fr] = phase2Coords(tables, s1);
    // Pre-filter: even the heuristic lower bound cannot reach the
    // target from here, so no search is worth running.
    if (depth + h2(tables.pt, cperm, eperm8, fr) > target) return null;
    const key = `${cperm},${eperm8},${fr}`;
    let entry = memo.get(key);
    if (entry === undefined) {
      entry = { best: null, failedUpTo: -1 };
      memo.set(key, entry);
    }
    if (entry.best !== null && entry.best.length <= limit) {
      const cand = simplify(path.slice(0, depth).concat(entry.best));
      return verifies(state, cand) ? cand : null;
    }
    if (entry.best === null && entry.failedUpTo >= limit) return null;
    const p2 = phase2Search(tables, cperm, eperm8, fr, limit, 0, new Array(32).fill(0), budget, lastFace(path, depth));
    if (p2 === null) {
      if (limit > entry.failedUpTo) entry.failedUpTo = limit;
      return null;
    }
    if (entry.best === null || p2.length < entry.best.length) entry.best = p2;
    const cand = simplify(path.slice(0, depth).concat(p2));
    return verifies(state, cand) ? cand : null;
  };

  // Find any verified solution of total length at most `target`,
  // enumerating up to `cap` phase-1 solutions. Returns null when the
  // budget runs out or the cap is hit without success. Phase-1
  // solutions are walked in order of increasing depth: the shallowest
  // ones leave the most room for phase 2, and each depth is visited
  // once (minDepth keeps shallower solutions from being re-reported).
  const findAny = (target: number, cap: number): number[] | null => {
    let found: number[] | null = null;
    for (let d1 = h0; d1 <= Math.min(12, target) && found === null; d1++) {
      try {
        phase1Search(tables, startTwist, startFlip, startSlice, d1, 0, path, budget, -1, (depth) => {
          const cand = tryPhase2(depth, target - depth, target);
          if (cand !== null && cand.length <= target) {
            found = cand;
            return true;
          }
          return false;
        }, { count: 0, cap }, d1);
      } catch (e) {
        if (!(e instanceof BudgetOut)) throw e;
      }
      if (budget.spent >= budget.limit) break;
    }
    return found;
  };

  // Phase A: a first solution at most 22 moves — the house baseline's
  // own level. If that fails, widen: an answered instance at a worse
  // length still scores, while an empty one scores 0.
  best = findAny(22, 200);
  if (best === null) best = findAny(24, 200);
  if (best === null) best = findAny(26, 200);
  if (best === null) return null;
  // Phase B: shorten one total at a time, while the budget lasts.
  // A target that cannot be found within its cap ends the loop: a
  // still lower target is a subset of the same search, so the leftover
  // budget is better rolled over to the next cube.
  for (let target = (best as number[]).length - 1; target >= 16; target--) {
    const cand = findAny(target, 400);
    if (cand === null) break;
    best = cand;
  }
  return best;
}

/** An empty solution for the already-solved cube. */
export function solveTrivial(state: CubieState): boolean {
  return isSolved(state);
}

export { solvedState };


