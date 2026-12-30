import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, applySafeFixes, matrixSize } from '../src/analyze.js';
import { runsPerMonth } from '../src/cron.js';
import { runnerOf, billedMinutes } from '../src/pricing.js';
import { parseHistory, summarize, command } from '../src/history.js';

const ids = (t) => analyze('a.yml', t).findings.map((f) => f.id);
const bad = `name: CI
on: [push, pull_request] # 全部
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
      - run: npm ci
  # iOS
  ios:
    runs-on: macos-15
    steps: [{ run: make }]
`;
const good = `on:
  push: { branches: [main] }
  pull_request:
    types: [opened, synchronize, ready_for_review]
    paths-ignore: ['**/*.md']
concurrency: { group: x, cancel-in-progress: true }
jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/setup-node@v5
        with: { cache: pnpm }
      - run: pnpm install
`;
test('無駄のある設定を全部見つける', () => assert.deepEqual(new Set(ids(bad)), new Set(['concurrency', 'double', 'runner', 'timeout', 'paths', 'draft', 'cache', 'depth'])));
test('直してある設定では何も言わない', () => assert.deepEqual(ids(good), []));
test('PRに反応しない設定では、PRの指摘をしない', () => assert.deepEqual(ids('on: workflow_dispatch\njobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n'), []));
test('タグだけのpushは二重と見なさない', () => assert.ok(!ids('on:\n  push:\n    tags: ["v*"]\n  pull_request:\njobs:\n  a: { runs-on: ubuntu-latest }\n').includes('double')));
test('壊れたYAMLと、別の種類のファイル', () => {
  assert.match(analyze('a', 'on: push\njobs:\n  a:\n   b: [1').error, /YAML/);
  assert.match(analyze('a', 'hello: 1').error, /jobs/);
  assert.match(analyze('a', '').error, /jobs/);
});
test('変わった形でも落ちない', () => {
  for (const t of ['jobs: {}', 'on: push\njobs: { a: null, b: 3 }', 'on: push\njobs: { a: { steps: x } }', 'on:\n  schedule: x\njobs: { a: { runs-on: [self-hosted, x] } }', 'on: push\njobs: { a: { uses: ./x.yml } }']) assert.equal(analyze('a', t).error, undefined, t);
});
test('マトリックスの数', () => {
  assert.equal(matrixSize({ matrix: { os: ['a', 'b'], n: [1, 2, 3] } }), 6);
  assert.equal(matrixSize({ matrix: { os: ['a', 'b'], n: [1, 2], exclude: [{ os: 'a', n: 1 }] } }), 3);
  assert.equal(matrixSize({ matrix: { os: ['a'], include: [{ os: 'a', x: 1 }, { os: 'z' }] } }), 2);
  assert.equal(matrixSize({ matrix: { include: [{ a: 1 }, { a: 2 }] } }), 2);
  assert.equal(matrixSize({ matrix: '${{ fromJSON(x) }}' }), null);
  assert.equal(matrixSize(undefined), 1);
});
test('cronの回数', () => {
  assert.equal(runsPerMonth('*/5 * * * *'), 8640);
  assert.equal(runsPerMonth('0 0 * * *'), 30);
  assert.equal(Math.round(runsPerMonth('0 9 * * MON-FRI')), 21);
  assert.equal(runsPerMonth('x'), null);
  assert.equal(runsPerMonth('99 * * * *'), null);
});
test('マシンの種類', () => {
  for (const [l, r] of [['ubuntu-latest', 'linux'], ['ubuntu-24.04-arm', 'linuxArm'], ['ubuntu-slim', 'slim'], ['windows-2025', 'windows'], ['macos-15', 'mac'], ['macos-15-large', 'macLarge'], ['macos-latest-xlarge', 'macXlarge'], [['self-hosted', 'linux'], 'self'], ['my-8core', 'unknown']]) assert.equal(runnerOf(l), r, String(l));
});
test('1分への切り上げ', () => assert.deepEqual([0, 1, 60, 61, 119.9].map(billedMinutes), [0, 1, 1, 2, 2]));
test('安全な直しは、コメントと書式を残し、指摘が消える', () => {
  for (const t of [bad, bad.replaceAll('\n', '\r\n')]) {
    const n = applySafeFixes('a', t);
    assert.ok(n.includes('# 全部') && n.includes('# iOS') && n.includes('{ fetch-depth: 0 }'));
    const left = ids(n); assert.ok(!left.includes('concurrency') && !left.includes('timeout'), left.join());
    const added = n.split(/\r?\n/).filter((l) => !t.split(/\r?\n/).includes(l));
    assert.equal(added.filter((l) => l.includes('timeout-minutes')).length, 2);
    assert.equal(added.length, 5);
  }
  assert.equal(applySafeFixes('a', good), null);
  assert.equal(applySafeFixes('a', 'on: pull_request\nconcurrency: x\njobs:\n  a:\n    runs-on: ubuntu-latest\n'), null);
});
test('実行の記録の集計', () => {
  const l = (run, job, res, s, e, lab = 'ubuntu-latest') => [run, 'CI', job, res, `2026-12-${s}Z`, `2026-12-${e}Z`, lab].join('\t');
  const t = [l(1, 'lint', 'success', '01T00:00:00', '01T00:00:20'), l(1, 'fmt', 'success', '01T00:00:00', '01T00:00:20'), l(1, 'type', 'success', '01T00:00:00', '01T00:00:20'),
    l(1, 'e2e', 'skipped', '01T00:00:00', '01T00:00:00'), l(2, 'ios', 'cancelled', '11T00:00:00', '11T00:01:30', 'macos-15'), l(2, 'x', 'success', '11T00:00:00', '11T00:05:00', 'self-hosted+linux'), l(2, 'y', 'success', '11T00:00:00', '11T00:05:00', 'big'), 'こわれた行'].join('\n');
  const { rows, bad: b } = parseHistory(t); const s = summarize(rows);
  assert.equal(b, 1); assert.equal(s.runs, 2); assert.equal(s.minutes, 5); assert.equal(s.unknown, 1); assert.equal(s.short, 3);
  assert.ok(Math.abs(s.total - (3 * 0.006 + 2 * 0.062)) < 1e-9);
  assert.ok(Math.abs(s.merge - 2 * 0.006) < 1e-9);
  assert.ok(Math.abs(s.cancelled - 0.124) < 1e-9);
  assert.ok(Math.abs(s.monthly - s.total * 3) < 1e-9);
  assert.equal(summarize([]).total, 0);
});
test('コマンドに変な文字を混ぜない', () => { assert.ok(command('a/b; rm -rf ~').includes('OWNER/REPO')); assert.ok(command('me/app').includes('-R me/app')); });
test('対策済みの所は指摘しない', () => {
  const t = 'on: pull_request\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: git diff origin/main --name-only\n  ios:\n    needs: a\n    runs-on: macos-15\n';
  assert.ok(!ids(t).includes('paths') && !ids(t).includes('runner'));
});
