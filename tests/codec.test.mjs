// Round-trip tests for the link format. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../src/card/codec.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2021 } }).outputText;
const codec = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const { encodeCard, decodeCard, codeFromUrl, cardUrl, emptyCard, LIMITS } = codec;

test('a card survives the trip through a link', async () => {
  const card = { ...emptyCard('nl'), to: 'Oma Riet', from: 'Andrea 🌱', message: 'Lieve oma,\n\nFijne kerst!\nTot snel — ❤️ “quotes” & <b>tags</b>', title: 'Fijne\nKerst', snow: true, wind: 2 };
  const url = cardUrl('https://example.org/card/?old=1#junk', await encodeCard(card));
  assert.ok(url.startsWith('https://example.org/card/#c='));
  assert.deepEqual(await decodeCard(codeFromUrl(url)), card);
});

test('defaults are left out of the link', async () => {
  const code = await encodeCard({ ...emptyCard('en'), message: 'Hi' });
  assert.ok(code.length < 24, code);
  assert.deepEqual(await decodeCard(code), { ...emptyCard('en'), message: 'Hi' });
});

test('long messages compress', async () => {
  const message = 'We wish you a merry Christmas and a happy new year. '.repeat(20).trim();
  const code = await encodeCard({ ...emptyCard(), message });
  assert.equal(code[0], '1');
  assert.ok(code.length < message.length / 2);
  assert.equal((await decodeCard(code)).message, message);
});

test('fields are capped', async () => {
  const card = await decodeCard(await encodeCard({ ...emptyCard(), to: 'x'.repeat(500), message: 'y'.repeat(5000) }));
  assert.equal(card.to.length, LIMITS.to);
  assert.equal(card.message.length, LIMITS.message);
});

test('damaged or hostile codes give null or plain text, never an error', async () => {
  for (const bad of ['', '1', '0', '9abc', '1!!!!', '0bm90IGpzb24', '1' + 'A'.repeat(50)]) {
    assert.equal(await decodeCard(bad), null, bad);
  }
  const odd = Buffer.from(JSON.stringify({ t: 42, m: ['x'], w: 9, l: 'xx', s: 'yes' })).toString('base64url');
  assert.deepEqual(await decodeCard('0' + odd), emptyCard('en'));
  const arr = Buffer.from('[1,2]').toString('base64url');
  assert.equal(await decodeCard('0' + arr), null);
});

test('the code is read from # first, then from ?c=', () => {
  assert.equal(codeFromUrl('https://a.b/#c=1abc'), '1abc');
  assert.equal(codeFromUrl('https://a.b/?c=0xyz'), '0xyz');
  assert.equal(codeFromUrl('https://a.b/?c=0xyz#c=1abc'), '1abc');
  assert.equal(codeFromUrl('https://a.b/'), null);
});
