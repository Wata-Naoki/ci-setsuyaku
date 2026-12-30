import { analyze, applySafeFixes } from './analyze.js';
import { RUNNERS, PLANS, usd } from './pricing.js';
import { command, parseHistory, summarize } from './history.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
const LEVEL = { high: '先に見る', mid: '次に見る', low: '余裕があれば' };
const SAMPLE = `name: CI
on: [push, pull_request]

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
      - run: pnpm install
      - run: pnpm lint
  typecheck:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: pnpm typecheck
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - run: pnpm test
  ios:
    runs-on: macos-15
    steps:
      - uses: actions/checkout@v5
      - run: make ios
`;
let files = [];

async function copy(text, btn) {
  const label = btn.textContent;
  try { await navigator.clipboard.writeText(text); btn.textContent = 'コピーしました'; } catch { btn.textContent = 'コピーできませんでした'; }
  setTimeout(() => (btn.textContent = label), 1600);
}
const copyBtn = (label, get) => { const b = el('button', { type: 'button', className: 'plain', textContent: label }); b.onclick = () => copy(typeof get === 'function' ? get() : get, b); return b; };

function current() {
  const typed = $('yaml').value;
  return [...(typed.trim() ? [{ name: 'workflow.yml', text: typed }] : []), ...files];
}

function finding(f, many) {
  const where = [many ? f.file : null, f.jobs?.length ? f.jobs.join('、') : null].filter(Boolean).join(' / ');
  return el('li', { className: `finding ${f.level}` },
    el('p', { className: 'level', textContent: LEVEL[f.level] }),
    el('h3', { textContent: f.title }),
    where ? el('p', { className: 'where', textContent: where }) : null,
    el('p', { textContent: f.why }),
    el('div', { className: 'code' }, el('pre', { tabIndex: 0, textContent: f.fix }), copyBtn('コピー', f.fix)),
    el('p', { className: 'caution' }, el('b', { textContent: '注意　' }), f.caution),
    el('a', { href: f.doc, target: '_blank', rel: 'noopener', textContent: 'GitHubの説明を開く' }));
}

function diagnose() {
  const box = $('result');
  box.replaceChildren();
  const input = current();
  if (!input.length) { box.append(el('p', { className: 'empty', textContent: 'ここに診断の結果が出ます。' })); return estimate([]); }
  const res = input.map((f) => ({ ...analyze(f.name, f.text), text: f.text }));
  for (const r of res.filter((x) => x.error)) box.append(el('p', { className: 'error', role: 'alert', textContent: `${r.name}: ${r.error}` }));
  const ok = res.filter((r) => !r.error);
  if (ok.length) {
    const all = ok.flatMap((r) => r.findings);
    const rank = { high: 0, mid: 1, low: 2 };
    all.sort((a, b) => rank[a.level] - rank[b.level]);
    const high = all.filter((f) => f.level === 'high').length;
    box.append(el('h2', { textContent: all.length ? `${all.length}件見つかりました` : '見つかりませんでした' }),
      el('p', { textContent: all.length ? (high ? `先に見るのは${high}件です。` : '急ぐものはありません。') : 'この診断で見ている無駄はありません。実際の使われ方は、下の「実行の記録」で確かめられます。' }));
    for (const r of ok) {
      const next = applySafeFixes(r.name, r.text);
      if (!next) continue;
      const has = (id) => r.findings.some((f) => f.id === id);
      const what = [has('concurrency') ? '古い回を止める設定' : null, has('timeout') ? '20分の上限' : null].filter(Boolean).join('と、');
      box.append(el('div', { className: 'fixed' }, el('p', {}, el('b', { textContent: ok.length > 1 ? `${r.name}　` : '' }), `${what}を書き足したファイルを用意しました。元の行とコメントはそのままです。20分より長いジョブがあれば、数字を直してください。`), copyBtn('書き足した全文をコピー', next)));
    }
    box.append(el('ol', { className: 'findings' }, ...all.map((f) => finding(f, ok.length > 1))));
  }
  estimate(ok);
}

function estimate(ok) {
  const jobs = ok.flatMap((r) => r.jobs.filter((j) => !j.reusable).map((j) => ({ ...j, file: r.name })));
  $('estimate').hidden = !jobs.length;
  const body = $('jobs');
  body.replaceChildren();
  jobs.slice(0, 60).forEach((j, i) => {
    const name = `${ok.length > 1 ? `${j.file} / ` : ''}${j.id}`;
    const min = el('input', { type: 'number', min: 0, max: 360, step: 1, value: 3, inputMode: 'numeric', id: `m${i}` });
    min.setAttribute('aria-label', `${name} の時間（分）`);
    const sel = el('select', { id: `r${i}` }, ...Object.entries(RUNNERS).filter(([k]) => k !== 'unknown').map(([k, r]) => el('option', { value: k, textContent: r.name })));
    sel.setAttribute('aria-label', `${name} のマシン`);
    sel.value = j.runners[0] === 'unknown' ? 'linux' : j.runners[0];
    const n = el('input', { type: 'number', min: 1, max: 256, step: 1, value: j.copies || 1, inputMode: 'numeric', id: `c${i}` });
    n.setAttribute('aria-label', `${name} の本数`);
    const out = el('td', { className: 'num' });
    const row = el('tr', {}, el('th', { scope: 'row', textContent: name }), el('td', {}, sel), el('td', {}, n), el('td', {}, min), out);
    row.calc = () => { const v = Math.ceil(Math.max(0, Number(min.value) || 0)) * Math.max(0, Number(n.value) || 0) * RUNNERS[sel.value].usd * Math.max(0, Number($('runs').value) || 0); out.textContent = usd(v); return v; };
    row.oninput = total;
    body.append(row);
  });
  total();
}
function total() {
  const sum = [...$('jobs').children].reduce((t, r) => t + r.calc(), 0);
  const plan = PLANS[$('plan').value];
  $('sum').textContent = usd(sum);
  $('over').textContent = sum <= plan.usd ? `${plan.name}に付いてくる${usd(plan.usd)}分に収まります。` : `${plan.name}に付いてくる${usd(plan.usd)}を引いて、請求は約${usd(sum - plan.usd)}です。`;
}

function history() {
  const box = $('bill');
  box.replaceChildren();
  const text = $('tsv').value;
  if (!text.trim()) return;
  const { rows, bad } = parseHistory(text);
  if (!rows.length) { box.append(el('p', { className: 'error', role: 'alert', textContent: '読める行がありません。上のコマンドで作った ci-jobs.tsv の中身を、そのまま貼ってください。' })); return; }
  const s = summarize(rows);
  const line = (a, b, note) => el('div', { className: 'line' }, el('dt', {}, a, note ? el('small', { textContent: note }) : null), el('dd', { textContent: b }));
  const pct = (n) => (s.total ? `（${Math.round((n / s.total) * 100)}%）` : '');
  box.append(el('h3', { textContent: 'この期間の明細' }),
    el('dl', { className: 'receipt' },
      line('実行', `${s.runs.toLocaleString('ja-JP')}回`), line('料金がかかったジョブ', `${s.jobs.toLocaleString('ja-JP')}個`), line('切り上げた後の時間', `${s.minutes.toLocaleString('ja-JP')}分`),
      line('合計', usd(s.total), '無料枠を引く前。非公開リポジトリの場合'), s.monthly !== null ? line('1か月にすると', `約${usd(s.monthly)}`, `${s.span.toFixed(1)}日分の記録から計算`) : null,
      line('切り上げで増えた分', usd(s.rounding) + pct(s.rounding), `1分未満のジョブが${s.short}個`), line('途中で止めた回', usd(s.cancelled) + pct(s.cancelled)), line('失敗した回', usd(s.failed) + pct(s.failed)),
      line('短いジョブをまとめると減る分', usd(s.merge) + pct(s.merge), '1分未満のジョブを、同じ回の中で1つにした場合')));
  if (s.monthly === null) box.append(el('p', { textContent: '記録が1日分より短いので、1か月分は計算していません。' }));
  if (s.unknown) box.append(el('p', { textContent: `単価が分からないマシンのジョブが${s.unknown}個あり、合計に入れていません。` }));
  if (bad) box.append(el('p', { textContent: `読めなかった行が${bad}行あります。` }));
  if (s.byJob.length) box.append(el('h3', { textContent: '料金が大きいジョブ' }), el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...['ジョブ', '回数', '分', '料金'].map((t) => el('th', { scope: 'col', textContent: t })))),
    el('tbody', {}, ...s.byJob.slice(0, 10).map((g) => el('tr', {}, el('th', { scope: 'row', textContent: g.key }), ...[g.count, g.minutes, usd(g.usd)].map((v) => el('td', { className: 'num', textContent: typeof v === 'number' ? v.toLocaleString('ja-JP') : v }))))))));
}

async function read(list) {
  const picked = [...list].filter((f) => /\.ya?ml$/i.test(f.name) && f.size < 1e6);
  files = await Promise.all(picked.map(async (f) => ({ name: f.name, text: await f.text() })));
  $('files').textContent = files.length ? `読み込んだファイル: ${files.map((f) => f.name).join('、')}` : '.yml のファイルを選んでください。';
  diagnose();
}
let timer;
$('yaml').oninput = () => { clearTimeout(timer); timer = setTimeout(diagnose, 250); };
$('pick').onchange = (e) => read(e.target.files);
$('sample').onclick = () => { files = []; $('files').textContent = ''; $('pick').value = ''; $('yaml').value = SAMPLE; diagnose(); $('result').scrollIntoView({ block: 'start' }); };
$('clear').onclick = () => { files = []; $('files').textContent = ''; $('pick').value = ''; $('yaml').value = ''; diagnose(); };
$('runs').oninput = total;
$('plan').onchange = total;
$('repo').oninput = () => ($('cmd').textContent = command($('repo').value.trim()));
$('copycmd').onclick = (e) => copy($('cmd').textContent, e.currentTarget);
$('tsv').oninput = () => { clearTimeout(timer); timer = setTimeout(history, 250); };
$('tsvfile').onchange = async (e) => { const f = e.target.files[0]; if (f) { $('tsv').value = await f.text(); history(); } };
$('cmd').textContent = command('');
diagnose();
