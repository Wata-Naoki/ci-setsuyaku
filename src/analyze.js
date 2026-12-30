import { parseDocument, isMap } from 'yaml';
import { runnerOf, RUNNERS } from './pricing.js';
import { runsPerMonth } from './cron.js';

const DOC = {
  syntax: 'https://docs.github.com/ja/actions/reference/workflows-and-actions/workflow-syntax',
  pricing: 'https://docs.github.com/ja/billing/reference/actions-runner-pricing',
  cond: 'https://docs.github.com/ja/actions/how-tos/write-workflows/choose-when-workflows-run/control-jobs-with-conditions',
  cache: 'https://docs.github.com/ja/actions/reference/workflows-and-actions/dependency-caching',
};
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasExpr = (v) => /\$\{\{/.test(String(v));

export function triggersOf(on) {
  if (typeof on === 'string') return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((k) => [String(k), null]));
  return isObj(on) ? on : {};
}

// マトリックスが何本のジョブになるか。式が入っていて数えられないときは null
export function matrixSize(strategy) {
  const m = strategy?.matrix;
  if (m == null) return 1;
  if (!isObj(m)) return null;
  const axes = Object.entries(m).filter(([k]) => k !== 'include' && k !== 'exclude');
  if (axes.some(([, v]) => !Array.isArray(v))) return null;
  if ((m.include && !Array.isArray(m.include)) || (m.exclude && !Array.isArray(m.exclude))) return null;
  let combos = axes.length ? [{}] : [];
  for (const [k, v] of axes) combos = combos.flatMap((c) => v.map((x) => ({ ...c, [k]: x })));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const ex of arr(m.exclude)) combos = combos.filter((c) => !Object.entries(ex).every(([k, v]) => same(c[k], v)));
  const keys = axes.map(([k]) => k);
  let extra = 0;
  for (const inc of arr(m.include)) {
    const shared = Object.entries(inc).filter(([k]) => keys.includes(k));
    const fits = combos.some((c) => shared.every(([k, v]) => same(c[k], v)));
    if (!fits || !combos.length) extra += 1;
  }
  return combos.length + extra;
}

function runnersOfJob(job) {
  const ro = job['runs-on'];
  const label = isObj(ro) ? ro.labels ?? 'unknown' : ro;
  if (typeof label === 'string' && hasExpr(label)) {
    const key = label.match(/^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/)?.[1];
    const m = job.strategy?.matrix;
    if (key && isObj(m)) {
      const v = [...(Array.isArray(m[key]) ? m[key] : []), ...(Array.isArray(m.include) ? m.include.map((i) => i?.[key]).filter(Boolean) : [])];
      if (v.length) return [...new Set(v.map((x) => runnerOf(x)))];
    }
    return ['unknown'];
  }
  return [runnerOf(label)];
}

const cancels = (c) => isObj(c) && c['cancel-in-progress'] != null && c['cancel-in-progress'] !== false && c['cancel-in-progress'] !== 'false';

function missingCache(steps) {
  const uses = steps.map((s) => String(s?.uses ?? ''));
  const runs = steps.map((s) => String(s?.run ?? '')).join('\n');
  if (uses.some((u) => /^actions\/cache(\/restore)?@/.test(u) || /setup-gradle@|rust-cache@|setup-uv@|setup-bun@/.test(u))) return null;
  const find = (name) => steps.find((s) => String(s?.uses ?? '').startsWith(`actions/${name}@`));
  const node = find('setup-node');
  if (node && !node.with?.cache && node.with?.['package-manager-cache'] !== true && /\b(npm (ci|i|install)|pnpm (i|install)|yarn( install)?)\b/.test(runs)) {
    const v = Number(String(node.uses).match(/@v(\d+)/)?.[1] ?? 0);
    const npm = /\bnpm (ci|i|install)\b/.test(runs);
    // v5以降は、package.jsonのpackageManagerがnpmなら自動でキャッシュされる
    if (!(v >= 5 && npm)) return { tool: 'setup-node', key: /\bpnpm\b/.test(runs) ? 'pnpm' : /\byarn\b/.test(runs) ? 'yarn' : 'npm' };
  }
  const py = find('setup-python');
  if (py && !py.with?.cache && /\bpip3? install\b/.test(runs)) return { tool: 'setup-python', key: 'pip' };
  const java = find('setup-java');
  if (java && !java.with?.cache && /(gradlew|gradle|mvnw?)\b/.test(runs)) return { tool: 'setup-java', key: /mvn/.test(runs) ? 'maven' : 'gradle' };
  return null;
}

export function analyze(name, text) {
  const doc = parseDocument(text, { prettyErrors: true });
  if (doc.errors.length) {
    const e = doc.errors[0];
    return { name, error: `YAMLとして読めません。${e.linePos ? `${e.linePos[0].line}行目のあたりの字下げやかっこを` : '字下げやかっこを'}確かめてください`, jobs: [], findings: [] };
  }
  let wf;
  try { wf = doc.toJS({ maxAliasCount: 100 }); } catch { wf = null; }
  if (!isObj(wf) || !isObj(wf.jobs)) return { name, error: 'jobs: が見つかりません。.github/workflows の中のファイルを貼ってください', jobs: [], findings: [] };

  const on = triggersOf(wf.on);
  const pr = 'pull_request' in on;
  const jobs = Object.entries(wf.jobs).filter(([, j]) => isObj(j)).map(([id, j]) => ({
    id, reusable: typeof j.uses === 'string', runners: j.uses ? ['unknown'] : runnersOfJob(j), copies: matrixSize(j.strategy), raw: j,
  }));
  const own = jobs.filter((j) => !j.reusable);
  const out = [];
  const add = (f) => out.push({ file: name, ...f });
  const list = (js) => js.map((j) => j.id);

  // 古い回を止める
  if (pr && !cancels(wf.concurrency) && !(jobs.length && jobs.every((j) => cancels(j.raw.concurrency)))) add({
    id: 'concurrency', level: 'high', auto: true, title: '新しくpushしても、古い回が最後まで動き続ける',
    why: 'PRに続けてpushすると、もう見ない古いコミットのテストにも料金がかかります。新しい回が始まったら古い回を止めます。',
    fix: "concurrency:\n  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}\n  cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    caution: 'デプロイを含むワークフローでは、途中で止まると困る処理がないかを確かめてください。上の書き方なら、止まるのはPRの回だけです。', doc: DOC.syntax });

  // 二重に動く
  const push = on.push;
  const pushAll = 'push' in on && (!isObj(push) || (!push.branches && !push['branches-ignore'] && !push.tags && !push['tags-ignore']));
  if (pr && pushAll) add({
    id: 'double', level: 'high', title: 'PRのブランチにpushすると、同じ中身が2回動く',
    why: 'push と pull_request の両方に反応するので、PRを出しているブランチへのpush1回で、2回分の料金がかかります。',
    fix: 'on:\n  push:\n    branches: [main]\n  pull_request:',
    caution: 'main は、本番に使っているブランチの名前に合わせてください。PRを出す前のブランチでは動かなくなります。', doc: DOC.syntax });

  // 時間の上限
  const noLimit = own.filter((j) => j.raw['timeout-minutes'] == null);
  if (noLimit.length) add({
    id: 'timeout', level: 'mid', auto: true, jobs: list(noLimit), title: '止まらなくなったジョブが、最大6時間動く',
    why: `上限を書かないと360分まで動きます。Linuxで1回 $${(360 * 0.006).toFixed(2)}、macOSなら $${(360 * 0.062).toFixed(2)} です。`,
    fix: 'timeout-minutes: 20',
    caution: 'ふだんの時間の2〜3倍を目安にしてください。短すぎると、正常な回まで止まります。', doc: DOC.syntax });

  // 高いマシン
  for (const j of own) {
    const pricey = j.runners.filter((r) => ['windows', 'mac', 'macLarge', 'macXlarge'].includes(r));
    if (pricey.length && !j.raw.needs && (pr || 'push' in on)) {
      const top = pricey.sort((a, b) => RUNNERS[b].usd - RUNNERS[a].usd)[0];
      add({ id: 'runner', level: top === 'windows' ? 'low' : 'high', jobs: [j.id], title: `${RUNNERS[top].name}は、1分の料金がLinuxの約${(RUNNERS[top].usd / 0.006).toFixed(top === 'windows' ? 1 : 0)}倍`,
        why: 'Linuxでもできる確認（書き方のチェック、型の確認、単体テストなど）は、Linuxへ移すとその分がそのまま安くなります。',
        fix: '# Linuxでできる分を別のジョブに分け、通ってから動かす\nneeds: [lint-and-unit-test]',
        caution: 'そのOSでしか出ない不具合の確認は残してください。PRでは絞り、mainで全部動かす形もあります。', doc: DOC.pricing });
    }
    if (j.copies !== null && j.copies >= 6) add({
      id: 'matrix', level: pr ? 'high' : 'mid', jobs: [j.id], title: `1回で${j.copies}本に増えるジョブがある`,
      why: `組み合わせの数だけジョブが動きます。1本ごとに1分へ切り上げるので、すぐ終わる内容でも毎回${j.copies}分以上の料金になります。`,
      fix: '# PRでは代表の1つ、mainで全部\nstrategy:\n  matrix:\n    node: ${{ fromJSON(github.event_name == \'pull_request\' && \'[24]\' || \'[22,24,26]\') }}',
      caution: '外した組み合わせの不具合は、mainに入ってから見つかります。', doc: DOC.syntax });
  }

  // 短いジョブの切り上げ
  const always = own.filter((j) => !j.runners.includes('self'));
  if (always.length >= 4) add({
    id: 'rounding', level: 'mid', jobs: list(always), title: `ジョブが${always.length}個に分かれている`,
    why: `料金はジョブごとに1分へ切り上げます。20秒のジョブが3つなら3分、1つにまとめれば1分です。下の「実行の記録」を貼ると、実際に切り上げで払った分が分かります。`,
    fix: '# すぐ終わる確認は1つのジョブに並べる\nsteps:\n  - run: npm run lint\n  - run: npm run typecheck\n  - run: npm run format:check',
    caution: '数分かかるジョブは、まとめても安くならず、待ち時間が延びるだけです。', doc: DOC.pricing });

  // 関係ない変更
  const filtered = (t) => isObj(t) && (t.paths || t['paths-ignore']);
  const usesFilter = own.some((j) => arr(j.raw.steps).some((s) => /paths-filter|changed-files/.test(String(s?.uses ?? '')) || /git diff .*--name-only|\/pulls\/.*\/files|gh pr diff/.test(String(s?.run ?? ''))));
  if ((pr && !filtered(on.pull_request) && !usesFilter)) add({
    id: 'paths', level: 'mid', title: '説明文だけの変更でも、全部のテストが動く',
    why: 'READMEや画像だけの変更でも同じ料金がかかります。関係するファイルが変わったときだけ動かします。',
    fix: "on:\n  pull_request:\n    paths-ignore:\n      - '**/*.md'\n      - 'docs/**'",
    caution: 'マージの条件（必須のチェック）にしているワークフローには、この書き方を使わないでください。動かなかったチェックが「保留」のまま残り、マージできなくなります。その場合は、ワークフローは動かして中のジョブを if で飛ばします。', doc: DOC.syntax });

  // 下書きのPR
  const draftAware = /draft|ready_for_review/.test(text);
  if (pr && !draftAware) add({
    id: 'draft', level: 'low', title: '下書きのPRでも、全部のテストが動く',
    why: '途中の状態を何度もpushする使い方（AIに実装させる場合など）では、ここが一番増えやすい所です。',
    fix: 'on:\n  pull_request:\n    types: [opened, synchronize, reopened, ready_for_review]\njobs:\n  test:\n    if: ${{ !github.event.pull_request.draft }}',
    caution: 'if で飛ばしたジョブは「成功」と扱われます。下書きを外したときに必ず動くよう、ready_for_review を忘れずに入れてください。', doc: DOC.cond });

  for (const s of arr(on.schedule)) {
    const n = s?.cron ? runsPerMonth(s.cron) : null;
    if (n !== null && n >= 300) {
      const min = own.filter((j) => !j.runners.includes('self')).reduce((t, j) => t + (j.copies ?? 1) * Math.min(...j.runners.map((r) => RUNNERS[r].usd ?? 0.006)), 0);
      add({ id: 'schedule', level: n >= 1500 ? 'high' : 'mid', title: `決まった時刻の実行が、月に約${Math.round(n).toLocaleString('ja-JP')}回`,
        why: `すぐ終わる内容でも1回1分の料金なので、最低でも月に約 $${(n * min).toFixed(2)} かかります（${s.cron}）。`,
        fix: "on:\n  schedule:\n    - cron: '17 */6 * * *'", caution: 'どのくらい早く気づく必要があるかで決めてください。', doc: DOC.syntax });
    }
  }

  for (const j of own) {
    const steps = arr(j.raw.steps).filter(isObj);
    const c = missingCache(steps);
    if (c) add({ id: 'cache', level: 'low', jobs: [j.id], title: '毎回、ライブラリを最初から取りに行っている可能性がある',
      why: `${c.tool} にキャッシュの指定が見当たりません。準備の時間が短くなることがあります。`, fix: `with:\n  cache: ${c.key}`,
      caution: '小さいプロジェクトでは、ほとんど変わらないか、逆に遅くなることもあります。前後の時間を比べてください。', doc: DOC.cache });
    if (steps.some((s) => /^actions\/checkout@/.test(String(s.uses ?? '')) && String(s.with?.['fetch-depth']) === '0')) add({
      id: 'depth', level: 'low', jobs: [j.id], title: 'gitの履歴を全部取っている', why: '履歴が長いリポジトリでは、取るだけで時間がかかります。',
      fix: 'with:\n  fetch-depth: 1', caution: '版の番号付けや差分の比較に履歴を使っているなら、このままにしてください。', doc: DOC.syntax });
  }

  const order = { high: 0, mid: 1, low: 2 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  return { name, jobs: jobs.map(({ raw, ...j }) => j), findings: out, triggers: Object.keys(on) };
}

// 書式とコメントを保ったまま、古い回の停止と時間の上限だけを書き足す
export function applySafeFixes(name, text, minutes = 20) {
  const before = analyze(name, text);
  if (before.error) return null;
  const ids = new Set(before.findings.map((f) => f.id));
  if (!ids.has('concurrency') && !ids.has('timeout')) return null;
  const doc = parseDocument(text);
  const jobsPair = doc.contents.items.find((p) => String(p.key) === 'jobs' || p.key?.value === 'jobs');
  if (!isMap(jobsPair?.value) || jobsPair.value.flow) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const edits = [];
  if (ids.has('concurrency')) {
    if (doc.has('concurrency')) return null; // すでに別の書き方があるので触らない
    const f = before.findings.find((x) => x.id === 'concurrency');
    edits.push([jobsPair.key.range[0], f.fix.split('\n').join(nl) + nl + nl]);
  }
  const need = new Set(before.findings.find((f) => f.id === 'timeout')?.jobs ?? []);
  for (const p of jobsPair.value.items) {
    if (!need.has(String(p.key.value)) || !isMap(p.value) || p.value.flow || !p.value.items.length) continue;
    const at = p.value.items[0].key.range[0];
    const indent = text.slice(text.lastIndexOf('\n', at - 1) + 1, at);
    if (/\S/.test(indent)) continue;
    edits.push([at, `timeout-minutes: ${minutes}${nl}${indent}`]);
  }
  if (!edits.length) return null;
  let next = text;
  for (const [at, s] of edits.sort((a, b) => b[0] - a[0])) next = next.slice(0, at) + s + next.slice(at);
  const after = analyze(name, next);
  return after.error || after.jobs.length !== before.jobs.length ? null : next;
}
