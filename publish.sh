#!/bin/bash
# 試験が通ったら dist/ を gh-pages ブランチに置いて公開する
set -euo pipefail
cd "$(dirname "$0")"
[ -z "$(git status --porcelain)" ] || { echo "コミットしていない変更があります"; exit 1; }
npm test >/dev/null && npm run build >/dev/null
W=$(mktemp -d); trap 'git worktree remove --force "$W/site" 2>/dev/null; rmdir "$W" 2>/dev/null || true' EXIT
git fetch -q origin gh-pages && git worktree add -q -B gh-pages "$W/site" origin/gh-pages
git -C "$W/site" rm -rq --ignore-unmatch . && cp -R dist/. "$W/site"/
git -C "$W/site" add -A
git -C "$W/site" diff --cached --quiet && { echo "変わった所がありません"; exit 0; }
git -C "$W/site" commit -qm "公開: $(git rev-parse --short HEAD)" && git -C "$W/site" push -q origin gh-pages
echo "公開しました（反映まで数分）"
