// 資料流程：抓台彩官方 API 的大樂透開獎結果，輸出 app/data/latest.json（格式見 app/README.md）。
// 由 GitHub Actions 定時執行；本機執行：node scripts/fetch-lotto.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { API, monthsBack, parseItem, merge, parseHistoryItem, mergeHistory } from '../app/lotto-core.js';

// 純計算的部分放在 app/lotto-core.js，手機 App 直接向台彩抓資料時也共用同一套
export { displayPeriod, parseItem, nextDrawDate, nextPeriod, estimateNext, merge, monthsBack, parseHistoryItem, mergeHistory, applyRaw } from '../app/lotto-core.js';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('app/data/latest.json', ROOT);
const RAW = new URL('app/data/raw-sample.json', ROOT);
const OVERRIDES = new URL('app/data/overrides.json', ROOT);
const HISTORY = new URL('app/data/history.json', ROOT);
const FIRST_MONTH = '2004-01'; // 大樂透 2004 年 1 月開賣
const RECENT_MONTHS = 2; // 最近幾個月每次都重抓（新開獎、獎金更新）
const MIN_DRAWS = 60;
const MAX_MONTHS = 12;

const readJSON = async (url, fallback) => {
  try { return JSON.parse(await readFile(url, 'utf8')); } catch { return fallback; }
};

// FIRST_MONTH 到 now（台灣時間）所在月份，由舊到新
export function allMonths(now, first = FIRST_MONTH) {
  return monthsBack(now, 12 * 40).filter((m) => m >= first).reverse();
}

// 要抓哪些月份：最近 RECENT_MONTHS 個月必抓；更早的月份已有資料或確定沒資料就跳過
export function monthsToFetch(history, months) {
  const have = new Set(history.draws.map((d) => d.date.slice(0, 7)));
  const empty = new Set(history.emptyMonths ?? []);
  const recent = new Set(months.slice(-RECENT_MONTHS));
  return months.filter((m) => recent.has(m) || (!have.has(m) && !empty.has(m)));
}

// 一期一行，檔案小又方便看 diff
export function formatHistory(h) {
  return `{"updatedAt":${JSON.stringify(h.updatedAt)},"emptyMonths":${JSON.stringify(h.emptyMonths)},"draws":[\n${h.draws.map((d) => JSON.stringify(d)).join(',\n')}\n]}\n`;
}

async function updateHistory(getMonth) {
  const prev = await readJSON(HISTORY, null);
  const history = { draws: prev?.draws ?? [], emptyMonths: prev?.emptyMonths ?? [] };
  const months = allMonths(new Date());
  const todo = monthsToFetch(history, months);
  const recent = new Set(months.slice(-RECENT_MONTHS));
  const fresh = [], failed = [];
  for (const m of todo) {
    let items;
    try { items = await getMonth(m); } catch (e) { failed.push(m); console.warn(e.message); continue; }
    if (!items.length && !recent.has(m)) history.emptyMonths.push(m);
    for (const it of items) {
      try { fresh.push(parseHistoryItem(it)); } catch (e) { console.warn(`略過：${e.message}`); }
    }
    if (!recent.has(m)) await new Promise((r) => setTimeout(r, 300)); // 補抓舊資料時放慢，別給 API 太大壓力
  }
  history.draws = mergeHistory(history.draws, fresh);
  history.emptyMonths = [...new Set(history.emptyMonths)].sort();
  if (failed.length) console.warn(`這些月份抓取失敗，下次再補：${failed.join(', ')}`);
  if (prev && JSON.stringify(prev.draws) === JSON.stringify(history.draws) && JSON.stringify(prev.emptyMonths) === JSON.stringify(history.emptyMonths)) {
    console.log(`歷史資料沒有變動（${history.draws.length} 期）`);
    return;
  }
  history.updatedAt = new Date().toISOString();
  await writeFile(HISTORY, formatHistory(history));
  console.log(`歷史資料已更新：共 ${history.draws.length} 期（抓了 ${todo.length} 個月）`);
}

// 2026-12 起台彩 API 對 GitHub Actions 的請求一律回 403。
// 改用一般瀏覽器會送的標頭連線；若仍被拒，把回應內容印出來，方便判斷是擋程式名稱還是擋海外 IP。
const HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Origin: 'https://www.taiwanlottery.com',
  Referer: 'https://www.taiwanlottery.com/',
};
const DIAG_HEADERS = ['server', 'content-type', 'cf-ray', 'x-cache', 'via', 'x-amz-cf-id', 'x-akamai-request-id', 'retry-after', 'set-cookie'];

// 被拒時的診斷文字：狀態碼、可看出是哪種防火牆的標頭、回應內容開頭
export function describeRejection(status, headers, body) {
  const h = DIAG_HEADERS.map((k) => [k, headers.get(k)]).filter(([, v]) => v).map(([k, v]) => `${k}: ${String(v).slice(0, 120)}`);
  const text = String(body ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  return [`HTTP ${status}`, ...h.map((x) => `  ${x}`), `  內容：${text || '（空白）'}`].join('\n');
}

let diagnosed = false; // 同一次執行只印一次完整診斷

async function fetchMonth(month) {
  const url = `${API}?period&month=${month}&pageNum=1&pageSize=50`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        if (!diagnosed) {
          diagnosed = true;
          console.warn(`台彩 API 拒絕連線（${month}，第 ${attempt} 次）：\n${describeRejection(res.status, res.headers, body)}`);
        }
        throw new Error(`HTTP ${res.status}`);
      }
      const body = await res.json();
      if (body.rtCode !== undefined && body.rtCode !== 0) throw new Error(`rtCode ${body.rtCode}`);
      return body.content?.lotto649Res ?? [];
    } catch (e) {
      if (attempt >= 3) throw new Error(`抓取 ${month} 失敗：${e.message}`);
      await new Promise((r) => setTimeout(r, attempt * 3000));
    }
  }
}

async function main() {
  // 同一個月份只抓一次，最新資料與歷史資料共用
  const cache = new Map();
  const getMonth = async (m) => {
    if (!cache.has(m)) cache.set(m, await fetchMonth(m));
    return cache.get(m);
  };
  const items = [];
  for (const month of monthsBack(new Date(), MAX_MONTHS)) {
    items.push(...(await getMonth(month)));
    if (items.length >= MIN_DRAWS) break;
  }
  if (items.length === 0) throw new Error('API 沒有回傳任何開獎資料');
  await writeFile(RAW, JSON.stringify(items.slice(0, 2), null, 1) + '\n');

  const seen = new Set();
  const draws = items.map(parseItem)
    .filter((d) => !seen.has(d.period) && seen.add(d.period))
    .sort((a, b) => Number(b.period) - Number(a.period));

  const prev = await readJSON(OUT, null);
  const overrides = await readJSON(OVERRIDES, {});
  const { next, draws: merged } = merge(draws, prev, overrides);

  await updateHistory(getMonth);

  // 開獎資料沒變就不更新時間，避免每次排程都產生 commit
  if (prev && !prev.sample && JSON.stringify(prev.draws) === JSON.stringify(merged) && JSON.stringify(prev.next) === JSON.stringify(next)) {
    console.log(`沒有新資料（最新第 ${merged[0].period} 期）`);
    return;
  }
  const out = { sample: false, updatedAt: new Date().toISOString(), next, draws: merged };
  await writeFile(OUT, JSON.stringify(out, null, 1) + '\n');
  console.log(`已更新：${merged.length} 期，最新第 ${merged[0].period} 期（${merged[0].date}），下期 ${next.period}（${next.date}）`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
