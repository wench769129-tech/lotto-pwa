import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staleInfo, staleMessage } from './stale.js';

const data = { sample: false, next: { period: '115111', date: '2026-12-04' }, draws: [{ period: '115110', date: '2026-12-01' }] };
const tw = (s) => new Date(`${s}+08:00`);

test('下期開獎前、開獎當晚、隔天中午前都不算過期', () => {
  assert.equal(staleInfo(data, tw('2026-12-03T10:00:00')), null);
  assert.equal(staleInfo(data, tw('2026-12-04T23:00:00')), null);
  assert.equal(staleInfo(data, tw('2026-12-05T11:59:00')), null);
});

test('下期開獎隔天中午後還沒資料就算過期', () => {
  const info = staleInfo(data, tw('2026-12-05T12:01:00'));
  assert.deepEqual(info, { lastPeriod: '115110', lastDate: '2026-12-01', missedFrom: '2026-12-04' });
  assert.match(staleMessage(info), /第 115110 期（12\/1），12\/4 之後/);
  assert.ok(staleInfo(data, tw('2026-12-26T12:00:00')));
});

test('示意資料或缺欄位不提醒', () => {
  assert.equal(staleInfo({ ...data, sample: true }, tw('2026-12-26T12:00:00')), null);
  assert.equal(staleInfo({ draws: [] }, tw('2026-12-26T12:00:00')), null);
  assert.equal(staleInfo(null), null);
});
