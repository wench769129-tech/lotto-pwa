// 開獎資料的純計算：把台彩 API 的回應轉成 App 用的格式。
// GitHub 上的抓資料程式（scripts/fetch-lotto.mjs）和手機 App（app/live.js）共用這一份。
export const API = 'https://api.taiwanlottery.com/TLCAPIWeB/Lottery/Lotto649Result';
export const TIER_KEYS = ['jackpotAssign', 'secondAssign', 'thirdAssign', 'fourthAssign', 'fifthAssign', 'sixthAssign', 'seventhAssign', 'normalAssign'];
const DRAW_DAYS = [2, 5]; // 每週二、五開獎
const SALES_AVG_DRAWS = 4; // 下期銷售額以最近幾期平均估計
const KEEP_DRAWS = 60; // latest.json 至少保留幾期

// 某個月份的 API 網址（YYYY-MM）
export const monthUrl = (month) => `${API}?period&month=${month}&pageNum=1&pageSize=50`;

// 回傳往前 n 個月的 YYYY-MM（台灣時間）
export function monthsBack(now, n) {
  const tw = new Date(now.getTime() + 8 * 3600e3);
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(tw.getUTCFullYear(), tw.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// API 期別為 115000102（民國年 + 6 位序號），轉成台彩公告用的 115102
export function displayPeriod(apiPeriod) {
  const p = Number(apiPeriod);
  return `${Math.floor(p / 1e6)}${String(p % 1e6).padStart(3, '0')}`;
}

// 把 API 的一筆資料轉成前端格式；drawNumberSize 前 6 個是獎號（已排序），第 7 個是特別號
// jackpotAssign.prize 是本期銷售提撥的頭獎，lastPrize 是上期累積，兩者相加為本期頭獎總額
export function parseItem(item) {
  const all = item.drawNumberSize;
  if (!Array.isArray(all) || all.length < 7) throw new Error(`第 ${item.period} 期號碼格式不符`);
  const numbers = all.slice(0, 6).map(Number).sort((a, b) => a - b);
  const special = Number(all[6]);
  if ([...numbers, special].some((n) => !(n >= 1 && n <= 49))) throw new Error(`第 ${item.period} 期號碼超出 1~49`);
  const jp = item.jackpotAssign ?? {};
  const prize = num(jp.prize), carry = num(jp.lastPrize);
  return {
    period: displayPeriod(item.period),
    date: String(item.lotteryDate).slice(0, 10),
    numbers,
    special,
    jackpotPool: prize == null ? null : prize + (carry ?? 0),
    jackpotWinners: num(jp.winnerCount),
    sales: num(item.sellAmount),
    jackpotShare: prize != null && item.sellAmount > 0 ? prize / item.sellAmount : null,
  };
}

// 最近一期之後的下一個開獎日（二或五）
export function nextDrawDate(lastDate) {
  const d = new Date(`${lastDate}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1); while (!DRAW_DAYS.includes(d.getUTCDay()));
  return d.toISOString().slice(0, 10);
}

// 下一期期別：同一年序號加一，跨年從 001 開始
export function nextPeriod(period, nextDate) {
  const year = Math.floor(Number(period) / 1000), seq = Number(period) % 1000;
  const nextYear = Number(nextDate.slice(0, 4)) - 1911;
  return nextYear === year ? String(year * 1000 + seq + 1) : `${nextYear}001`;
}

// 下期頭獎估計：上期無人中頭獎則累積本期總額，再加上依平均銷售額與提撥比例估算的新提撥
export function estimateNext(draws) {
  const recent = draws.slice(0, SALES_AVG_DRAWS).filter((d) => d.sales);
  const last = draws[0];
  if (!recent.length || last.jackpotPool == null || last.jackpotWinners == null) return {};
  const estSales = Math.round(recent.reduce((a, d) => a + d.sales, 0) / recent.length);
  const share = last.jackpotShare ?? 0.22;
  const carry = last.jackpotWinners > 0 ? 0 : last.jackpotPool;
  return { jackpot: Math.round(carry + estSales * share), estSales };
}

// 合併：API 沒給的頭獎金額，依序用 overrides.json、上一版 latest.json 補上
export function merge(rawDraws, prev, overrides) {
  const est = estimateNext(rawDraws);
  const draws = rawDraws.map(({ sales, jackpotShare, ...d }) => d);
  const prevByPeriod = new Map((prev?.sample ? [] : prev?.draws ?? []).map((d) => [d.period, d]));
  const ov = overrides?.draws ?? {};
  const merged = draws.map((d) => {
    const old = prevByPeriod.get(d.period) ?? {};
    const o = ov[d.period] ?? {};
    return {
      ...d,
      jackpotPool: o.jackpotPool ?? d.jackpotPool ?? old.jackpotPool ?? null,
      jackpotWinners: o.jackpotWinners ?? d.jackpotWinners ?? old.jackpotWinners ?? null,
    };
  });

  const last = merged[0];
  const date = nextDrawDate(last.date);
  const period = nextPeriod(last.period, date);
  const nov = overrides?.next?.period === period ? overrides.next : {};
  const prevNext = prev?.next ?? {};
  const next = {
    period,
    date,
    jackpot: nov.jackpot ?? est.jackpot ?? prevNext.jackpot ?? 100000000,
    estSales: nov.estSales ?? est.estSales ?? prevNext.estSales ?? 150000000,
    // 下期頭獎是估計值（累積 + 預估提撥），手動填入官方公告數字時才為 false
    jackpotEstimated: nov.jackpot == null,
  };
  return { next, draws: merged };
}

// ---------- 全部歷史（app/data/history.json，給「開獎」分頁查詢與兌獎） ----------
// 每期另存兌獎截止日與頭獎～普獎的單注獎金、中獎注數（順序同 TIER_KEYS）
export function parseHistoryItem(item) {
  const d = parseItem(item);
  return {
    period: d.period,
    date: d.date,
    numbers: d.numbers,
    special: d.special,
    redeemBy: item.redeemableDate ? String(item.redeemableDate).slice(0, 10) : null,
    prize: TIER_KEYS.map((k) => num(item[k]?.perPrize)),
    winners: TIER_KEYS.map((k) => num(item[k]?.winnerCount)),
  };
}

// 以期別合併（新資料覆蓋舊資料），由新到舊排序
export function mergeHistory(oldDraws, newDraws) {
  const byPeriod = new Map(oldDraws.map((d) => [d.period, d]));
  for (const d of newDraws) byPeriod.set(d.period, d);
  return [...byPeriod.values()].sort((a, b) => Number(b.period) - Number(a.period));
}

// 從 API 回應（整包、或只有 lotto649Res 陣列）取出各期資料；格式不對就丟錯
export function extractItems(body) {
  const obj = typeof body === 'string' ? JSON.parse(body.trim()) : body;
  if (obj && obj.rtCode !== undefined && obj.rtCode !== 0) throw new Error(`台彩回應錯誤（rtCode ${obj.rtCode}）`);
  const items = Array.isArray(obj) ? obj : obj?.content?.lotto649Res;
  if (!Array.isArray(items)) throw new Error('不是台彩大樂透開獎資料');
  items.forEach((it) => parseItem(it)); // 先檢查每期號碼格式
  return items;
}

// 把新抓到的 API 資料併進 latest.json 格式的資料（新資料覆蓋同期別），並重算下一期
export function applyRaw(latest, items, overrides = {}) {
  const byPeriod = new Map((latest.sample ? [] : latest.draws).map((d) => [d.period, d]));
  for (const it of items) { const d = parseItem(it); byPeriod.set(d.period, d); }
  const combined = [...byPeriod.values()].sort((a, b) => Number(b.period) - Number(a.period));
  const { next, draws } = merge(combined, latest, overrides);
  const keep = Math.max(KEEP_DRAWS, latest.sample ? 0 : latest.draws.length);
  return { ...latest, sample: false, next, draws: draws.slice(0, keep) };
}
