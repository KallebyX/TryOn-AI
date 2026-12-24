import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Isolated ProductDetails handler tests. Every image string is non-image fixture bytes.
// No real photo, browser, network, SDK, provider, storage or API credentials.
const source = readFileSync(new URL('../src/pages/ProductDetails.tsx', import.meta.url), 'utf8');
const start = source.indexOf('  const handleTryOnUpload =');
const end = source.indexOf('  const [error, setError]', start);
assert.ok(start >= 0 && end > start);
const handler = stripTypeScriptTypes(source.slice(start, end), { mode: 'strip' });
const INPUT = 'Zml4dHVyZQ==';
const output = (data = 'bW9jaw==', mimeType = 'image/png') => ({
  candidates: [{ content: { parts: [{ inlineData: { data, mimeType } }] } }],
});
const valid = () => ({ text: '{"isValid":true,"analysis":"fixture"}' });

function fixture(options = {}) {
  let reads = 0, calls = 0, counts = 0, confirms = 0, active = true, analyzing = false;
  let result = { isValid: true, views: { original: 'prior fixture' } };
  const queue = [...(options.responses ?? [valid(), output(), output(), output()])];
  const lock = { current: false };
  class Reader {
    readAsDataURL(file) {
      reads++;
      if (options.readFailure) { this.onerror(); return; }
      this.result = 'data:' + file.type + ';base64,' + INPUT;
      this.onload();
    }
  }
  const fn = runInNewContext(handler + '\n;handleTryOnUpload;', {
    product: { name: 'fixture', style: 'fixture' },
    window: { confirm: () => { confirms++; return options.consent !== false; } },
    FileReader: Reader,
    tryOnInFlight: lock,
    ai: { models: { generateContent: async () => {
      calls++;
      assert.ok(confirms > 0, 'consent must precede provider mock');
      const value = queue.shift();
      if (value instanceof Error) throw value;
      return value;
    } } },
    fetch: async (path, opts) => {
      assert.equal(path, '/api/ai/try-on/increment'); assert.equal(opts.method, 'POST');
      counts++;
    },
    setTryOnResult: (v) => { result = v; },
    setTryOnActive: (v) => { active = v; },
    setAnalyzing: (v) => { analyzing = v; },
    setActiveView() {}, setZoomLevel() {},
    console: { error() {} },
  });
  return {
    run: () => fn({ target: { files: [{ type: options.type ?? 'image/png', size: options.size ?? 32 }], value: 'fixture' } }),
    state: () => ({ reads, calls, counts, confirms, active, analyzing, result, locked: lock.current }),
  };
}
const cases = [
  ['declined consent', { consent: false }, 0, 0, 0, null],
  ['unsupported type', { type: 'image/svg+xml' }, 0, 0, 0, false],
  ['empty file', { size: 0 }, 0, 0, 0, false],
  ['oversize file', { size: 10 * 1024 * 1024 + 1 }, 0, 0, 0, false],
  ['unreadable fixture', { readFailure: true }, 1, 0, 0, false],
  ['negative validation', { responses: [{ text: '{"isValid":false}' }] }, 1, 1, 0, false],
  ['truthy string not valid', { responses: [{ text: '{"isValid":"true"}' }] }, 1, 1, 0, false],
  ['missing first output', { responses: [valid(), {}] }, 1, 2, 0, false],
  ['missing later output', { responses: [valid(), output(), {}] }, 1, 3, 0, false],
  ['source bytes echoed', { responses: [valid(), output(INPUT)] }, 1, 2, 0, false],
  ['unexpected output MIME', { responses: [valid(), output('bW9jaw==', 'text/html')] }, 1, 2, 0, false],
  ['invalid output encoding', { responses: [valid(), output('not base64!')] }, 1, 2, 0, false],
  ['quota failure', { responses: [valid(), new Error('429')] }, 1, 2, 0, false],
  ['three complete mocked views', {}, 1, 4, 1, true],
];
for (const [name, options, reads, calls, counts, validResult] of cases) {
  test(name, async () => {
    const f = fixture(options); await f.run(); const s = f.state();
    assert.equal(s.reads, reads); assert.equal(s.calls, calls); assert.equal(s.counts, counts);
    assert.equal(s.result?.isValid ?? null, validResult);
    assert.equal(s.locked, false); assert.equal(s.analyzing, false);
    if (validResult === true) {
      assert.equal(Object.keys(s.result.views).length, 3);
      assert.ok(Object.values(s.result.views).every(v => !v.includes(INPUT)));
    } else {
      assert.equal(s.result?.views, undefined);
    }
  });
}
test('render does not substitute source photo or catalogue image', () => {
  assert.ok(source.includes('src={tryOnResult.views[activeView]}'));
  assert.equal(source.includes('userPhoto'), false);
});
