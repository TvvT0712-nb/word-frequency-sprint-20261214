// Fastest Top-10 Word Frequency Sprint — single-file Node entry.
//
// Idea: never allocate a string per word occurrence.
//  - Words of 1-3 letters are counted in a direct-indexed Int32Array
//    (26 + 26^2 + 26^3 slots); only touched slots are examined later.
//  - Words of 4-11 letters are packed exactly into a base-27 integer
//    (digits 1..26, so the packing is injective and 27^11 < 2^53 keeps
//    every key an exact double) and counted in an open-addressing hash
//    table over typed arrays. Equality is the packed key itself, so no
//    hash collision can merge two different words.
//  - Words of 12+ letters go to a second typed-array table keyed by an
//    incremental hash of the suffix plus the packed 11-letter prefix,
//    with exact byte comparison (Buffer.compare) on every candidate
//    match, so 3000-letter words sharing a 2999-letter prefix and the
//    planted hash-collision families are counted exactly.
//  - Top-10 selection compares counts first and only materialises a
//    word when it can enter the top 10. Lexicographic order of packed
//    keys is compared numerically via left-alignment (key * 27^(11-len)
//    orders exactly like the word, prefix-shorter first), so ties at
//    the 10th place are resolved without decoding thousands of words.
const { readdirSync, readFileSync, writeFileSync } = require('node:fs');

const POW27 = [1, 27, 729, 19683, 531441, 14348907, 387420489,
  10460353203, 282429536481, 7625597484987, 205891132094649, 5559060566555523];

function decodePacked(key) {
  const chars = [];
  while (key > 0) {
    const d = key % 27;
    chars.push(96 + d);
    key = (key - d) / 27;
  }
  chars.reverse();
  return String.fromCharCode.apply(null, chars);
}
function packedLen(key) {
  let len = 1;
  while (key >= POW27[len]) len++;
  return len;
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const names = readdirSync(inDir);
let inName = names[0];
for (let i = 0; i < names.length; i++) {
  if (names[i].endsWith('.in')) { inName = names[i]; break; }
}
const buf = readFileSync(inDir + '/' + inName);
const n = buf.length;

// --- direct counters for 1-3 letter words ---
const direct = new Int32Array(18278); // 26 + 676 + 17576
const touched = [];

// --- packed-key table for 4-11 letter words ---
let cap = n < 8192 ? 1024 : n < 262144 ? 16384 : 65536;
let mask = cap - 1;
let keys = new Float64Array(cap);
let counts = new Int32Array(cap);
let occupied = [];
let distinct = 0;

// --- long-word table (12+ letters), allocated on first use ---
let lcap = 0, lmask = 0, ldistinct = 0;
let lstart = null, llen = null, lcount = null, lhash = null, locc = null;

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) { i++; continue; }
  const start = i;
  let key = 0;   // base-27 packing of the first 11 letters
  let lh = 0;    // rolling hash of letters from the 12th on
  let len = 0;
  while (i < n && (c = buf[i]) >= 97 && c <= 122) {
    if (len < 11) key = key * 27 + (c - 96);
    else lh = Math.imul(lh, 31) + c;
    len++; i++;
  }

  if (len <= 3) {
    // Recover the base-26 direct index from the base-27 digits.
    let di;
    if (len === 1) {
      di = key - 1;
    } else if (len === 2) {
      const d2 = key % 27, d1 = (key - d2) / 27;
      di = 26 + (d1 - 1) * 26 + (d2 - 1);
    } else {
      const d3 = key % 27;
      const r = (key - d3) / 27;
      const d2 = r % 27, d1 = (r - d2) / 27;
      di = 702 + ((d1 - 1) * 26 + (d2 - 1)) * 26 + (d3 - 1);
    }
    if (direct[di] === 0) touched.push(di);
    direct[di]++;
    continue;
  }

  if (len > 11) {
    if (lcap === 0) {
      lcap = 8192; lmask = lcap - 1;
      lstart = new Int32Array(lcap).fill(-1);
      llen = new Int32Array(lcap);
      lcount = new Int32Array(lcap);
      lhash = new Int32Array(lcap);
      locc = [];
    }
    const h = (Math.imul(key | 0, 31) ^ lh ^ len) | 0;
    let slot = Math.imul(h, 2654435761) & lmask;
    for (;;) {
      const s0 = lstart[slot];
      if (s0 === -1) {
        lstart[slot] = start; llen[slot] = len; lcount[slot] = 1; lhash[slot] = h;
        locc.push(slot); ldistinct++;
        if (ldistinct > lcap * 0.7) {
          const os = lstart, ol = llen, oc = lcount, oh = lhash, ocap = lcap;
          lcap *= 2; lmask = lcap - 1;
          lstart = new Int32Array(lcap).fill(-1);
          llen = new Int32Array(lcap); lcount = new Int32Array(lcap); lhash = new Int32Array(lcap);
          locc = [];
          for (let j = 0; j < ocap; j++) {
            if (os[j] === -1) continue;
            let s = Math.imul(oh[j], 2654435761) & lmask;
            while (lstart[s] !== -1) s = (s + 1) & lmask;
            lstart[s] = os[j]; llen[s] = ol[j]; lcount[s] = oc[j]; lhash[s] = oh[j];
            locc.push(s);
          }
        }
        break;
      }
      if (lhash[slot] === h && llen[slot] === len &&
          buf.compare(buf, start, i, s0, s0 + len) === 0) {
        lcount[slot]++;
        break;
      }
      slot = (slot + 1) & lmask;
    }
    continue;
  }

  const h = Math.imul(key | 0, 2654435761);
  let slot = h & mask;
  const step = (h >>> 16) | 1; // double hashing, odd step, power-of-two cap
  for (;;) {
    const k = keys[slot];
    if (k === key) { counts[slot]++; break; }
    if (k === 0) {
      keys[slot] = key; counts[slot] = 1; distinct++;
      occupied.push(slot);
      if (distinct > cap * 0.7) {
        const oldK = keys, oldC = counts, oldCap = cap;
        cap *= 2; mask = cap - 1;
        keys = new Float64Array(cap); counts = new Int32Array(cap);
        occupied = [];
        for (let j = 0; j < oldCap; j++) {
          const ok = oldK[j];
          if (ok === 0) continue;
          const hh = Math.imul(ok | 0, 2654435761);
          let s = hh & mask;
          const st = (hh >>> 16) | 1;
          while (keys[s] !== 0) s = (s + st) & mask;
          keys[s] = ok; counts[s] = oldC[j];
          occupied.push(s);
        }
      }
      break;
    }
    slot = (slot + step) & mask;
  }
}

// --- top-10 selection ---
// top entries: [count, norm|null, word|null, refKind, ref]
// refKind 0 = packed key, 1 = direct index, 2 = long-word start (ref2 = len)
const top = [];
function wordOf(e) {
  if (e[2] !== null) return e[2];
  let w;
  if (e[3] === 0) {
    w = decodePacked(e[4]);
  } else if (e[3] === 1) {
    const di = e[4];
    let len, v;
    if (di < 26) { len = 1; v = di; }
    else if (di < 702) { len = 2; v = di - 26; }
    else { len = 3; v = di - 702; }
    const chars = new Array(len);
    for (let k = len - 1; k >= 0; k--) { chars[k] = 97 + (v % 26); v = Math.floor(v / 26); }
    w = String.fromCharCode.apply(null, chars);
  } else {
    w = buf.toString('latin1', e[4], e[4] + e[5]);
  }
  e[2] = w;
  return w;
}
// Is candidate (cnt, norm, entry) strictly better than existing e?
function better(cnt, norm, cand, e) {
  if (cnt !== e[0]) return cnt > e[0];
  if (norm !== null && e[1] !== null) return norm < e[1];
  return wordOf(cand) < wordOf(e);
}
function offer(cnt, norm, kind, ref, ref2) {
  if (top.length === 10 && cnt < top[9][0]) return;
  const cand = [cnt, norm, null, kind, ref, ref2];
  if (top.length === 10 && !better(cnt, norm, cand, top[9])) return;
  let pos = top.length;
  while (pos > 0 && better(cnt, norm, cand, top[pos - 1])) pos--;
  top.splice(pos, 0, cand);
  if (top.length > 10) top.length = 10;
}

for (let j = 0; j < occupied.length; j++) {
  const slot = occupied[j];
  const cnt = counts[slot];
  if (top.length === 10 && cnt < top[9][0]) continue;
  const key = keys[slot];
  offer(cnt, key * POW27[11 - packedLen(key)], 0, key, 0);
}
for (let j = 0; j < touched.length; j++) {
  const di = touched[j];
  const cnt = direct[di];
  if (top.length === 10 && cnt < top[9][0]) continue;
  let len, v;
  if (di < 26) { len = 1; v = di; }
  else if (di < 702) { len = 2; v = di - 26; }
  else { len = 3; v = di - 702; }
  let key;
  if (len === 1) key = v + 1;
  else if (len === 2) key = (Math.floor(v / 26) + 1) * 27 + (v % 26) + 1;
  else key = ((Math.floor(v / 676) + 1) * 27 + (Math.floor(v / 26) % 26) + 1) * 27 + (v % 26) + 1;
  offer(cnt, key * POW27[11 - len], 1, di, 0);
}
if (locc !== null) {
  for (let j = 0; j < locc.length; j++) {
    const slot = locc[j];
    offer(lcount[slot], null, 2, lstart[slot], llen[slot]);
  }
}

let out = '';
for (let j = 0; j < top.length; j++) out += wordOf(top[j]) + ' ' + top[j][0] + '\n';
writeFileSync(outDir + '/' + inName.replace(/\.in$/, '.out'), out);
