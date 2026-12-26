import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractItems, applyRaw } from './lotto-core.js';
import { mergeItems, withLive, importPasted, loadLive, liveMonths } from './live.js';

// 2026-12-26 使用者在台灣用手機打開 API 網址看到的回應（115110～115117 期）
const rawText = readFileSync(new URL('../scripts/fixtures/raw-2026-12.json', import.meta.url), 'utf8');
const items = extractItems(rawText);
const base = {
  sample: false, updatedAt: '2026-12-01T17:02:10.191Z',
  next: { period: '115111', date: '2026-12-04', jackpot: 84238192, estSales: 93451650, jackpotEstimated: true },
  draws: [{ period: '115110', date: '2026-12-01', numbers: [8, 27, 32, 35, 40, 42], special: 26, jackpotPool: 62245306, jackpotWinners: 0 },
    { period: '115109', date: '2026-11-28', numbers: [1, 2, 3, 4, 5, 6], special: 7, jackpotPool: 39749440, jackpotWinners: 0 }],
};

test('extractItems 接受整包回應或陣列，格式不對就丟錯', () => {
  assert.equal(items.length, 8);
  assert.equal(extractItems(JSON.parse(rawText).content.lotto649Res).length, 8);
  assert.throws(() => extractItems('<html>FORBIDDEN</html>'));
  assert.throws(() => extractItems('{"rtCode":1}'), /rtCode 1/);
  assert.throws(() => extractItems('{"foo":1}'), /不是台彩/);
});

test('applyRaw 補上新期別並重算下一期', () => {
  const out = applyRaw(base, items);
  assert.equal(out.draws[0].period, '115117');
  assert.deepEqual(out.draws[0].numbers, [7, 9, 13, 20, 32, 43]);
  assert.equal(out.draws[0].special, 37);
  assert.equal(out.draws.find((d) => d.period === '115116').jackpotPool, 100000000);
  assert.equal(out.draws.find((d) => d.period === '115109').special, 7); // 舊資料保留
  assert.equal(out.next.period, '115118');
  assert.equal(out.next.date, '2026-12-29');
  assert.ok(out.next.jackpot > 19870285); // 115117 頭獎槓龜，累積 + 新提撥
});

test('mergeItems 以期別去重並算出新增幾期', () => {
  const r1 = mergeItems([], items.slice(4));
  assert.equal(r1.added, 4);
  const r2 = mergeItems(r1.items, items);
  assert.equal(r2.added, 4);
  assert.equal(r2.items.length, 8);
  assert.equal(r2.items[0].period, 115000117);
});

test('withLive：沒有手機資料就原樣；有就合併並提供開獎分頁的詳細資料', () => {
  assert.equal(withLive(base, { items: [] }).data, base);
  const r = withLive(base, { items, fetchedAt: '2026-12-26T12:00:00.000Z' });
  assert.equal(r.data.draws[0].period, '115117');
  assert.equal(r.data.updatedAt, '2026-12-26T12:00:00.000Z');
  assert.equal(r.history.length, 8);
  assert.equal(r.history[0].redeemBy, '2027-03-29');
});

test('importPasted 存到手機，壞掉的內容不會覆蓋', () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.throws(() => importPasted('FORBIDDEN'));
  assert.deepEqual(loadLive().items, []);
  const r = importPasted(`  ${rawText}\n`);
  assert.deepEqual(r, { count: 8, added: 8, latest: '115117' });
  assert.equal(loadLive().how, 'paste');
  assert.equal(importPasted(rawText).added, 0);
});

test('liveMonths 以台灣時間取本月與上月', () => {
  assert.deepEqual(liveMonths(new Date('2026-12-31T16:30:00Z')), ['2027-01', '2026-12']);
  assert.deepEqual(liveMonths(new Date('2026-12-26T12:00:00Z')), ['2026-12', '2026-11']);
});
