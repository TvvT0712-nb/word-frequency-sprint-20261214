// Tests for main.ts: spawn it the way the grader does (input dir -> output dir).
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
let passed = 0;
function run(input, expected, name) {
  const root = mkdtempSync(join(tmpdir(), 'wf-'));
  const inDir = join(root, 'input'), outDir = join(root, 'output');
  mkdirSync(inDir); mkdirSync(outDir);
  writeFileSync(join(inDir, 'case.in'), input);
  const r = spawnSync(process.execPath, [join(here, 'main.ts')], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: inDir, MAKEFUN_OUTPUT_DIR: outDir },
    encoding: 'utf8', timeout: 10000,
  });
  assert.strictEqual(r.status, 0, `${name}: exit ${r.status} ${r.stderr}`);
  const got = readFileSync(join(outDir, 'case.out'), 'utf8');
  assert.strictEqual(got, expected, `${name}:\nexpected ${JSON.stringify(expected)}\ngot      ${JSON.stringify(got)}`);
  passed++; console.log('ok -', name);
}

run('beta alpha beta gamma alpha beta\ndelta alpha\n',
    'alpha 3\nbeta 3\ndelta 1\ngamma 1\n', 'brief sample, tie lex order');
run('  solo\tsolo\nduo  duo duo',
    'duo 3\nsolo 2\n', 'fewer than ten, no trailing whitespace');
run('\t  \nconstructor ab b abc  ab\tabab aba\n' +
    'ten '.repeat(10) + '\n' + 'nine '.repeat(9) + '\n\n' +
    'ab   aba abab b  abc\rabb abb\n   \t \nconstructor constructor zebra zebra zebra a a a a',
    'ten 10\nnine 9\na 4\nab 3\nconstructor 3\nzebra 3\naba 2\nabab 2\nabb 2\nabc 2\n',
    'edges: constructor, prefix lex, 10th-place tie cut, mixed whitespace');
run('b b a a c', 'a 2\nb 2\nc 1\n', 'first and last word bare');
run('zz yy xx ww vv uu tt ss rr qq pp oo',
    'oo 1\npp 1\nqq 1\nrr 1\nss 1\ntt 1\nuu 1\nvv 1\nww 1\nxx 1\n',
    'all tie at 1, lex cut to ten');
// Long words sharing a 2999-letter prefix, differing in last letter; plus prefix-of-other.
const p = 'a'.repeat(2999);
run(`${p}b ${p}b ${p}a ${p} ${p}b ${p}a short short`,
    `${p}b 3\n${p}a 2\nshort 2\n${p} 1\n`, '3000-letter words, shared prefix');
// Counts past 65535.
run('x '.repeat(70000) + 'y '.repeat(65536) + 'z',
    'x 70000\ny 65536\nz 1\n', 'counts past 65535');
// 12+ letter words (past packed-key range) and near-identical longish words.
run('abcdefghijkl abcdefghijkl abcdefghijkm abcdefghijkl abcdefghijkm abcdefghijk',
    'abcdefghijkl 3\nabcdefghijkm 2\nabcdefghijk 1\n', '12-letter words exact');
// Many distinct, all tied: lex-first ten win even if they appear last.
{
  const words = [];
  for (let i = 0; i < 5000; i++) {
    let w = '', n = i;
    do { w = String.fromCharCode(97 + (n % 26)) + w; n = Math.floor(n / 26); } while (n > 0);
    words.push('m' + w.padStart(4, 'a'));
  }
  const input = words.slice().reverse().join(' ') + ' ' + words.join(' ');
  const expected = words.slice().sort().slice(0, 10).map(w => `${w} 2`).join('\n') + '\n';
  run(input, expected, '5000 distinct tied, lex-first ten appear last');
}
console.log(`\n${passed} tests passed`);

// Randomised fuzz vs a brute-force oracle, across word-length shapes.
{
  let seed = 424242;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const oracle = text => {
    const m = new Map();
    for (const w of text.match(/[a-z]+/g) || []) m.set(w, (m.get(w) || 0) + 1);
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10);
    return rows.map(([w, c]) => `${w} ${c}`).join('\n') + (rows.length ? '\n' : '');
  };
  const seps = [' ', '  ', '\t', '\n', '\r\n', '\r', ' \t \n '];
  for (let trial = 0; trial < 14; trial++) {
    const vocab = new Set();
    const maxLen = [2, 3, 5, 11, 12, 30, 400][trial % 7];
    while (vocab.size < 300) {
      const len = 1 + Math.floor(rnd() * maxLen);
      let w = '';
      for (let k = 0; k < len; k++) w += String.fromCharCode(97 + Math.floor(rnd() * 26));
      vocab.add(w);
    }
    const words = [...vocab];
    if (trial % 3 === 0) words.push('constructor', 'a', 'ab', 'aba', 'b');
    let text = rnd() < 0.5 ? ' \t' : '';
    const total = 2000 + Math.floor(rnd() * 20000);
    for (let k = 0; k < total; k++) {
      text += words[Math.floor(words.length * Math.pow(rnd(), 1.8))];
      text += seps[Math.floor(rnd() * seps.length)];
    }
    if (rnd() < 0.5) text = text.replace(/[ \t\r\n]+$/, '');
    run(text, oracle(text), `fuzz trial ${trial} maxLen=${maxLen}`);
  }
}
console.log(`\nall ${passed} tests passed`);
