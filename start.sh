#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -d "node_modules" ]; then
  echo "[1/3] 首次运行，正在安装依赖..."
  npm install --legacy-peer-deps --no-audit --no-fund
fi

if [ ! -f "dist/cli/index.js" ]; then
  echo "[2/3] 正在构建本地工作台..."
  npm run build
fi

if [ ! -f "$HOME/.mdtool/config.json" ]; then
  echo "[3/3] 首次初始化知识库并安装跨三端 /wiki Skill..."
  node dist/cli/index.js init
fi

node dist/cli/index.js serve --open
