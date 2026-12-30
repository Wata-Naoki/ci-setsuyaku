# CI節約診断

GitHub Actionsの設定ファイルを貼ると、余計に動いている所と直し方が出るサイトです。
https://wata-naoki.github.io/ci-setsuyaku/

- 診断はブラウザの中だけで行い、貼った内容は送信しません
- 単価は [GitHubの料金表](https://docs.github.com/ja/billing/reference/actions-runner-pricing) を2026年12月31日に確認したものです
- 結果は目安です。直す前に内容を確かめてください
- GitHub社とは関係のない、個人が作ったものです

## 開発

```bash
npm ci && npm test && npm run build
```

`dist/` を `gh-pages` ブランチに置いて公開しています。
