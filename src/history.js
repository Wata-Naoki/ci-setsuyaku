import { runnerOf, RUNNERS, billedMinutes } from './pricing.js';

export function command(repo, runs = 200) {
  const r = /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : 'OWNER/REPO';
  return `gh run list -R ${r} -L ${runs} --json databaseId -q '.[].databaseId' | while read id; do gh api "repos/${r}/actions/runs/$id/jobs?filter=all&per_page=100" -q '.jobs[] | [.run_id, .workflow_name, .name, .conclusion, .started_at, .completed_at, (.labels | join("+"))] | @tsv'; done > ci-jobs.tsv`;
}

export function parseHistory(text) {
  const rows = [];
  let bad = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const c = line.split('\t');
    const start = Date.parse(c[4]);
    const end = Date.parse(c[5]);
    if (c.length < 7 || !/^\d+$/.test(c[0]) || Number.isNaN(start)) { bad += 1; continue; }
    if (Number.isNaN(end)) continue; // まだ動いている
    rows.push({ run: c[0], workflow: c[1] || '（名前なし）', job: c[2], result: c[3], start, seconds: c[3] === 'skipped' ? 0 : Math.max(0, (end - start) / 1000), runner: runnerOf(c[6].split('+')) });
  }
  return { rows, bad };
}

export function summarize(rows) {
  const paid = rows.filter((r) => r.seconds > 0 && r.runner !== 'self');
  const price = (r) => RUNNERS[r.runner].usd;
  const cost = (r) => billedMinutes(r.seconds) * (price(r) ?? 0);
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0);
  const known = paid.filter((r) => price(r) !== null);
  const total = sum(known, cost);
  const times = rows.map((r) => r.start);
  let min = Infinity, max = -Infinity;
  for (const t of times) { if (t < min) min = t; if (t > max) max = t; }
  const span = times.length ? (max - min) / 86400000 : 0;
  const group = (key) => {
    const m = new Map();
    for (const r of known) {
      const k = key(r); const g = m.get(k) ?? { key: k, minutes: 0, usd: 0, count: 0, seconds: 0 };
      g.minutes += billedMinutes(r.seconds); g.usd += cost(r); g.count += 1; g.seconds += r.seconds; m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.usd - a.usd);
  };
  // 同じ回・同じ種類のマシンで1分未満のジョブを、1つにまとめた場合との差
  const buckets = new Map();
  for (const r of known) if (r.seconds < 60) { const k = `${r.run}|${r.workflow}|${r.runner}`; (buckets.get(k) ?? buckets.set(k, []).get(k)).push(r); }
  let merge = 0;
  for (const b of buckets.values()) if (b.length > 1) merge += (b.length - billedMinutes(sum(b, (r) => r.seconds))) * price(b[0]);
  return {
    runs: new Set(rows.map((r) => r.run)).size, jobs: known.length, total, span,
    monthly: span >= 1 ? (total * 30) / span : null,
    minutes: sum(known, (r) => billedMinutes(r.seconds)),
    rounding: sum(known, (r) => (billedMinutes(r.seconds) - r.seconds / 60) * price(r)),
    cancelled: sum(known.filter((r) => r.result === 'cancelled'), cost),
    failed: sum(known.filter((r) => r.result === 'failure' || r.result === 'timed_out'), cost),
    short: known.filter((r) => r.seconds < 60).length, merge,
    unknown: paid.length - known.length, workflows: group((r) => r.workflow), byJob: group((r) => `${r.workflow} / ${r.job}`),
  };
}
