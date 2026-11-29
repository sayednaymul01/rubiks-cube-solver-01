// Coordinates for the two-phase search, and the move and pruning tables
// built from them at run time (nothing is shipped as a lookup table: the
// repository stays far under its 1 MiB cap and the tables are a pure
// function of the cube state, so two runs agree byte for byte).
//
// Coordinates (all read off a cubie state):
//   twist  0..2186  corner orientations as a base-3 number over corners 0..6
//   flip   0..2047  edge orientations as a base-2 number over edges 0..10
//   slice  0..494   which 4 of the 12 edge slots hold the middle-slice edges
//                   (FR, FL, BL, BR), ranked so the solved cube is 0
//   cperm  0..40319 Lehmer code of the corner permutation
//   eperm8 0..40319 Lehmer code of the 8 non-slice edges (phase-2 states)
//   frtobr 0..23    Lehmer code of the 4 slice edges among their own slots
// Phase 1 ends when twist = flip = slice = 0. Phase 2 (moves U, D and the
// half turns of R, L, F, B) keeps twist = flip = slice = 0 and solves the
// rest; its heuristic is the max of two pair tables that each track the
// slice edges together with one side of the cube.

import { FACT, type CubieState } from './cubie.ts';

export const N_TWIST = 2187;
export const N_FLIP = 2048;
export const N_SLICE = 495;
export const N_CPERM = 40320;
export const N_EPERM8 = 40320;
export const N_FRTOBR = 24;

// The 10 phase-2 moves, as move numbers: U, U2, U', D, D2, D',
// R2, L2, F2, B2.
export const PHASE2_MOVES: number[] = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// Small binomial table C(n, k) for n up to 12.
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = [];
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

/** Corner orientations of the state as a base-3 number over corners 0..6. */
export function twistOf(s: CubieState): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + s.co[i];
  return t;
}

/** Edge orientations of the state as a base-2 number over edges 0..10. */
export function flipOf(s: CubieState): number {
  let t = 0;
  for (let i = 10; i >= 0; i--) t = t * 2 + s.eo[i];
  return t;
}

/** The four slots holding the slice edges (ep values 8..11), ascending. */
export function sliceSlots(s: CubieState): number[] {
  const a: number[] = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) a.push(i);
  return a;
}

/** Combination rank of four ascending slots, 0 for the solved cube. */
export function sliceRank(a: number[]): number {
  return N_SLICE - 1 - (CNK[a[0]][1] + CNK[a[1]][2] + CNK[a[2]][3] + CNK[a[3]][4]);
}

/** The slice coordinate of the state. */
export function sliceOf(s: CubieState): number {
  return sliceRank(sliceSlots(s));
}

/** The four slots of a slice rank, ascending (inverse of sliceRank). */
export function sliceUnrank(r: number): number[] {
  let rest = N_SLICE - 1 - r;
  const a = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let v = k - 1;
    while (v + 1 <= 11 && CNK[v + 1][k] <= rest) v++;
    a[k - 1] = v;
    rest -= CNK[v][k];
  }
  return a;
}

/** Lehmer code of a permutation (array of distinct values 0..n-1). */
export function permIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}

/** The permutation a Lehmer code names (inverse of permIndex). */
export function permFromIndex(idx: number, n: number): number[] {
  const pool: number[] = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out: number[] = [];
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rest / f) | 0;
    rest -= q * f;
    out.push(pool.splice(q, 1)[0]);
  }
  return out;
}

/** Corner permutation of the state as a Lehmer code. */
export function cpermOf(s: CubieState): number {
  return permIndex(s.cp);
}

/** Permutation of the 8 non-slice edges as a Lehmer code (phase-2 states). */
export function eperm8Of(s: CubieState): number {
  return permIndex(s.ep.slice(0, 8));
}

/** Permutation of the 4 slice edges among slots 8..11 as a Lehmer code. */
export function frtobrOf(s: CubieState): number {
  return permIndex([s.ep[8] - 8, s.ep[9] - 8, s.ep[10] - 8, s.ep[11] - 8]);
}

// ---- Move tables (built once, from the basic moves) ----

import { BASIC } from './cubie.ts';

/** Decode a twist value into the 8 corner orientations. */
function twistDecode(t: number): number[] {
  const co = new Array(8).fill(0);
  let rest = t;
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = rest % 3;
    sum += co[i];
    rest = (rest / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

/** Encode 8 corner orientations (only the first 7 are free). */
function twistEncode(co: number[]): number {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}

/** Decode a flip value into the 12 edge orientations. */
function flipDecode(t: number): number[] {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = (t >> i) & 1;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}

/** Encode 12 edge orientations (only the first 11 are free). */
function flipEncode(eo: number[]): number {
  let t = 0;
  for (let i = 10; i >= 0; i--) t = t * 2 + eo[i];
  return t;
}

/** Inverse of a basic face turn's edge permutation: invEp[p] is where the edge at p goes. */
function invEdgePerm(face: number): number[] {
  const inv = new Array(12);
  for (let to = 0; to < 12; to++) inv[BASIC[face].ep[to]] = to;
  return inv;
}

export interface MoveTables {
  twist: Int16Array; // [2187 * 18]
  flip: Int16Array; // [2048 * 18]
  slice: Int16Array; // [495 * 18]
  cperm: Int32Array; // [40320 * 18]
  eperm8: Int32Array; // [40320 * 10], phase-2 moves only
  frtobr: Int16Array; // [24 * 10], phase-2 moves only
}

// A move number m is face * 3 + power: the basic face turn applied
// power + 1 times. Each table entry is built by that many applications.
function timesOf(m: number): number {
  return (m % 3) + 1;
}

function stepCo(co: number[], face: number): number[] {
  const mv = BASIC[face];
  const nco = new Array(8);
  for (let to = 0; to < 8; to++) nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
  return nco;
}

function stepEo(eo: number[], face: number): number[] {
  const mv = BASIC[face];
  const neo = new Array(12);
  for (let to = 0; to < 12; to++) neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
  return neo;
}

function stepCp(cp: number[], face: number): number[] {
  const mv = BASIC[face];
  const ncp = new Array(8);
  for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
  return ncp;
}

export function buildMoveTables(): MoveTables {
  const twist = new Int16Array(N_TWIST * 18);
  for (let t = 0; t < N_TWIST; t++) {
    for (let m = 0; m < 18; m++) {
      let co = twistDecode(t);
      for (let k = 0; k < timesOf(m); k++) co = stepCo(co, (m / 3) | 0);
      twist[t * 18 + m] = twistEncode(co);
    }
  }
  const flip = new Int16Array(N_FLIP * 18);
  for (let t = 0; t < N_FLIP; t++) {
    for (let m = 0; m < 18; m++) {
      let eo = flipDecode(t);
      for (let k = 0; k < timesOf(m); k++) eo = stepEo(eo, (m / 3) | 0);
      flip[t * 18 + m] = flipEncode(eo);
    }
  }
  const slice = new Int16Array(N_SLICE * 18);
  const invEp: number[][] = [];
  for (let f = 0; f < 6; f++) invEp[f] = invEdgePerm(f);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) {
      let a = sliceUnrank(s);
      for (let k = 0; k < timesOf(m); k++) {
        a = [invEp[(m / 3) | 0][a[0]], invEp[(m / 3) | 0][a[1]], invEp[(m / 3) | 0][a[2]], invEp[(m / 3) | 0][a[3]]].sort(
          (x, y) => x - y,
        );
      }
      slice[s * 18 + m] = sliceRank(a);
    }
  }
  const cperm = new Int32Array(N_CPERM * 18);
  for (let p = 0; p < N_CPERM; p++) {
    for (let m = 0; m < 18; m++) {
      let cp = permFromIndex(p, 8);
      for (let k = 0; k < timesOf(m); k++) cp = stepCp(cp, (m / 3) | 0);
      cperm[p * 18 + m] = permIndex(cp);
    }
  }
  // The two subset tables (non-slice edges, slice edges) must use the
  // full move's 12-edge permutation: a basic R/L/F/B turn moves a
  // non-slice edge into a slice slot halfway through a half turn, so
  // applying the basic turn to the subset alone reads out of range.
  // Composing the basic turn's edge permutation power + 1 times first
  // gives the full move, which preserves the two subsets in phase 2.
  const fullEp: number[][] = [];
  for (let m = 0; m < 18; m++) {
    const mv = BASIC[(m / 3) | 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let r = 0; r < timesOf(m); r++) {
      const nep = new Array(12);
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      ep = nep;
    }
    fullEp[m] = ep;
  }
  const eperm8 = new Int32Array(N_EPERM8 * 10);
  for (let p = 0; p < N_EPERM8; p++) {
    const ep = permFromIndex(p, 8);
    for (let k = 0; k < 10; k++) {
      const fe = fullEp[PHASE2_MOVES[k]];
      const nep = new Array(8);
      for (let to = 0; to < 8; to++) nep[to] = ep[fe[to]];
      eperm8[p * 10 + k] = permIndex(nep);
    }
  }
  const frtobr = new Int16Array(N_FRTOBR * 10);
  for (let p = 0; p < N_FRTOBR; p++) {
    const arr = permFromIndex(p, 4);
    for (let k = 0; k < 10; k++) {
      const fe = fullEp[PHASE2_MOVES[k]];
      const narr = new Array(4);
      for (let j = 0; j < 4; j++) narr[j] = arr[fe[8 + j] - 8];
      frtobr[p * 10 + k] = permIndex(narr);
    }
  }
  return { twist, flip, slice, cperm, eperm8, frtobr };
}

// ---- Pruning tables (breadth-first distances, built once) ----

export interface PruneTables {
  sliceTwist: Int8Array; // [495 * 2187]: distance to twist = 0 with slice kept
  sliceFlip: Int8Array; // [495 * 2048]: distance to flip = 0 with slice kept
  cornerSlice: Int8Array; // [40320 * 24]: phase-2 distance, corners + slice edges
  edgeSlice: Int8Array; // [40320 * 24]: phase-2 distance, other edges + slice edges
}

/** Breadth-first distances from `start` over `n` states. */
function bfs(n: number, start: number, successors: (s: number, emit: (t: number) => void) => void): Int8Array {
  const dist = new Int8Array(n).fill(-1);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    successors(s, (t) => {
      if (dist[t] < 0) {
        dist[t] = d + 1;
        queue[tail++] = t;
      }
    });
  }
  return dist;
}

export function buildPruneTables(mt: MoveTables): PruneTables {
  const sliceTwist = bfs(N_SLICE * N_TWIST, 0, (s, emit) => {
    const slice = (s / N_TWIST) | 0;
    const twist = s % N_TWIST;
    for (let m = 0; m < 18; m++) {
      emit(mt.slice[slice * 18 + m] * N_TWIST + mt.twist[twist * 18 + m]);
    }
  });
  const sliceFlip = bfs(N_SLICE * N_FLIP, 0, (s, emit) => {
    const slice = (s / N_FLIP) | 0;
    const flip = s % N_FLIP;
    for (let m = 0; m < 18; m++) {
      emit(mt.slice[slice * 18 + m] * N_FLIP + mt.flip[flip * 18 + m]);
    }
  });
  const cornerSlice = bfs(N_CPERM * N_FRTOBR, 0, (s, emit) => {
    const cperm = (s / N_FRTOBR) | 0;
    const fr = s % N_FRTOBR;
    for (let k = 0; k < 10; k++) {
      const m = PHASE2_MOVES[k];
      emit(mt.cperm[cperm * 18 + m] * N_FRTOBR + mt.frtobr[fr * 10 + k]);
    }
  });
  const edgeSlice = bfs(N_EPERM8 * N_FRTOBR, 0, (s, emit) => {
    const eperm8 = (s / N_FRTOBR) | 0;
    const fr = s % N_FRTOBR;
    for (let k = 0; k < 10; k++) {
      emit(mt.eperm8[eperm8 * 10 + k] * N_FRTOBR + mt.frtobr[fr * 10 + k]);
    }
  });
  return { sliceTwist, sliceFlip, cornerSlice, edgeSlice };
}

/** Phase-1 lower bound: the further of the twist and flip distances. */
export function h1(pt: PruneTables, slice: number, twist: number, flip: number): number {
  const a = pt.sliceTwist[slice * N_TWIST + twist];
  const b = pt.sliceFlip[slice * N_FLIP + flip];
  return a > b ? a : b;
}

/** Phase-2 lower bound: the further of the corner and edge distances. */
export function h2(pt: PruneTables, cperm: number, eperm8: number, fr: number): number {
  const a = pt.cornerSlice[cperm * N_FRTOBR + fr];
  const b = pt.edgeSlice[eperm8 * N_FRTOBR + fr];
  return a > b ? a : b;
}


