import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Port of the local API server: MDTOOL_API_PORT, else the port saved by `mdtool init`, else 3456. */
function apiPort(): number {
  const fromEnv = Number(process.env.MDTOOL_API_PORT);
  if (Number.isInteger(fromEnv) && fromEnv > 0) return fromEnv;
  try {
    const raw = fs.readFileSync(path.join(os.homedir(), '.mdtool', 'config.json'), 'utf-8');
    const port = Number((JSON.parse(raw) as { port?: unknown }).port);
    if (Number.isInteger(port) && port > 0) return port;
  } catch {
    // no config yet: use the default
  }
  return 3456;
}

const apiTarget = `http://127.0.0.1:${apiPort()}`;

export default defineConfig({
  plugins: [react()],
  define: {
    'process.env.IS_PREACT': JSON.stringify('false'),
  },
  build: {
    outDir: 'dist/web',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/wiki-assets': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/inbox-assets': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
