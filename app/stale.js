// 資料過期檢查：「下一期」開獎日隔天的台灣時間 12:00 之後還沒有該期資料，就算過期。
// （開獎當晚 22:00、24:00 與隔天 09:00 各抓一次，中午前都還沒抓到才提醒；
//  用「該開的期數沒抓到」判斷，不會在週五到週二這種正常的 4 天空檔誤報。）
const DAY = 864e5;

export function staleInfo(data, now = new Date()) {
  if (!data || data.sample || !data.next?.date || !data.draws?.length) return null;
  const due = Date.parse(`${data.next.date}T12:00:00+08:00`) + DAY;
  if (!(now.getTime() > due)) return null;
  const last = data.draws[0];
  return { lastPeriod: last.period, lastDate: last.date, missedFrom: data.next.date };
}

const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;

export function staleMessage(info) {
  return `資料已過期：自動更新暫時抓不到台彩資料，最新只到第 ${info.lastPeriod} 期（${md(info.lastDate)}），${md(info.missedFrom)} 之後的開獎還沒抓到。查近期開獎或兌獎請以台彩官網為準。`;
}
