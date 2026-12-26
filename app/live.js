// 手機直接向台彩抓開獎資料。
// 2026-12 起台彩 API（HiNetCDN）擋 GitHub Actions 的海外 IP，但手機在台灣網路抓得到，
// 所以 App 開啟時自己抓本月與上月資料，存在手機（localStorage），和網站上的 latest.json / history.json 合併顯示。
// 瀏覽器若因跨站限制（CORS）抓不到，改用「貼上更新」：打開台彩網址、全選複製、貼回 App。
import { monthUrl, monthsBack, extractItems, applyRaw, parseHistoryItem, displayPeriod } from './lotto-core.js';

const KEY = 'lotto.live';
const MIN_INTERVAL = 20 * 60e3; // 同一支手機 20 分鐘內不重抓
const MAX_ITEMS = 40; // 手機上最多保留幾期（約 4~5 個月）

export function loadLive(storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(KEY) || 'null') ?? { items: [] }; } catch { return { items: [] }; }
}

function saveLive(live, storage = globalThis.localStorage) {
  try { storage.setItem(KEY, JSON.stringify(live)); } catch { /* 空間不足就算了，下次再抓 */ }
}

// 以期別合併，新的覆蓋舊的，由新到舊；回傳 { items, added: 新增的期數 }
export function mergeItems(oldItems, newItems) {
  const map = new Map(oldItems.map((it) => [it.period, it]));
  const before = new Set(map.keys());
  for (const it of newItems) map.set(it.period, it);
  const items = [...map.values()].sort((a, b) => b.period - a.period).slice(0, MAX_ITEMS);
  return { items, added: items.filter((it) => !before.has(it.period)).length };
}

// 把手機上存的資料併進網站資料；回傳 { data, history: 給開獎分頁用的各期詳細資料 }
export function withLive(data, live) {
  if (!live?.items?.length) return { data, history: [] };
  const merged = applyRaw(data, live.items);
  const newer = merged.draws[0].period !== data.draws[0]?.period;
  return {
    data: { ...merged, updatedAt: newer && live.fetchedAt ? live.fetchedAt : data.updatedAt },
    history: live.items.map(parseHistoryItem),
  };
}

// 需要補的月份：本月與上月（台灣時間）
export const liveMonths = (now = new Date()) => monthsBack(now, 2);

// 自動抓：成功回傳新增期數；抓不到丟錯（記下錯誤，讓畫面顯示「貼上更新」）
export async function fetchLive({ force = false, now = new Date() } = {}) {
  const live = loadLive();
  if (!force && live.fetchedAt && now - new Date(live.fetchedAt) < MIN_INTERVAL) return 0;
  try {
    const got = [];
    for (const m of liveMonths(now)) {
      const res = await fetch(monthUrl(m), { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      got.push(...extractItems(await res.json()));
    }
    const { items, added } = mergeItems(live.items, got);
    saveLive({ items, fetchedAt: now.toISOString(), error: null, how: 'auto' });
    return added;
  } catch (e) {
    saveLive({ ...live, error: { at: now.toISOString(), msg: e.message || String(e) } });
    throw e;
  }
}

// 貼上更新：使用者從台彩網址複製的整段文字
export function importPasted(text, now = new Date()) {
  const got = extractItems(text);
  const live = loadLive();
  const { items, added } = mergeItems(live.items, got);
  saveLive({ items, fetchedAt: now.toISOString(), error: null, how: 'paste' });
  const latest = displayPeriod(Math.max(...got.map((it) => Number(it.period))));
  return { count: got.length, added, latest };
}
