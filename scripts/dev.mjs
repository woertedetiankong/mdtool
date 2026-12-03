#!/usr/bin/env node
// `npm run dev`: run the API server (with reload) and the Vite dev server together.
import { spawn } from 'node:child_process';

const isWindows = process.platform === 'win32';
const children = [];
let shuttingDown = false;

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill();
  }
  process.exitCode = code;
}

for (const script of ['dev:server', 'dev:web']) {
  const child = spawn('npm', ['run', script], { stdio: 'inherit', shell: isWindows });
  children.push(child);
  child.on('error', (err) => {
    console.error(`[dev] 无法启动 ${script}：${err.message}`);
    shutdown(1);
  });
  // If either side stops, stop the other too instead of leaving half a dev setup running
  child.on('exit', (code) => shutdown(code ?? 0));
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
