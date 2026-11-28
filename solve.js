// Fast drop-in for makefun-diff 1.0.0 (make.fun's own line diff).
//
// run(input) returns exactly what makefun-diff 1.0.0's diffPatch returns for
// { old, new }: make.fun's patch of the two texts, as one string. The rule,
// from the house baseline's header: a text is cut after every "\n" (the only
// separator; "\r" is part of its line) and a last line with no "\n" is a line
// too; two lines are equal only when they are the same code units, newline
// or its absence included. The edit script keeps the common prefix of lines,
// then the common suffix of the lines left; between them Myers's greedy
// search from the first lines, keeping on each diagonal the path reaching
// furthest into the old text, the deletion winning when a deletion and an
// insertion reach the same point, never moving past either text's end,
// pruning no edge diagonal, following every run of equal lines as far as it
// goes; the first path to reach both ends is the script.
//
// Speed, against the house baseline (which tokenizes with split plus a
// template rebuild per line, then runs Myers with a linked list of path
// objects, one allocation per step):
//  - Lines are interned once per case: text.split("\n") gives the parts, one
//    Map turns each distinct part into a small integer id, so every line
//    comparison in the search is one integer compare. A bare last line (no
//    trailing "\n") gets a negative id, so it never equals a line that ends
//    in "\n" with the same content, and two bare last lines share an id
//    only when their contents are equal.
//  - Myers runs on one flat typed array: a module-level scratch buffer
//    holds every level's furthest-reaching x, level d at offset d*(d+1)/2
//    with d+1 diagonals, so a step is a few indexed reads and one write,
//    no allocation at all. Only the diagonal that can reach both ends is
//    checked for the end, once per level. The script is recovered by
//    walking the stored levels back down, replaying the same tie-break
//    the forward pass used.
//  - The patch is built by pushing the header, hunk headers and line pieces
//    into one array and joining once, with no per-line template literal.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

// A scratch buffer for Myers's levels, reused from one case to the next.
// It holds no answer: every slot a run reads was written earlier in that
// same run (level d reads only level d-1, and level 0 is written first),
// so reusing it cannot change any answer.
let scratchBuf = null;
let scratchU16 = false;

/** The runs of the edit script of a into b, [{ kind, count }] in order.
 *  a and b carry one sentinel past their ends (a[N] and b[M] are values no
 *  line id equals), so a snake is one integer compare per line. */
function editRuns(a, b) {
  const N = a.length - 1;
  const M = b.length - 1;
  // One flat buffer for every level's furthest x (lines consumed, +1 so 0
  // means "no path on this diagonal"). Level d starts at d*(d+1)/2 and
  // holds d+1 diagonals, j = 0..d, diagonal k = 2*j - d. The previous
  // level's diagonals k-1 and k+1 sit at j-1 and j of that level. x fits
  // in 16 bits whenever the old text has under 65535 lines, which the
  // generator's cases always do; otherwise a 32-bit buffer is used.
  const u16 = N + 1 < 65536;
  let v = scratchBuf;
  if (v === null || scratchU16 !== u16 || v.length < 1 << 23) {
    v = u16 ? new Uint16Array(1 << 23) : new Int32Array(1 << 23);
    scratchBuf = v;
    scratchU16 = u16;
  }
  const ensure = (d) => {
    const need = ((d + 1) * (d + 2)) / 2;
    if (need <= v.length) return;
    let size = v.length;
    while (size < need) size *= 2;
    const next = u16 ? new Uint16Array(size) : new Int32Array(size);
    next.set(v);
    v = next;
    scratchBuf = v;
  };

  // d = 0: the snake from the start, before any edit.
  let x = 0;
  while (a[x] === b[x]) x++;
  v[0] = x + 1;
  if (x >= N && x >= M) return [];

  let D = -1;
  let jEnd = 0;
  // Only one diagonal can ever reach both ends: k = N - M. At level d it
  // is j = (d + N - M)/2, when that is a whole number in range, so the
  // search checks for the end once per level, after it, instead of once
  // per diagonal.
  for (let d = 1; d <= N + M; d++) {
    ensure(d);
    const base = (d * (d + 1)) / 2;
    const prev = ((d - 1) * d) / 2;
    // j = 0 (k = -d): only the insertion from the previous level's j = 0.
    {
      const adS = v[prev];
      const ad = adS - 1;
      const ins = adS !== 0 && ad - 1 + d < M ? ad : -1;
      let xx = ins;
      if (xx >= 0) {
        let yy = xx + d;
        while (a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        v[base] = xx + 1;
      } else {
        v[base] = 0;
      }
    }
    for (let j = 1; j < d; j++) {
      const k = 2 * j - d;
      const rmS = v[prev + j - 1];
      const adS = v[prev + j];
      const rm = rmS - 1;
      const ad = adS - 1;
      // The x each candidate reaches; -1 when it cannot move at all.
      // Furthest into the old text wins; the deletion wins a tie.
      const del = rmS !== 0 && rm < N ? rm + 1 : -1;
      const ins = adS !== 0 && ad - 1 - k < M ? ad : -1;
      let xx = del >= ins ? del : ins;
      if (xx < 0) {
        v[base + j] = 0;
        continue;
      }
      let yy = xx - k;
      while (a[xx] === b[yy]) {
        xx++;
        yy++;
      }
      v[base + j] = xx + 1;
    }
    // j = d (k = d): only the deletion from the previous level's j = d-1.
    {
      const rmS = v[prev + d - 1];
      const rm = rmS - 1;
      const del = rmS !== 0 && rm < N ? rm + 1 : -1;
      let xx = del;
      if (xx >= 0) {
        let yy = xx - d;
        while (a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        v[base + d] = xx + 1;
      } else {
        v[base + d] = 0;
      }
    }
    const jT = d + N - M;
    if (jT % 2 === 0) {
      const j = jT / 2;
      if (j >= 0 && j <= d && v[base + j] - 1 >= N) {
        D = d;
        jEnd = j;
        break;
      }
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the stored levels back down, replaying each level's choice.
  const kinds = [];
  const counts = [];
  let d = D;
  let j = jEnd;
  x = v[(D * (D + 1)) / 2 + jEnd] - 1;
  while (d > 0) {
    const prev = ((d - 1) * d) / 2;
    const k = 2 * j - d;
    const rmS = j > 0 ? v[prev + j - 1] : 0;
    const adS = j < d ? v[prev + j] : 0;
    const rm = rmS - 1;
    const ad = adS - 1;
    const canRemove = rmS !== 0 && rm < N;
    const canAdd = adS !== 0 && ad - 1 - k < M;
    const deletion = canRemove && (!canAdd || rm >= ad - 1);
    const editX = deletion ? rm + 1 : ad;
    const snake = x - editX;
    if (snake > 0) {
      kinds.push(KEEP);
      counts.push(snake);
    }
    kinds.push(deletion ? DELETE : INSERT);
    counts.push(1);
    x = deletion ? rm : ad;
    j = deletion ? j - 1 : j;
    d--;
  }
  if (x > 0) {
    kinds.push(KEEP);
    counts.push(x);
  }
  // Reverse, merging runs of one kind that touch.
  const runs = [];
  for (let i = kinds.length - 1; i >= 0; i--) {
    const kind = kinds[i];
    const count = counts[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  if (oldText === newText) {
    let n = 0;
    let at = 0;
    for (;;) {
      const nl = oldText.indexOf('\n', at);
      if (nl < 0) break;
      n++;
      at = nl + 1;
    }
    if (at < oldText.length) n++;
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }

  const oldParts = oldText.split('\n');
  const newParts = newText.split('\n');
  const n = oldParts[oldParts.length - 1] === '' ? oldParts.length - 1 : oldParts.length;
  const m = newParts[newParts.length - 1] === '' ? newParts.length - 1 : newParts.length;
  const oldBare = oldParts[oldParts.length - 1] !== '';
  const newBare = newParts[newParts.length - 1] !== '';

  // Intern every distinct line part once; a line's id is its identity.
  const ids = new Map();
  let nextId = 0;
  const oldIds = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const p = oldParts[i];
    let id = ids.get(p);
    if (id === undefined) {
      id = nextId++;
      ids.set(p, id);
    }
    oldIds[i] = id;
  }
  const newIds = new Int32Array(m);
  for (let j = 0; j < m; j++) {
    const p = newParts[j];
    let id = ids.get(p);
    if (id === undefined) {
      id = nextId++;
      ids.set(p, id);
    }
    newIds[j] = id;
  }
  // A bare last line never equals a line ending in "\n"; two bare last
  // lines share an id only when their contents are equal.
  if (oldBare && newBare) {
    if (oldParts[n - 1] === newParts[m - 1]) {
      oldIds[n - 1] = -2;
      newIds[m - 1] = -2;
    } else {
      oldIds[n - 1] = -2;
      newIds[m - 1] = -3;
    }
  } else if (oldBare) {
    oldIds[n - 1] = -2;
  } else if (newBare) {
    newIds[m - 1] = -2;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && oldIds[prefix] === newIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && oldIds[n - 1 - suffix] === newIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  // The middle, copied with one sentinel past each end (a value no line id
  // equals), so the search's snakes need no bounds checks.
  const midN = n - suffix - prefix;
  const midM = m - suffix - prefix;
  const midA = new Int32Array(midN + 1);
  midA.set(oldIds.subarray(prefix, n - suffix));
  midA[midN] = -100;
  const midB = new Int32Array(midM + 1);
  midB.set(newIds.subarray(prefix, m - suffix));
  midB[midM] = -200;
  runs.push(...editRuns(midA, midB));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const pushLine = (op, part, bare) => {
    out.push(op, part, bare ? '\n%\n' : '\n');
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine('=', oldParts[at], oldBare && at === n - 1);
      for (let i = 0; i < c.dels; i++) pushLine('-', oldParts[c.o + i], oldBare && c.o + i === n - 1);
      for (let i = 0; i < c.ins; i++) pushLine('+', newParts[c.p + i], newBare && c.p + i === m - 1);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine('=', oldParts[at], oldBare && at === n - 1);
  }
  return out.join('');
}
