// cronの1か月（30日）あたりの回数の目安。読めない書き方は null
function count(field, min, max) {
  const hit = new Set();
  for (const part of field.split(',')) {
    const m = part.match(/^(\*|\d+)(?:-(\d+))?(?:\/(\d+))?$/);
    if (!m) return null;
    const step = m[3] ? Number(m[3]) : 1;
    if (step < 1) return null;
    const from = m[1] === '*' ? min : Number(m[1]);
    const to = m[1] === '*' ? max : m[2] !== undefined ? Number(m[2]) : m[3] ? max : from;
    if (from < min || to > max || from > to) return null;
    for (let i = from; i <= to; i += step) hit.add(i);
  }
  return hit;
}
export function runsPerMonth(cron) {
  const f = String(cron).trim().split(/\s+/);
  if (f.length !== 5) return null;
  const names = (s, list) => s.toUpperCase().replace(/[A-Z]{3}/g, (n) => (list.includes(n) ? String(list.indexOf(n)) : n));
  const mi = count(f[0], 0, 59);
  const h = count(f[1], 0, 23);
  const dom = count(f[2], 1, 31);
  const mon = count(names(f[3], ['', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']), 1, 12);
  const dow = count(names(f[4], ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']), 0, 6);
  if (![mi, h, dom, mon, dow].every(Boolean)) return null;
  const pDom = dom.size / 31;
  const pDow = dow.size / 7;
  // 日と曜日の両方を指定すると「どちらか」に当てはまる日に動く
  const both = f[2] !== '*' && f[4] !== '*';
  const p = both ? 1 - (1 - pDom) * (1 - pDow) : pDom * pDow;
  return mi.size * h.size * 30 * p * (mon.size / 12);
}
