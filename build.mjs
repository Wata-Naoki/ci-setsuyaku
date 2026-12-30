import { build } from 'esbuild';
import { readFileSync as rd, writeFileSync, mkdirSync, rmSync, readdirSync, copyFileSync } from 'node:fs';
import { RUNNERS, PLANS, CHECKED_ON } from './src/pricing.js';
const URL_ = 'https://wata-naoki.github.io/ci-setsuyaku/';
const REPO = 'https://github.com/Wata-Naoki/ci-setsuyaku';
rmSync('dist', { recursive: true, force: true }); mkdirSync('dist/guide', { recursive: true });
await build({ entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'esm', target: 'es2020', outfile: 'dist/app.js', legalComments: 'none', banner: { js: '/*! includes yaml (ISC License, Copyright Eemeli Aro) see licenses.txt */' } });
for (const f of readdirSync('public')) copyFileSync(`public/${f}`, `dist/${f}`);
const date = CHECKED_ON.replace(/(\d+)-0?(\d+)-0?(\d+)/, '$1年$2月$3日');
const table = (head, rows) => `<div class="scroll"><table><thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td class="num">${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
const price = table(['マシン', '1分', '$12で使える時間'], Object.entries(RUNNERS).filter(([, r]) => r.usd).map(([, r]) => [r.name, `$${r.usd}`, `${Math.floor(12 / r.usd + 1e-9).toLocaleString('ja-JP')}分`]));
const plans = table(['プラン', '付いてくる金額（月）', 'Linux 2コアなら'], Object.values(PLANS).map((p) => [p.name, `$${p.usd}`, `${Math.floor(p.usd / 0.006 + 1e-9).toLocaleString('ja-JP')}分`]));
const page = (path, title, desc, body, depth = '') => writeFileSync(`dist/${path}`, `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="${desc}">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'">
<link rel="canonical" href="${URL_}${path === 'index.html' ? '' : path}"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:type" content="website"><meta property="og:url" content="${URL_}${path === 'index.html' ? '' : path}"><meta name="twitter:card" content="summary">
<link rel="icon" href="${depth}icon.svg" type="image/svg+xml"><link rel="stylesheet" href="${depth}style.css"></head>
<body><header><a class="brand" href="${depth || './'}">CI節約診断</a></header><main>${body}</main>
<footer><a href="${depth || './'}">診断</a><a href="${depth}privacy.html">貼った内容の扱い</a><a href="${REPO}/issues">不具合・要望</a><a href="${REPO}">作ったもの</a></footer></body></html>\n`);
const guides = readdirSync('src/guide').map((f) => { const t = rd(`src/guide/${f}`, 'utf8'); return { f, t, title: t.match(/title: (.*?) -->/)[1], desc: t.match(/desc: (.*?) -->/)[1] }; });
const order = ['muryouwaku.html', 'ryokin.html', 'hissu-check.html'];
guides.sort((a, b) => order.indexOf(a.f) - order.indexOf(b.f));
for (const g of guides) page(`guide/${g.f}`, `${g.title}｜CI節約診断`, g.desc, `<article><h1>${g.title}</h1>${g.t.replace(/<!--.*?-->\n?/g, '').replace('{{PRICE_TABLE}}', price).replace('{{PLAN_TABLE}}', plans)}<p><a href="../">自分の設定ファイルを診断する</a></p></article>`, '../');
page('index.html', 'GitHub Actionsの料金の無駄を見つける｜CI節約診断', '設定ファイルを貼るだけで、GitHub Actionsの余計な実行と直し方が分かります。登録なし。貼った内容は送信しません。',
  rd('src/index.html', 'utf8').replace('{{CHECKED}}', date).replace('{{GUIDES}}', guides.map((g) => `<li><a href="guide/${g.f}">${g.title}</a></li>`).join('')));
page('privacy.html', '貼った内容の扱い｜CI節約診断', '貼った設定ファイルは送信も保存もしません。', `<article>${rd('src/privacy.html', 'utf8')}</article>`);
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\nSitemap: ${URL_}sitemap.xml\n`);
writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', ...guides.map((g) => `guide/${g.f}`), 'privacy.html'].map((p) => `<url><loc>${URL_}${p}</loc></url>`).join('')}</urlset>\n`);
writeFileSync('dist/.nojekyll', '');
writeFileSync('dist/licenses.txt', `yaml\n\n${rd('node_modules/yaml/LICENSE', 'utf8')}`);
