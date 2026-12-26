// 手動匯入台彩 API 回應（例如在台灣用手機打開 API 網址存下來的內容），更新 latest.json 與 history.json。
// GitHub Actions 被台彩擋（HiNetCDN 回 403）時用來補資料：node scripts/import-raw.mjs <檔案.json> [...]
import { readFile, writeFile } from 'node:fs/promises';
import { extractItems, applyRaw, parseHistoryItem, mergeHistory } from '../app/lotto-core.js';
import { formatHistory } from './fetch-lotto.mjs';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('app/data/latest.json', ROOT);
const HISTORY = new URL('app/data/history.json', ROOT);
const OVERRIDES = new URL('app/data/overrides.json', ROOT);
const readJSON = async (url, fallback) => { try { return JSON.parse(await readFile(url, 'utf8')); } catch { return fallback; } };

const files = process.argv.slice(2);
if (!files.length) { console.error('用法：node scripts/import-raw.mjs <檔案.json> [...]'); process.exit(1); }
const items = [];
for (const f of files) items.push(...extractItems(await readFile(f, 'utf8')));

const latest = applyRaw(await readJSON(OUT, null), items, await readJSON(OVERRIDES, {}));
latest.updatedAt = new Date().toISOString();
await writeFile(OUT, JSON.stringify(latest, null, 1) + '\n');

const h = await readJSON(HISTORY, { draws: [], emptyMonths: [] });
h.draws = mergeHistory(h.draws, items.map(parseHistoryItem));
h.updatedAt = latest.updatedAt;
await writeFile(HISTORY, formatHistory(h));
console.log(`已匯入 ${items.length} 期：最新第 ${latest.draws[0].period} 期（${latest.draws[0].date}），下期 ${latest.next.period}（${latest.next.date}），歷史共 ${h.draws.length} 期`);
