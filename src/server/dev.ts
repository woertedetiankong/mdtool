import { loadConfig } from './config.js';
import { createServer } from './index.js';

const config = loadConfig();

createServer({
  wikiDir: config.wikiDir,
  port: config.port,
})
  .then(({ url }) => {
    console.log(`[MDTool API] Listening on ${url}`);
    console.log(`[MDTool API] Wiki directory: ${config.wikiDir}`);
  })
  .catch((err) => {
    console.error('[MDTool API] Failed to start:', err);
    process.exit(1);
  });
