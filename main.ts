// Rubik's Cube two-phase (Kociemba) solver, written from scratch.
// See solver design in BUILDER-BRIEF.md. Built-ins only (node:fs, node:path).
// Rubik's Cube two-phase solver (Kociemba), written from scratch.
// Cubie model (cp/co/ep/eo). Facelet string: Kociemba order U,R,F,D,L,B.
// Move tables + pruning tables are built at startup (deterministic); the search
// counts nodes, never the clock, so two runs are byte-identical.

const FACES = 'URFDLB';
const SOLVED_STR = 'UUUUUUUUU' + 'RRRRRRRRR' + 'FFFFFFFFF' + 'DDDDDDDDD' + 'LLLLLLLLL' + 'BBBBBBBBB';

// ---------------------------------------------------------------- geometry
// Facelet (face, r, c) -> 3D position (x right, y up, z out of F).
function faceletPos(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1];   // U: rows back->front
    case 1: return [1, 1 - r, 1 - c];   // R: cols F->B
    case 2: return [c - 1, 1 - r, 1];   // F: cols L->R
    case 3: return [c - 1, -1, 1 - r];  // D: rows F->B
    case 4: return [-1, 1 - r, c - 1];  // L: cols B->F
    default: return [1 - c, 1 - r, -1]; // B: cols R->L
  }
}
const POS = new Array(54); // facelet index -> cubie position [x,y,z]
const NORM = new Array(54); // facelet index -> outward normal of its face
const POS2IDX = new Map();
// A facelet is identified by (cubie position, face normal): three stickers of one
// corner cubie share a position but sit on different faces, so the position alone
// is not unique. Both parts rotate together under any turn.
const FACE_NORM = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const keyOf = (p, n) => p.join(',') + '|' + n.join(',');
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
  const i = f * 9 + r * 3 + c;
  POS[i] = faceletPos(f, r, c);
  NORM[i] = FACE_NORM[f];
  POS2IDX.set(keyOf(POS[i], NORM[i]), i);
}
// Rotate a point by +90 (dir=1) or -90 (dir=-1) about axis 0=x,1=y,2=z (right-hand rule).
function rotPt(p, axis, dir) {
  const [x, y, z] = p;
  if (axis === 0) return dir === 1 ? [x, -z, y] : [x, z, -y];
  if (axis === 1) return dir === 1 ? [z, y, -x] : [-z, y, x];
  return dir === 1 ? [-y, x, z] : [y, -x, z];
}
// A face turn is -90 deg about the face's outward normal (clockwise seen from outside).
// [axis, dir, layerAxis, layerSign] per face U,R,F,D,L,B.
const TURN = [
  [1, -1, 1, 1],   // U: -90 about +y, layer y=+1
  [0, -1, 0, 1],   // R: -90 about +x, layer x=+1
  [2, -1, 2, 1],   // F: -90 about +z, layer z=+1
  [1, 1, 1, -1],   // D: +90 about +y, layer y=-1
  [0, 1, 0, -1],   // L: +90 about +x, layer x=-1
  [2, 1, 2, -1],   // B: +90 about +z, layer z=-1
];
// perm[j] = source index: newString[j] = oldString[perm[j]].
function faceletPermFor(face) {
  const [axis, dir, la, ls] = TURN[face];
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const p = POS[i], n = NORM[i];
    if (p[la] === ls) {
      perm[POS2IDX.get(keyOf(rotPt(p, axis, dir), rotPt(n, axis, dir)))] = i;
    } else perm[i] = i;
  }
  return perm;
}
const FACE_PERM = [0, 1, 2, 3, 4, 5].map(faceletPermFor);
function applyFaceletPerm(s, perm) {
  let t = '';
  for (let j = 0; j < 54; j++) t += s[perm[j]];
  return t;
}
// Whole-cube rotation perm (all 54 facelets move).
function rotationPerm(axis, dir) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) perm[POS2IDX.get(keyOf(rotPt(POS[i], axis, dir), rotPt(NORM[i], axis, dir)))] = i;
  return perm;
}

// ---------------------------------------------------------------- cubie model
// Corner positions: URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; each lists its 3 facelets
// (U/D facelet first, then the two side facelets in clockwise order).
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
// Edge positions: UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CCOL = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const ECOL = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  const st = solvedState();
  for (let i = 0; i < 8; i++) {
    const f = CF[i];
    const a = s[f[0]], b = s[f[1]], c = s[f[2]];
    let ori = 2;
    if (a === 'U' || a === 'D') ori = 0;
    else if (b === 'U' || b === 'D') ori = 1;
    const cols = [a, b, c];
    const triple = cols[ori] + cols[(ori + 1) % 3] + cols[(ori + 2) % 3];
    const j = CCOL.indexOf(triple);
    if (j < 0) return null;
    st.cp[i] = j; st.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const f = EF[i];
    const a = s[f[0]], b = s[f[1]];
    let j = ECOL.indexOf(a + b);
    let o = 0;
    if (j < 0) { j = ECOL.indexOf(b + a); o = 1; }
    if (j < 0) return null;
    st.ep[i] = j; st.eo[i] = o;
  }
  return st;
}
function stringify(st) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + st.co[i]) % 3]] = CCOL[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + st.eo[i]) % 2]] = ECOL[st.ep[i]][n];
  return out.join('');
}
function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}

// The six quarter turns, derived from the geometry above: apply a face's facelet
// permutation to the solved cube and parse the result. BASIC[f] is the move as a
// transformation: newCp[i] = oldCp[BASIC[f].cp[i]], newCo[i] = oldCo[...] + BASIC[f].co[i].
const BASIC = [0, 1, 2, 3, 4, 5].map((f) => parseFacelets(applyFaceletPerm(SOLVED_STR, FACE_PERM[f])));

// Apply move number m (face*3+power; power 0 quarter, 1 half, 2 counter) in place.
function applyMoveInPlace(st, m) {
  const b = BASIC[(m / 3) | 0];
  const n = (m % 3) + 1;
  for (let k = 0; k < n; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let i = 0; i < 8; i++) { cp[i] = st.cp[b.cp[i]]; co[i] = (st.co[b.cp[i]] + b.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { ep[i] = st.ep[b.ep[i]]; eo[i] = (st.eo[b.ep[i]] + b.eo[i]) % 2; }
    st.cp = cp; st.co = co; st.ep = ep; st.eo = eo;
  }
  return st;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
function verifySolution(facelets, moves) {
  let s = facelets;
  for (const m of moves) {
    const face = (m / 3) | 0, power = m % 3;
    for (let k = 0; k <= power; k++) s = applyFaceletPerm(s, FACE_PERM[face]);
  }
  return s === SOLVED_STR;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
}
function permRank(p) {
  let r = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    r += c * FACT[n - 1 - i];
  }
  return r;
}
function permUnrank(r, n, out) {
  const used = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let k = (r / f) | 0;
    r -= k * f;
    let c = -1;
    for (let j = 0; j < n; j++) if (!used[j]) { if (k === 0) { c = j; break; } k--; }
    out[i] = c; used[c] = 1;
  }
  return out;
}
// Twist: base-3 of co[0..6] (0..2186); co[7] fixed by the sum rule.
function getTwist(st) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + st.co[i];
  return v;
}
function setTwist(st, v) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { st.co[i] = v % 3; sum += st.co[i]; v = (v / 3) | 0; }
  st.co[7] = (3 - (sum % 3)) % 3;
}
// Flip: base-2 of eo[0..10] (0..2047); eo[11] fixed by parity.
function getFlip(st) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + st.eo[i];
  return v;
}
function setFlip(st, v) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { st.eo[i] = v % 2; sum += st.eo[i]; v = (v / 2) | 0; }
  st.eo[11] = sum % 2;
}
// Slice edges (cubies FR,FL,BL,BR = 8..11): index = comboRank(positions)*24 + orderRank.
// comboRank of sorted positions p0<p1<p2<p3 is C(p0,1)+C(p1,2)+C(p2,3)+C(p3,4) (0..494).
function comboRankOf(pos) {
  return cnk(pos[0], 1) + cnk(pos[1], 2) + cnk(pos[2], 3) + cnk(pos[3], 4);
}
function comboUnrank(rank, out) {
  let rem = rank;
  for (let i = 3; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= rem) p++;
    out[i] = p;
    rem -= cnk(p, i + 1);
  }
  return out;
}
function getSliceEdges(st) {
  const pos = [], cub = [];
  for (let i = 0; i < 12; i++) if (st.ep[i] >= 8) { pos.push(i); cub.push(st.ep[i] - 8); }
  return comboRankOf(pos) * 24 + permRank(cub);
}
function setSliceEdges(st, v) {
  const combo = (v / 24) | 0, order = v % 24;
  const pos = comboUnrank(combo, new Array(4));
  const cub = permUnrank(order, 4, new Array(4));
  let k = 0;
  for (let i = 0; i < 12; i++) st.ep[i] = -1;
  for (let i = 0; i < 4; i++) st.ep[pos[i]] = 8 + cub[i];
  for (let i = 0; i < 12; i++) if (st.ep[i] === -1) st.ep[i] = k++;
}
// Corner permutation (0..40319) and the 8 non-slice edges (0..40319), slice perm (0..23).
function getCornerPerm(st) { return permRank(st.cp); }
function setCornerPerm(st, v) { permUnrank(v, 8, st.cp); }
function getEdgePerm8(st) { return permRank(st.ep.slice(0, 8)); }
function setEdgePerm8(st, v) {
  permUnrank(v, 8, st.ep);
  for (let i = 8; i < 12; i++) st.ep[i] = i;
}
function getSlicePerm(st) {
  return permRank([st.ep[8] - 8, st.ep[9] - 8, st.ep[10] - 8, st.ep[11] - 8]);
}
function setSlicePerm(st, v) {
  const t = permUnrank(v, 4, new Array(4));
  for (let i = 0; i < 4; i++) st.ep[8 + i] = 8 + t[i];
}

// ---------------------------------------------------------------- move tables
// Phase-2 moves: U,U2,U',R2,F2,D,D2,D',L2,B2 (10 of the 18).
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const M2K = new Int8Array(18).fill(-1);
MOVES2.forEach((m, k) => { M2K[m] = k; });
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Moves allowed after a move of face `last` (0-5, 6 = start): no face twice running,
// opposite faces only in the order U D, R L, F B.
function allowedMoves(last, moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => allowedMoves(last, Array.from({ length: 18 }, (_, m) => m)));
const NEXT2 = Array.from({ length: 7 }, (_, last) => allowedMoves(last, MOVES2));

let TW, FL, SE, CP, E8, SP; // move tables
function buildMoveTables() {
  TW = new Uint16Array(2187 * 18);
  FL = new Uint16Array(2048 * 18);
  SE = new Uint16Array(11880 * 18);
  CP = new Uint16Array(40320 * 10);
  E8 = new Uint16Array(40320 * 10);
  SP = new Uint8Array(24 * 10);
  const st = solvedState();
  const tmp = new Array(12);
  // Twist / flip: transition by direct orientation composition.
  for (let i = 0; i < 2187; i++) {
    setTwist(st, i);
    for (let f = 0; f < 6; f++) {
      const b = BASIC[f];
      let co = st.co;
      for (let p = 0; p < 3; p++) {
        const nc = new Array(8);
        for (let j = 0; j < 8; j++) nc[j] = (co[b.cp[j]] + b.co[j]) % 3;
        co = nc;
        TW[i * 18 + f * 3 + p] = twistOf(co);
      }
    }
  }
  for (let i = 0; i < 2048; i++) {
    setFlip(st, i);
    for (let f = 0; f < 6; f++) {
      const b = BASIC[f];
      let eo = st.eo;
      for (let p = 0; p < 3; p++) {
        const ne = new Array(12);
        for (let j = 0; j < 12; j++) ne[j] = (eo[b.ep[j]] + b.eo[j]) % 2;
        eo = ne;
        FL[i * 18 + f * 3 + p] = flipOf(eo);
      }
    }
  }
  // Slice edges: transition by position mapping (inverse edge permutation).
  const invEp = BASIC.map((b) => {
    const inv = new Array(12);
    for (let j = 0; j < 12; j++) inv[b.ep[j]] = j;
    return inv;
  });
  for (let i = 0; i < 11880; i++) {
    const combo = (i / 24) | 0, order = i % 24;
    const pos = comboUnrank(combo, new Array(4));
    const cub = permUnrank(order, 4, new Array(4));
    for (let f = 0; f < 6; f++) {
      // one quarter turn of face f, then a second and third (powers 1,2,3)
      let ps = pos.slice(), cs = cub.slice();
      for (let p = 0; p < 3; p++) {
        const inv = invEp[f];
        const nps = ps.map((x) => inv[x]);
        // order the cubies by new position
        const idx = [0, 1, 2, 3].sort((a, b2) => nps[a] - nps[b2]);
        const ncs = idx.map((a) => cs[a]);
        nps.sort((a, b2) => a - b2);
        ps = nps; cs = ncs;
        SE[i * 18 + f * 3 + p] = comboRankOf(ps) * 24 + permRank(cs);
      }
    }
  }
  // Corner permutation, edge perm of the 8 UD edges, slice permutation (phase-2 moves only).
  // NOTE: a phase-2 move must be applied as ONE composed permutation. A single
  // quarter turn is NOT closed on the 8 UD edges (a slice edge enters the UD layer)
  // nor on the 4 slice edges, so applying the quarter-turn table repeatedly to the
  // 8- or 4-array gives garbage. Compose the full move first.
  const EPFULL = MOVES2.map((m) => {
    const b = BASIC[(m / 3) | 0];
    const pw = (m % 3) + 1;
    let arr = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    for (let p = 0; p < pw; p++) {
      const na = new Array(12);
      for (let j = 0; j < 12; j++) na[j] = b.ep[arr[j]];
      arr = na;
    }
    return arr;
  });
  const CPFULL = MOVES2.map((m) => {
    const b = BASIC[(m / 3) | 0];
    const pw = (m % 3) + 1;
    let arr = [0, 1, 2, 3, 4, 5, 6, 7];
    for (let p = 0; p < pw; p++) {
      const na = new Array(8);
      for (let j = 0; j < 8; j++) na[j] = b.cp[arr[j]];
      arr = na;
    }
    return arr;
  });
  for (let i = 0; i < 40320; i++) {
    permUnrank(i, 8, tmp);
    for (let k = 0; k < 10; k++) {
      const cpF = CPFULL[k], epF = EPFULL[k];
      const na = new Array(8);
      for (let j = 0; j < 8; j++) na[j] = tmp[cpF[j]];
      CP[i * 10 + k] = permRank(na);
      const nb = new Array(8);
      for (let j = 0; j < 8; j++) nb[j] = tmp[epF[j]];
      E8[i * 10 + k] = permRank(nb);
    }
  }
  for (let i = 0; i < 24; i++) {
    permUnrank(i, 4, tmp);
    for (let k = 0; k < 10; k++) {
      const epF = EPFULL[k];
      const na = new Array(4);
      for (let j = 0; j < 4; j++) na[j] = tmp[epF[8 + j] - 8];
      SP[i * 10 + k] = permRank(na);
    }
  }
}
function twistOf(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}

// ---------------------------------------------------------------- pruning tables
const N_SLICE = 495; // combinations of 4 slice-edge positions among 12
const SLICE_SOLVED = 494; // combo of positions {8,9,10,11}
let P1F, P1T, P2C, P2E; // pruning tables (Uint8)

function bfsFill(t, goal, size, next) {
  t.fill(255);
  t[goal] = 0;
  const q = new Int32Array(size);
  let qh = 0, qt = 0;
  q[qt++] = goal;
  while (qh < qt) {
    const idx = q[qh++];
    const d = t[idx] + 1;
    next(idx, d, (j) => {
      if (t[j] === 255) { t[j] = d; q[qt++] = j; }
    });
  }
  return t;
}
function buildPruningTables() {
  P1F = new Uint8Array(2048 * N_SLICE);
  bfsFill(P1F, SLICE_SOLVED, 2048 * N_SLICE, (idx, d, emit) => {
    const flip = (idx / N_SLICE) | 0, slice = idx % N_SLICE;
    for (let m = 0; m < 18; m++) {
      const nf = FL[flip * 18 + m];
      const ns = (SE[(slice * 24) * 18 + m] / 24) | 0;
      emit(nf * N_SLICE + ns);
    }
  });
  P1T = new Uint8Array(2187 * N_SLICE);
  bfsFill(P1T, SLICE_SOLVED, 2187 * N_SLICE, (idx, d, emit) => {
    const twist = (idx / N_SLICE) | 0, slice = idx % N_SLICE;
    for (let m = 0; m < 18; m++) {
      const nt = TW[twist * 18 + m];
      const ns = (SE[(slice * 24) * 18 + m] / 24) | 0;
      emit(nt * N_SLICE + ns);
    }
  });
  P2C = new Uint8Array(40320);
  bfsFill(P2C, 0, 40320, (idx, d, emit) => {
    for (let k = 0; k < 10; k++) emit(CP[idx * 10 + k]);
  });
  P2E = new Uint8Array(40320 * 24);
  bfsFill(P2E, 0, 40320 * 24, (idx, d, emit) => {
    const ep8 = (idx / 24) | 0, sp = idx % 24;
    for (let k = 0; k < 10; k++) emit(E8[ep8 * 10 + k] * 24 + SP[sp * 10 + k]);
  });
}

// ---------------------------------------------------------------- search
// Whole-cube orientations: which face becomes U. [rotation axis, dir, faceMap]
// faceMap[f'] = original face of the face now at f' (moves translate back through it).
function faceCenters() {
  return [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
}
function faceMapFor(axis, dir) {
  if (axis === -1) return [0, 1, 2, 3, 4, 5];
  const centers = faceCenters();
  const map = new Array(6);
  for (let f = 0; f < 6; f++) {
    const q = rotPt(centers[f], axis, dir);
    const f2 = centers.findIndex((c) => c[0] === q[0] && c[1] === q[1] && c[2] === q[2]);
    map[f2] = f;
  }
  return map;
}
const ORIENTATIONS = [
  { perm: null, faceMap: [0, 1, 2, 3, 4, 5] },              // U stays U
  { perm: rotationPerm(0, -1), faceMap: faceMapFor(0, -1) }, // F becomes U
  { perm: rotationPerm(2, 1), faceMap: faceMapFor(2, 1) },   // R becomes U
];
// The inverse of a cubie state: invCp[cp[i]] = i, invCo[cp[i]] = -co[i] (mod 3);
// invEp[ep[i]] = i, invEo[ep[i]] = eo[i]. Solving the inverse and inverting the
// move sequence gives a second, independent candidate solution for the original.
function inverseState(st) {
  const inv = solvedState();
  for (let i = 0; i < 8; i++) { inv.cp[st.cp[i]] = i; inv.co[st.cp[i]] = (3 - st.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[st.ep[i]] = i; inv.eo[st.ep[i]] = st.eo[i]; }
  return inv;
}
const INV_POWER = [2, 1, 0];
function invertMoves(moves) {
  return moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + INV_POWER[m % 3]);
}

function rotateState(st, perm, faceMap) {
  // A whole-cube rotation is a change of frame, not a new cubie state: the facelet
  // permutation alone moves the stickers but leaves their (old) colours, so the
  // string it produces has permuted centres and is not a valid cube in the
  // standard frame (the kit's parser rejects it; mine parsed it to an impossible
  // state). Relabel the colours too: the stickers that land on new face f' were
  // old face faceMap[f']'s, so old colour FACES[faceMap[f']] becomes FACES[f'].
  const s = applyFaceletPerm(stringify(st), perm);
  const colorMap = {};
  for (let f = 0; f < 6; f++) colorMap[FACES[f]] = FACES[faceMap.indexOf(f)];
  let t = '';
  for (let j = 0; j < 54; j++) t += colorMap[s[j]];
  return parseFacelets(t);
}

function twoPhase(start, nodeBudget, maxLen = 23) {
  const path = new Int8Array(64);
  let nodes = 0;
  let stop = false;
  let best = null;
  let bestLen = maxLen; // only accept solutions strictly shorter than this
  const flip0 = getFlip(start), twist0 = getTwist(start);
  // Phase-1 tracks the slice COMBO (0..494), not the full sliceEdges value
  // (combo*24+order); the order part is irrelevant in phase 1.
  const slice0 = (getSliceEdges(start) / 24) | 0;
  const dist1 = (flip, twist, slice) =>
    Math.max(P1F[flip * N_SLICE + slice], P1T[twist * N_SLICE + slice]);
  const dist2 = (cp, ep8, sp) => Math.max(P2C[cp], P2E[ep8 * 24 + sp]);

  function phase2(depth, togo, cp, ep8, sp, last) {
    if (++nodes > nodeBudget) { stop = true; return false; }
    const d = dist2(cp, ep8, sp);
    if (togo === 0) return d === 0;
    if (d > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k], kk = M2K[m];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, CP[cp * 10 + kk], E8[ep8 * 10 + kk], SP[sp * 10 + kk], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1) {
    const st = cloneState(start);
    for (let i = 0; i < d1; i++) applyMoveInPlace(st, path[i]);
    const cp = getCornerPerm(st), ep8 = getEdgePerm8(st), sp = getSlicePerm(st);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(cp, ep8, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, cp, ep8, sp, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++nodes > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1, togo - 1,
        FL[flip * 18 + m], TW[twist * 18 + m],
        (SE[(slice * 24) * 18 + m] / 24) | 0, (m / 3) | 0,
      );
      if (stop) return;
    }
  }
  const d1min = dist1(flip0, twist0, slice0);
  for (let d1 = d1min; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
  }
  return { moves: best, nodes: Math.min(nodes, nodeBudget), bestLen };
}

// Solve one cube (facelet string); returns move numbers or null.
// Best of 6 searches: 3 whole-cube orientations (UD, FB, LR as the phase-1 axis)
// x the cube and its inverse. Each search is node-budgeted (deterministic, never
// clock-based) and only looks for a solution strictly shorter than the best so far.
const NODES_PER_SEARCH = 6000000;

function solveCube(facelets) {
  const base = parseFacelets(facelets);
  if (base === null) return null;
  const inv = inverseState(base);
  let best = null;
  let bestLen = 23;
  for (let o = 0; o < 3 && bestLen > 14; o++) {
    const rot = ORIENTATIONS[o];
    const oriented = rot.perm === null ? base : rotateState(base, rot.perm, rot.faceMap);
    const res = twoPhase(oriented, NODES_PER_SEARCH, bestLen);
    if (res.moves !== null && res.moves.length < bestLen) {
      best = res.moves.map((m) => rot.faceMap[(m / 3) | 0] * 3 + (m % 3));
      bestLen = res.moves.length;
    }
    if (bestLen <= 14) break;
    const orientedInv = rot.perm === null ? inv : rotateState(inv, rot.perm, rot.faceMap);
    const resInv = twoPhase(orientedInv, NODES_PER_SEARCH, bestLen);
    if (resInv.moves !== null) {
      const sol = invertMoves(resInv.moves).map((m) => rot.faceMap[(m / 3) | 0] * 3 + (m % 3));
      if (sol.length < bestLen) { best = sol; bestLen = sol.length; }
    }
  }
  return best;
}



// ---------------------------------------------------------------- driver
// Reads MAKEFUN_INPUT_DIR/<id>/cube.txt for every instance, solves each cube,
// writes MAKEFUN_OUTPUT_DIR/<id>/solution.txt (moves separated by single spaces).
// A cube that cannot be solved (or fails replay verification) gets an empty,
// valid-format solution rather than a malformed one.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

buildMoveTables();
buildPruningTables();

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  let moves = null;
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    moves = solveCube(facelets);
    if (moves !== null && !verifySolution(facelets, moves)) moves = null;
  } catch {
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves === null ? '\n' : moves.map(moveName).join(' ') + '\n');
}
