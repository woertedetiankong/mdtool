import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INBOX_DIR, expandHome, loadConfig, saveConfig, saveShareSignature } from './config.js';
import {
  applyDreamProposal,
  getDreamStatus,
  runDreamPreview,
  saveDreamApiSettings,
} from './dreamService.js';
import {
  createSubdirectory,
  listDirectories,
  pickDirectoryNative,
} from './folderPicker.js';
import {
  buildExport,
  cleanupInbox,
  discardStaged,
  loadStaged,
  savePack,
  stagePack,
  stagedFilesDir,
  summarizePack,
  validatePack,
} from './shareService.js';
import { installWikiSkill } from './skillService.js';
import { assetCsp } from '../shared/explainer.js';
import { PACK_LIMITS } from '../shared/notePack.js';
import { WikiError, WikiService } from './wikiService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MIGRATE_SKIP_NAMES = new Set(['.git', 'node_modules', '.trash']);

/**
 * Recursively copy files/directories from `src` to `dst` without overwriting existing files.
 * Uses readdirSync + copyFileSync instead of fs.cpSync because Node.js 22.x on Windows has
 * a bug where fs.cpSync silently skips directories when the target path contains non-ASCII
 * (e.g. Chinese) characters.
 */
function copyPathNoOverwrite(src: string, dst: string): number {
  const stat = fs.lstatSync(src);
  if (stat.isSymbolicLink()) {
    return 0;
  }
  if (stat.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    let copied = 0;
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      if (MIGRATE_SKIP_NAMES.has(entry.name)) continue;
      copied += copyPathNoOverwrite(path.join(src, entry.name), path.join(dst, entry.name));
    }
    return copied;
  }
  if (stat.isFile()) {
    if (fs.existsSync(dst)) {
      return 0;
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    try {
      fs.utimesSync(dst, stat.atime, stat.mtime);
    } catch {
      // Best-effort timestamp preservation
    }
    return 1;
  }
  return 0;
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1']);

function hostnameOf(hostHeader: string): string {
  const value = hostHeader.trim().toLowerCase();
  if (value.startsWith('[')) {
    return value.slice(1, value.indexOf(']'));
  }
  return value.replace(/:\d+$/, '');
}

function isLoopbackHostname(name: string): boolean {
  return LOOPBACK_HOSTNAMES.has(name) || name.endsWith('.localhost');
}

/** Send an error as JSON, using the status/code of a WikiError when there is one. */
function sendError(res: express.Response, err: unknown, fallbackStatus = 400): void {
  if (err instanceof WikiError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  res.status(fallbackStatus).json({ error: (err as Error).message });
}

/** Entries that do not count as "content" when deciding whether a directory is empty. */
const IGNORABLE_DIR_ENTRIES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.git']);

export interface ServerOptions {
  wikiDir: string;
  port: number;
  host?: string;
  /** Holding folder for received note packs (default: inbox/ in MDTool's config folder). */
  inboxDir?: string;
}

/** A list of strings from a request body; anything else becomes an empty list. */
function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Content-Disposition for a download name that may hold non-ASCII letters. */
function attachmentHeader(fileName: string): string {
  const ascii = fileName.replace(/[^A-Za-z0-9._-]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export async function createServer(options: ServerOptions) {
  let currentWikiDir = expandHome(options.wikiDir);
  let wiki = new WikiService(currentWikiDir);
  await wiki.ensureInitialized(true);

  // Received packs wait outside the wiki; ones nobody decided on within 7 days are removed
  const inboxDir = options.inboxDir || INBOX_DIR;
  try {
    cleanupInbox(inboxDir);
  } catch {
    // a holding folder that cannot be cleaned must not stop the workbench
  }

  const boundHost = options.host || '127.0.0.1';
  const loopbackOnly = isLoopbackHostname(hostnameOf(boundHost));

  const app = express();

  // This server reads and writes local files, so only pages it serves itself may call it:
  // - Host must be a loopback name (blocks DNS rebinding) while bound to loopback;
  // - a cross-site Origin is rejected (blocks other websites from posting to it).
  app.use((req, res, next) => {
    const host = hostnameOf(String(req.headers.host || ''));
    if (loopbackOnly && !isLoopbackHostname(host)) {
      res.status(403).json({ error: 'Forbidden host', code: 'forbidden_host' });
      return;
    }
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin) {
      let originHost = '';
      try {
        originHost = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '');
      } catch {
        originHost = '';
      }
      const allowed = loopbackOnly ? isLoopbackHostname(originHost) : originHost === host;
      if (!allowed) {
        res.status(403).json({ error: 'Forbidden origin', code: 'forbidden_origin' });
        return;
      }
    }
    next();
  });

  // A received note pack may be larger than any other request: only its route gets a higher limit
  const jsonBody = express.json({ limit: '25mb' });
  const packBody = express.json({ limit: PACK_LIMITS.maxPackBytes, strict: true });
  app.use((req, res, next) => (req.path === '/api/share/import' ? next() : jsonBody(req, res, next)));

  // Health & wiki metadata
  app.get('/api/meta', (_req, res) => {
    res.json({
      ...wiki.getStats(),
      platform: process.platform,
    });
  });

  // Directory tree + slug lookup map for [[slug]] wikilinks
  app.get('/api/tree', (_req, res) => {
    try {
      res.json({
        tree: wiki.getTree(),
        stats: wiki.getStats(),
        slugMap: wiki.getSlugMap(),
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Read single markdown document
  app.get('/api/file', (req, res) => {
    const filePath = String(req.query.path || '');
    if (!filePath) {
      res.status(400).json({ error: 'Missing path parameter' });
      return;
    }
    try {
      res.json(wiki.readDocument(filePath));
    } catch (err) {
      sendError(res, err, 404);
    }
  });

  // Save / create markdown document
  app.put('/api/file', async (req, res) => {
    const { path: filePath, content, commitMessage, createOnly, baseVersion } = (req.body ||
      {}) as {
      path?: string;
      content?: string;
      commitMessage?: string;
      createOnly?: boolean;
      baseVersion?: string;
    };
    if (!filePath || typeof content !== 'string') {
      res.status(400).json({ error: 'Missing path or content' });
      return;
    }
    try {
      const result = await wiki.writeDocument(filePath, content, commitMessage, {
        createOnly: createOnly === true,
        baseVersion: typeof baseVersion === 'string' && baseVersion ? baseVersion : undefined,
      });
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
  });

  // Delete markdown document
  app.delete('/api/file', async (req, res) => {
    const filePath = String(req.query.path || '');
    if (!filePath) {
      res.status(400).json({ error: 'Missing path parameter' });
      return;
    }
    try {
      await wiki.deleteDocument(filePath);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Full-text & tag search
  app.get('/api/search', (req, res) => {
    const q = String(req.query.q || '');
    const tag = req.query.tag ? String(req.query.tag) : undefined;
    try {
      res.json({ results: wiki.search(q, tag) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Real-time SSE file change notifications (auto-refreshes UI when /wiki writes on disk)
  const sseClients = new Set<express.Response>();
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write('event: connected\ndata: {"ok":true}\n\n');

    sseClients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  let watcher: fs.FSWatcher | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingChangedPath = '';

  const broadcastChange = (changedPath: string) => {
    const payload = JSON.stringify({ changedPath, ts: Date.now() });
    for (const client of sseClients) {
      try {
        client.write(`event: wiki-changed\ndata: ${payload}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const startWatcher = () => {
    watcher?.close();
    watcher = null;
    try {
      watcher = fs.watch(currentWikiDir, { recursive: true }, (_eventType, filename) => {
        const rel = String(filename || '').replace(/\\/g, '/');
        if (!rel || rel === '.git' || rel.startsWith('.git/') || rel.includes('/.git/')) {
          return;
        }
        if (/\.tmp$/i.test(rel)) return; // our own atomic-write temp files
        pendingChangedPath = rel;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          broadcastChange(pendingChangedPath);
        }, 300);
      });
      // Without a listener, a watcher error (e.g. the directory was removed) would crash the server
      watcher.on('error', () => {
        watcher?.close();
        watcher = null;
      });
    } catch {
      // Graceful fallback if OS does not support recursive fs.watch
    }
  };

  // Dream (Organizer) status, API config, preview, and safe apply
  app.get('/api/dream/status', async (_req, res) => {
    try {
      const status = await getDreamStatus(wiki);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/dream/config', async (req, res) => {
    const { provider, baseUrl, apiKey, model } = req.body as {
      provider?: 'openai' | 'anthropic';
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    };
    try {
      saveDreamApiSettings({ provider, baseUrl, apiKey, model });
      const status = await getDreamStatus(wiki);
      res.json(status);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/dream/preview', async (req, res) => {
    const { provider, baseUrl, apiKey, model } = (req.body || {}) as {
      provider?: 'openai' | 'anthropic';
      baseUrl?: string;
      apiKey?: string;
      model?: string;
    };
    try {
      if (provider || baseUrl || model || apiKey) {
        saveDreamApiSettings({ provider, baseUrl, apiKey, model });
      }
      const proposal = await runDreamPreview(wiki, { provider, baseUrl, apiKey, model });
      res.json(proposal);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/dream/apply', async (req, res) => {
    const { merges, updates, newIndexContent, summary } = (req.body || {}) as {
      merges?: any[];
      updates?: any[];
      newIndexContent?: string;
      summary?: string;
    };
    try {
      const applied = await applyDreamProposal(wiki, {
        merges: Array.isArray(merges) ? merges : [],
        updates: Array.isArray(updates) ? updates : [],
        newIndexContent,
        summary,
      });
      broadcastChange('__dream_applied__');
      const dreamStatus = await getDreamStatus(wiki);
      res.json({
        ...applied,
        dreamStatus,
        tree: wiki.getTree(),
        stats: wiki.getStats(),
        slugMap: wiki.getSlugMap(),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Native OS folder picker (Windows PowerShell / macOS osascript / Linux zenity)
  app.post('/api/settings/pick-folder', async (_req, res) => {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });
    try {
      const result = await pickDirectoryNative(currentWikiDir, controller.signal);
      if (!res.writableEnded) {
        res.json(result);
      }
    } catch (err) {
      if (!res.writableEnded) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  });

  // In-page directory browser fallback (works even in isolated/headless desktops)
  app.get('/api/settings/list-dirs', (req, res) => {
    const requested = req.query.path ? String(req.query.path) : undefined;
    try {
      const result = listDirectories(requested ? expandHome(requested) : undefined, currentWikiDir);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/settings/mkdir', (req, res) => {
    const { parentPath, name } = (req.body || {}) as { parentPath?: string; name?: string };
    if (!parentPath || !name) {
      res.status(400).json({ error: '缺少父目录路径或文件夹名称' });
      return;
    }
    try {
      const result = createSubdirectory(expandHome(parentPath), name);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Hot-swap wiki directory, optionally migrate existing notes, and re-sync /wiki skills
  app.post('/api/settings/wiki-dir', async (req, res) => {
    const {
      wikiDir: rawInput,
      migrateExisting = true,
      syncSkills = true,
      confirmNonEmpty = false,
    } = (req.body || {}) as {
      wikiDir?: string;
      migrateExisting?: boolean;
      syncSkills?: boolean;
      confirmNonEmpty?: boolean;
    };

    if (!rawInput || !rawInput.trim()) {
      res.status(400).json({ error: '请输入有效的知识库目录路径' });
      return;
    }

    try {
      const targetDir = expandHome(rawInput.trim());
      const prevDir = currentWikiDir;

      const sameDir =
        process.platform === 'win32'
          ? targetDir.toLowerCase() === prevDir.toLowerCase()
          : targetDir === prevDir;

      if (sameDir) {
        const syncedSkills = syncSkills ? installWikiSkill(targetDir) : [];
        res.json({
          wikiDir: targetDir,
          migrated: false,
          syncedSkills,
          tree: wiki.getTree(),
          stats: wiki.getStats(),
          slugMap: wiki.getSlugMap(),
        });
        return;
      }

      const normPrev = process.platform === 'win32' ? prevDir.toLowerCase() : prevDir;
      const normTarget = process.platform === 'win32' ? targetDir.toLowerCase() : targetDir;
      if (migrateExisting && normTarget.startsWith(normPrev + path.sep)) {
        res.status(400).json({ error: '启用迁移时，新目录不能位于当前目录内部（会造成循环复制）' });
        return;
      }

      // Every save runs `git add -A` in the wiki directory. Pointing the wiki at a folder that
      // already holds unrelated files (or someone's project repo) would commit all of them,
      // so that needs an explicit confirmation.
      if (
        fs.existsSync(targetDir) &&
        !fs.existsSync(path.join(targetDir, '_index.md')) &&
        confirmNonEmpty !== true
      ) {
        const existing = fs
          .readdirSync(targetDir)
          .filter((name) => !IGNORABLE_DIR_ENTRIES.has(name));
        const isGitRepo = fs.existsSync(path.join(targetDir, '.git'));
        if (existing.length > 0 || isGitRepo) {
          res.status(409).json({
            code: 'non_empty_dir',
            entryCount: existing.length,
            isGitRepo,
            error: isGitRepo
              ? '目标目录已经是一个 Git 仓库且不是 MDTool 知识库'
              : `目标目录已有 ${existing.length} 个文件/文件夹且不是 MDTool 知识库`,
          });
          return;
        }
      }

      fs.mkdirSync(targetDir, { recursive: true });

      let copiedFiles = 0;
      if (migrateExisting && fs.existsSync(prevDir)) {
        for (const entry of fs.readdirSync(prevDir, { withFileTypes: true })) {
          if (MIGRATE_SKIP_NAMES.has(entry.name) || entry.name.startsWith('.')) {
            continue;
          }
          copiedFiles += copyPathNoOverwrite(
            path.join(prevDir, entry.name),
            path.join(targetDir, entry.name),
          );
        }
      }
      const migrated = copiedFiles > 0;

      const nextWiki = new WikiService(targetDir);
      await nextWiki.ensureInitialized(!migrated);
      if (migrated) {
        await nextWiki.git.commitAll(`wiki: 从 ${prevDir} 迁移现有知识库`);
      }

      saveConfig({ wikiDir: targetDir, port: options.port });
      const syncedSkills = syncSkills ? installWikiSkill(targetDir) : [];

      currentWikiDir = targetDir;
      wiki = nextWiki;
      startWatcher();
      broadcastChange('__wiki_dir_changed__');

      res.json({
        wikiDir: targetDir,
        migrated,
        syncedSkills,
        tree: wiki.getTree(),
        stats: wiki.getStats(),
        slugMap: wiki.getSlugMap(),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Upload pasted image or save/overwrite .excalidraw.svg asset
  app.post('/api/assets', async (req, res) => {
    const { topicSlug, filename, data, textContent, overwritePath } = req.body as {
      topicSlug?: string;
      filename?: string;
      data?: string;
      textContent?: string;
      overwritePath?: string;
    };
    if (!data && typeof textContent !== 'string') {
      res.status(400).json({ error: 'Missing image or SVG payload' });
      return;
    }
    try {
      const saved = await wiki.saveAsset(topicSlug || 'misc', filename || 'paste.png', data, {
        textContent,
        overwritePath,
      });
      res.json(saved);
    } catch (err) {
      sendError(res, err);
    }
  });

  // Upload a picture or a film for a card: the raw file as the body, streamed to disk
  app.post('/api/assets/file', async (req, res) => {
    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    try {
      const saved = await wiki.saveUpload(text(req.query.topic), text(req.query.name), req, {
        coverOf: text(req.query.coverOf) || undefined,
      });
      res.json(saved);
    } catch (err) {
      // The rest of a refused upload is read and dropped, so the browser gets the answer
      req.unpipe();
      req.resume();
      sendError(res, err);
    }
  });

  // Put the example cards that ship with MDTool into the current wiki
  app.post('/api/cards/starter', async (_req, res) => {
    try {
      const added = await wiki.addStarterCards();
      res.json({ added, tree: wiki.getTree(), stats: wiki.getStats(), slugMap: wiki.getSlugMap() });
    } catch (err) {
      sendError(res, err, 500);
    }
  });

  // Note packs: what a share would hold, the file itself, and receiving one
  app.post('/api/share/plan', (req, res) => {
    const { path: notePath, with: withRefs } = (req.body || {}) as { path?: unknown; with?: unknown };
    if (typeof notePath !== 'string' || !notePath) {
      res.status(400).json({ error: 'Missing path' });
      return;
    }
    try {
      const { plan } = buildExport(
        wiki,
        { note: notePath, with: stringList(withRefs) },
        loadConfig().shareSignature ?? '',
      );
      res.json(plan);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/share/export', (req, res) => {
    const { path: notePath, with: withRefs, from } = (req.body || {}) as {
      path?: unknown;
      with?: unknown;
      from?: unknown;
    };
    if (typeof notePath !== 'string' || !notePath) {
      res.status(400).json({ error: 'Missing path' });
      return;
    }
    try {
      const { plan, text } = buildExport(
        wiki,
        { note: notePath, with: stringList(withRefs), from: typeof from === 'string' ? from : undefined },
        loadConfig().shareSignature ?? '',
      );
      if (plan.problem) throw new WikiError(plan.problem, 413, 'pack_too_large');
      if (typeof from === 'string') saveShareSignature(plan.signature);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', attachmentHeader(plan.fileName));
      res.send(text);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/share/import', (req, res) => {
    packBody(req, res, (parseErr?: unknown) => {
      if (parseErr) {
        const tooLarge = (parseErr as { type?: string }).type === 'entity.too.large';
        res.status(tooLarge ? 413 : 400).json({
          error: tooLarge ? '分享文件过大' : '不是有效的 MDTool 分享文件：不是 JSON',
          code: tooLarge ? 'pack_too_large' : 'invalid_pack',
        });
        return;
      }
      try {
        const pack = validatePack(req.body);
        const id = stagePack(pack, inboxDir);
        try {
          res.json(summarizePack(wiki, pack, id));
        } catch (err) {
          discardStaged(id, inboxDir);
          throw err;
        }
      } catch (err) {
        sendError(res, err);
      }
    });
  });

  app.post('/api/share/inbox/:id/save', async (req, res) => {
    const { keepBoth } = (req.body || {}) as { keepBoth?: unknown };
    try {
      const pack = loadStaged(req.params.id, inboxDir);
      const result = await savePack(wiki, pack, { keepBoth: keepBoth === true });
      discardStaged(req.params.id, inboxDir);
      res.json({
        ...result,
        tree: wiki.getTree(),
        stats: wiki.getStats(),
        slugMap: wiki.getSlugMap(),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.delete('/api/share/inbox/:id', (req, res) => {
    try {
      discardStaged(req.params.id, inboxDir);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Git commit history
  app.get('/api/git/history', async (req, res) => {
    const filePath = req.query.path ? String(req.query.path) : undefined;
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit)) || 25));
    try {
      const safeFile = filePath ? wiki.normalizeRelPath(filePath) : undefined;
      const commits = await wiki.git.getHistory(safeFile, limit);
      res.json({ commits });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Git commit diff
  app.get('/api/git/diff', async (req, res) => {
    const hash = String(req.query.hash || '');
    const filePath = req.query.path ? String(req.query.path) : undefined;
    if (!hash) {
      res.status(400).json({ error: 'Missing hash parameter' });
      return;
    }
    try {
      const safeFile = filePath ? wiki.normalizeRelPath(filePath) : undefined;
      const diff = await wiki.git.getCommitDiff(hash, safeFile);
      res.json({ hash, diff });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Git restore file from commit
  app.post('/api/git/restore', async (req, res) => {
    const { hash, path: filePath } = req.body as { hash?: string; path?: string };
    if (!hash || !filePath) {
      res.status(400).json({ error: 'Missing hash or path' });
      return;
    }
    try {
      const safeFile = wiki.normalizeDocPath(filePath);
      await wiki.git.restoreFileFromCommit(hash, safeFile);
      const doc = wiki.readDocument(safeFile);
      res.json({ ok: true, doc });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Serve local wiki assets dynamically from whichever wikiDir is currently active
  app.use('/wiki-assets', (req, res, next) => {
    // Assets are user content on the app's own origin: never let one run as a page of that origin.
    // (`sandbox` only affects direct navigation; <img> and fetch() keep working.)
    // The one exception is an animated explainer, whose script runs sandboxed and offline.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', assetCsp(req.path));
    express.static(currentWikiDir, { fallthrough: true })(req, res, next);
  });

  // Assets of a received pack that has not been saved yet: same rules as /wiki-assets
  app.use('/inbox-assets', (req, res) => {
    const match = req.path.match(/^\/([a-f0-9]{24})(\/.+)$/);
    if (!match) {
      res.status(404).end();
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', assetCsp(match[2]));
    const query = req.url.indexOf('?');
    req.url = match[2] + (query >= 0 ? req.url.slice(query) : '');
    express.static(stagedFilesDir(match[1], inboxDir), { fallthrough: true })(req, res, () => {
      res.status(404).end();
    });
  });

  // Serve built frontend when available (dist/web relative to dist/server or src/server)
  const webDistCandidates = [
    path.resolve(__dirname, '../web'),
    path.resolve(__dirname, '../../dist/web'),
  ];
  const webDist = webDistCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

  if (webDist) {
    app.use(
      express.static(webDist, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store');
          }
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/wiki-assets') ||
        req.path.startsWith('/inbox-assets')
      ) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(webDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.send(
        'MDTool API server is running. Run `npm run build` or use Vite dev server on http://localhost:5173.',
      );
    });
  }

  return new Promise<{ server: ReturnType<typeof app.listen>; url: string }>((resolve, reject) => {
    const host = boundHost;
    const server = app.listen(options.port, host, () => {
      startWatcher();
      resolve({
        server,
        url: `http://${host}:${options.port}`,
      });
    });
    server.on('close', () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      watcher?.close();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
    });
    server.on('error', reject);
  });
}
