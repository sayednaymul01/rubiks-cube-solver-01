// Cubie model for the 3x3x3 cube, derived from the net geometry of the
// kit's subject definition (faces U, R, F, D, L, B in Kociemba order).
// A state is cp/co for the 8 corners and ep/eo for the 12 edges.
// Corner slots: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edge slots: 0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A move object {cp, co, ep, eo} is destination-indexed: applying it sends
// the cubie at slot m.cp[to] to slot `to`, adding m.co[to] (mod 3) to its
// corner twist and m.eo[to] (mod 2) to its edge flip. A move number is
// face * 3 + power: power 0 a clockwise quarter turn as seen looking at the
// face, 1 a half turn, 2 a counter-clockwise quarter turn.

export const FACES = 'URFDLB';
export const N_CORNER = 8;
export const N_EDGE = 12;

// Factorials for Lehmer-code (permutation index) conversions.
export const FACT: number[] = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

export interface CubieState {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function solvedState(): CubieState {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function cloneState(s: CubieState): CubieState {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}

export function isSolved(s: CubieState): boolean {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// The six basic face turns, worked out from the geometry. Coordinates:
// x east, y up, z north (so F is south, -z). A clockwise turn as seen
// looking at a face is a +90 degree rotation about the axis pointing out
// of that face: U is +90 about y, D is +90 about -y, R is +90 about x,
// L is +90 about -x, F is +90 about -z, B is +90 about +z.
// Rotations: about x +90: (x,y,z)->(x,-z,y); about y +90: (x,y,z)->(z,y,-x);
// about z +90: (x,y,z)->(-y,x,z). Applying those to the slot coordinates
// gives the cycles below; the corner-twist deltas follow the rule that a
// corner's U/D-coloured facelet leaves the U/D axis on R/L/F/B turns
// (U and D turns twist nothing), and the edge-flip deltas follow the rule
// that F turns flip UF, DF, FR, FL and B turns flip UB, DB, BL, BR.
export interface BasicMove {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

// U: corners UBR->URF->UFL->ULB->UBR, edges UB->UR->UF->UL->UB.
const MOVE_U: BasicMove = {
  cp: [3, 0, 1, 2, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// R: corners URF->UBR->DRB->DFR->URF, edges UR->BR->DR->FR->UR;
// twists +2 at URF and DRB, +1 at UBR and DFR (destination-indexed).
const MOVE_R: BasicMove = {
  cp: [4, 1, 2, 0, 7, 5, 6, 3],
  co: [2, 0, 0, 1, 1, 0, 0, 2],
  ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// F: corners URF->DFR->DLF->UFL->URF, edges UF->FR->DF->FL->UF;
// twists +1 at URF and DLF, +2 at UFL and DFR; flips UF, DF, FR, FL.
const MOVE_F: BasicMove = {
  cp: [1, 5, 2, 3, 0, 4, 6, 7],
  co: [1, 2, 0, 0, 2, 1, 0, 0],
  ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
};

// D: corners DLF->DFR->DRB->DBL->DLF, edges DL->DF->DR->DB->DL.
// (Destination-indexed: DF receives from DL, DR from DF, DB from DR,
// DL from DB, so the edge row reads 5, 6, 7, 4 at slots DR, DF, DL, DB.)
const MOVE_D: BasicMove = {
  cp: [0, 1, 2, 3, 5, 6, 7, 4],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// L: corners UFL->DLF->DBL->ULB->UFL, edges UL->FL->DL->BL->UL;
// twists +1 at UFL and DBL, +2 at ULB and DLF (destination-indexed).
const MOVE_L: BasicMove = {
  cp: [0, 2, 6, 3, 4, 1, 5, 7],
  co: [0, 1, 2, 0, 0, 2, 1, 0],
  ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

// B: corners UBR->ULB->DBL->DRB->UBR, edges UB->BL->DB->BR->UB;
// twists +1 at ULB and DRB, +2 at UBR and DBL; flips UB, DB, BL, BR.
const MOVE_B: BasicMove = {
  cp: [0, 1, 3, 7, 4, 5, 2, 6],
  co: [0, 0, 1, 2, 0, 0, 2, 1],
  ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
  eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
};

export const BASIC: BasicMove[] = [MOVE_U, MOVE_R, MOVE_F, MOVE_D, MOVE_L, MOVE_B];

// Applies one basic face turn to the state, in place.
export function applyBasic(s: CubieState, face: number): void {
  const m = BASIC[face];
  const cp = new Array(8);
  const co = new Array(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = s.cp[from];
    co[to] = (s.co[from] + m.co[to]) % 3;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = s.ep[from];
    eo[to] = (s.eo[from] + m.eo[to]) % 2;
  }
  s.cp = cp;
  s.co = co;
  s.ep = ep;
  s.eo = eo;
}

// Applies move number m (face * 3 + power) to the state, in place.
export function applyMove(s: CubieState, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyBasic(s, face);
}

export function applyMoves(s: CubieState, moves: number[]): void {
  for (const m of moves) applyMove(s, m);
}

/** The name of move number m: U, U2, U', R, ... */
export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

/** A move string (moves separated by white space) as move numbers, or null when a token is no move. */
export function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// Facelet tables for the Kociemba facelet string: faces in the order
// U, R, F, D, L, B, nine facelets each, read row by row as the face is
// seen from outside with U up for R, F, L and B, F at the bottom of U's
// picture and F at the top of D's. The facelet index of a corner's or
// edge's n-th sticker, in the slot's own colour order.
const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)],
  [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)],
  [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)],
  [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)],
  [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)],
  [f('U', 8), f('F', 2)],
  [f('U', 4), f('L', 2)],
  [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)],
  [f('D', 2), f('F', 8)],
  [f('D', 4), f('L', 8)],
  [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)],
  [f('F', 4), f('L', 6)],
  [f('B', 6), f('L', 4)],
  [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The 54-letter facelet string of the state. */
export function toFacelets(s: CubieState): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
    }
  }
  return out.join('');
}

/** The state a facelet string names, or null when it names no cube. */
export function fromFacelets(str: string): CubieState | null {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && str[CORNER_FACELET[i][ori]] !== 'U' && str[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = str[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = str[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === str[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_FACELET[i][0]];
    const b = str[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== str) return null;
  return c;
}


