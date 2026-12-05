'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../position-math.js');

test('常量', () => {
  assert.equal(M.MAX_SEGMENTS, 6);
  assert.deepEqual(M.SPANS, [30, 91, 183, 365, 1096, 1826, 0]);
});

test('presetRange', () => {
  assert.deepEqual(M.presetRange('2026-12-04', 30), { from: '2026-11-04', to: '2026-12-04' });
  assert.equal(M.presetRange('2024-03-01', 1).from, '2024-02-29');
  assert.deepEqual(M.presetRange('2026-12-04', 0), { from: null, to: null });
});

test('clipPoints 闭区间与不限', () => {
  const pts = ['2024-01-01', '2024-06-01', '2025-01-01'].map((d) => [1, 2, d]);
  const dates = (a) => a.map((p) => p[2]);
  assert.deepEqual(dates(M.clipPoints(pts, '2024-06-01', '2025-01-01')), ['2024-06-01', '2025-01-01']);
  assert.deepEqual(dates(M.clipPoints(pts, null, '2024-06-01')), ['2024-01-01', '2024-06-01']);
  assert.equal(M.clipPoints(pts, '', '').length, 3);
  assert.deepEqual(M.clipPoints(pts, '2030-01-01', null), []);
});

test('segmentStatus', () => {
  assert.equal(M.segmentStatus({ from: '2024-01-01', to: '2024-02-01' }), 'ok');
  assert.equal(M.segmentStatus({ from: '2024-02-01', to: '2024-01-01' }), 'reversed');
  assert.equal(M.segmentStatus({ from: '', to: '2024-01-01' }), 'incomplete');
  assert.equal(M.segmentStatus({ from: '2024-01-01', to: '2024-01-01' }), 'ok');
});

test('normalizeView', () => {
  const def = { span: 1096, custom: { from: '', to: '' }, segments: [] };
  assert.deepEqual(M.normalizeView(null), def);
  assert.deepEqual(M.normalizeView('x'), def);
  assert.deepEqual(M.normalizeView({ span: 7 }), def);
  assert.deepEqual(
    M.normalizeView({ span: 'custom', custom: { from: '2023-01-01', to: 'bad' } }).custom,
    { from: '2023-01-01', to: '' }
  );
  assert.equal(M.normalizeView({ span: 'custom' }).span, 'custom');
  const eight = [];
  for (let i = 1; i <= 8; i++) eight.push({ from: '2024-0' + i + '-01', to: '2024-0' + i + '-15' });
  assert.equal(M.normalizeView({ segments: eight }).segments.length, 6);
  assert.deepEqual(
    M.normalizeView({ segments: [null, 3, { from: '2024-01-01', to: '2024-02-01' }] }).segments,
    [{ from: '2024-01-01', to: '2024-02-01' }]
  );
  assert.equal(M.normalizeView({ span: 0 }).span, 0);
});
