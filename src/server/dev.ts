import { loadConfig } from './config.js';
import { createServer } from './index.js';

const config = loadConfig();
const envPort = Number(process.env.MDTOOL_API_PORT);

createServer({
  wikiDir: config.wikiDir,
  // Same override the Vite dev proxy reads, so both sides always agree on the port
  port: Number.isInteger(envPort) && envPort > 0 ? envPort : config.port,
})
  .then(({ url }) => {
    console.log(`[MDTool API] Listening on ${url}`);
    console.log(`[MDTool API] Wiki directory: ${config.wikiDir}`);
  })
  .catch((err) => {
    console.error('[MDTool API] Failed to start:', err);
    process.exit(1);
  });
