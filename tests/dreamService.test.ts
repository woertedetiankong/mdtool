import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { WikiService as WikiServiceType } from '../src/server/wikiService.ts';

/**
 * The organizer ("Dream") asks a model for full replacement text of notes. These tests run it
 * against a local stand-in for an OpenAI-compatible endpoint and check that a note the model did
 * not read in full can never be overwritten or deleted.
 */
let dir: string;
let wiki: WikiServiceType;
let server: http.Server;
let baseUrl: string;
let dream: typeof import('../src/server/dreamService.ts');
const savedEnv = { ...process.env };

// What the fake model answers next, and what it was last asked
let nextReply: { content: unknown; finish_reason?: string } = { content: {} };
let lastPrompt = '';

const LONG_BODY = `# Long note\n\n${'detail line that makes this note long.\n'.repeat(700)}\nTAIL-OF-LONG-NOTE\n`;
const api = () => ({ provider: 'openai' as const, baseUrl, apiKey: 'test-key', model: 'fake-model' });
const read = (rel: string) => fs.readFileSync(path.join(wiki.wikiDir, rel), 'utf-8');

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-dream-'));
  Object.assign(process.env, {
    HOME: dir, // config.json lives under the home directory: keep it away from the real one
    USERPROFILE: dir,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@local',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@local',
    GIT_CONFIG_GLOBAL: path.join(dir, 'no-such-gitconfig'),
  });
  const { WikiService } = await import('../src/server/wikiService.ts');
  dream = await import('../src/server/dreamService.ts');
  const config = await import('../src/server/config.ts');
  assert.ok(config.CONFIG_FILE.startsWith(dir), 'tests must not touch the real config');

  wiki = new WikiService(path.join(dir, 'wiki'));
  await wiki.ensureInitialized(false);
  await wiki.writeDocument('topics/short-a.md', '# Short A\n\nalpha\n');
  await wiki.writeDocument('topics/short-b.md', '# Short B\n\nbeta\n');
  await wiki.writeDocument('topics/long.md', LONG_BODY);

  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      lastPrompt = JSON.stringify(JSON.parse(body).messages);
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  typeof nextReply.content === 'string'
                    ? nextReply.content
                    : JSON.stringify(nextReply.content),
              },
              finish_reason: nextReply.finish_reason ?? 'stop',
            },
          ],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  process.env = savedEnv;
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a note sent truncated is read-only: proposals touching it are dropped', async () => {
  assert.ok(LONG_BODY.length > 18_000);
  nextReply = {
    content: {
      summary: 's',
      merges: [
        {
          keepPath: 'topics/short-a.md',
          mergePaths: ['topics/long.md'],
          mergedContent: '# Short A\n\nmerged\n',
          reason: 'r',
        },
      ],
      updates: [
        { path: 'topics/long.md', updatedContent: '# Long note\n\nshortened by model\n', changes: 'c' },
        { path: 'topics/short-b.md', updatedContent: '# Short B\n\nbeta improved\n', changes: 'c' },
        { path: '.git/config', updatedContent: 'x', changes: 'c' },
        { path: 'topics/new.txt', updatedContent: 'x', changes: 'c' },
      ],
      newIndexContent: '# Index\n\n- [[short-a]]\n',
    },
  };
  const proposal = await dream.runDreamPreview(wiki, api());

  assert.ok(lastPrompt.includes('mdtool:truncated'), 'the long note is marked as truncated in the prompt');
  assert.ok(!lastPrompt.includes('TAIL-OF-LONG-NOTE'), 'its tail was indeed not sent');
  assert.ok(lastPrompt.includes('topics/long.md'), 'the prompt names the read-only note');
  assert.deepEqual(proposal.merges, []);
  assert.deepEqual(proposal.updates.map((u) => u.path), ['topics/short-b.md']);
  assert.equal(proposal.newIndexContent, '# Index\n\n- [[short-a]]\n'); // every note was sent, index allowed
  assert.ok(proposal.warnings.some((w) => w.includes('topics/long.md')));
  assert.ok(proposal.warnings.some((w) => w.includes('已丢弃 4 条')), proposal.warnings.join(' | '));
});

test('apply refuses to overwrite or delete a note the model never read in full', async () => {
  const before = read('topics/long.md');
  await assert.rejects(
    dream.applyDreamProposal(wiki, {
      merges: [],
      updates: [
        { path: 'topics/short-b.md', updatedContent: '# Short B\n\nchanged\n', changes: 'c' },
        { path: 'topics/long.md', updatedContent: '# Long note\n\nshort\n', changes: 'c' },
      ],
    }),
    /没有读到完整内容/,
  );
  await assert.rejects(
    dream.applyDreamProposal(wiki, {
      merges: [
        {
          keepPath: 'topics/short-a.md',
          mergePaths: ['topics/long.md'],
          mergedContent: '# Short A\n\nmerged\n',
          reason: 'r',
        },
      ],
      updates: [],
    }),
    /没有读到完整内容/,
  );
  await assert.rejects(
    dream.applyDreamProposal(wiki, {
      merges: [],
      updates: [{ path: '.git/config', updatedContent: 'x', changes: 'c' }],
    }),
  );
  // nothing was half-applied
  assert.equal(read('topics/long.md'), before);
  assert.equal(read('topics/short-b.md'), '# Short B\n\nbeta\n');
  assert.equal(read('topics/short-a.md'), '# Short A\n\nalpha\n');
});

test('apply refuses an index that carries the truncation marker', async () => {
  const before = read('_index.md');
  await assert.rejects(
    dream.applyDreamProposal(wiki, {
      merges: [],
      updates: [{ path: 'topics/short-b.md', updatedContent: '# Short B\n\nchanged\n', changes: 'c' }],
      newIndexContent: '# Index\n\n- [[short-a]]\n<!-- mdtool:truncated -->\n',
    }),
    /没有读到完整内容/,
  );
  assert.equal(read('_index.md'), before);
  assert.equal(read('topics/short-b.md'), '# Short B\n\nbeta\n', 'nothing was half-applied');
});

test('a reply cut off at the output limit is reported, not applied', async () => {
  nextReply = { content: '{"summary":"s","updates":[{"path":"topics/short-a.md","updatedContent":"# Sho', finish_reason: 'length' };
  await assert.rejects(dream.runDreamPreview(wiki, api()), /输出超过长度上限/);
  nextReply = { content: 'Sure! Here is my analysis, but no JSON.' };
  await assert.rejects(dream.runDreamPreview(wiki, api()), /不是合法 JSON/);
  nextReply = { content: '[1, 2, 3]' };
  await assert.rejects(dream.runDreamPreview(wiki, api()), /不是合法 JSON/);
});

test('when the wiki exceeds the prompt budget the index is never rebuilt', async () => {
  for (let i = 0; i < 6; i++) {
    await wiki.writeDocument(`topics/filler-${i}.md`, `# Filler ${i}\n\n${'x'.repeat(15_000)}\n`);
  }
  nextReply = {
    content: {
      summary: 's',
      merges: [],
      updates: [{ path: 'topics/filler-5.md', updatedContent: '# Filler 5\n\nrewritten blind\n', changes: 'c' }],
      newIndexContent: '# Index with only some notes\n',
    },
  };
  const proposal = await dream.runDreamPreview(wiki, api());
  assert.ok(proposal.docsScanned < proposal.docsTotal, `${proposal.docsScanned} / ${proposal.docsTotal}`);
  assert.equal(proposal.newIndexContent, undefined);
  assert.ok(lastPrompt.includes('newIndexContent 必须为 null'));
  assert.ok(proposal.warnings.some((w) => w.includes('不会重建 _index.md')));
  // filler-5 was either not sent (then its update must be gone) or sent in full (then it may stay)
  const sent = lastPrompt.includes('FILE: topics/filler-5.md');
  assert.equal(proposal.updates.length, sent ? 1 : 0);

  // calling apply directly cannot slip a partial index past the preview
  const indexBefore = read('_index.md');
  await assert.rejects(
    dream.applyDreamProposal(wiki, { merges: [], updates: [], newIndexContent: '# Index with only some notes\n' }),
    /拒绝重建 _index.md/,
  );
  assert.equal(read('_index.md'), indexBefore);
});

test('apply writes through the wiki: reads see the new content, no temp files left', async () => {
  await wiki.writeDocument('topics/cache-a.md', '---\ntitle: Before\n---\n# Before\n');
  await wiki.writeDocument('topics/cache-b.md', '# Cache B\n');
  assert.equal(wiki.readDocument('topics/cache-a.md').title, 'Before'); // now cached
  await dream.applyDreamProposal(wiki, {
    merges: [
      {
        keepPath: 'topics/cache-a.md',
        mergePaths: ['topics/cache-b.md'],
        mergedContent: '---\ntitle: After\n---\n# After\n',
        reason: 'r',
      },
    ],
    updates: [],
  });
  assert.equal(wiki.readDocument('topics/cache-a.md').title, 'After');
  assert.ok(!JSON.stringify(wiki.getTree()).includes('cache-b'));
  assert.ok(!fs.readdirSync(path.join(wiki.wikiDir, 'topics')).some((f) => f.endsWith('.tmp')));
});

test('applied changes are committed and the reminder state belongs to this wiki only', async () => {
  const result = await dream.applyDreamProposal(wiki, {
    merges: [
      {
        keepPath: 'topics/short-a.md',
        mergePaths: ['topics/short-b.md', '_index.md'],
        mergedContent: '# Short A\n\nalpha + beta $1 $&\n',
        reason: 'r',
      },
    ],
    updates: [],
  });
  assert.equal(result.appliedMerges, 1);
  assert.equal(read('topics/short-a.md'), '# Short A\n\nalpha + beta $1 $&\n');
  assert.ok(!fs.existsSync(path.join(wiki.wikiDir, 'topics/short-b.md')));
  assert.ok(fs.existsSync(path.join(wiki.wikiDir, '_index.md')), '_index.md is never merged away');

  const status = await dream.getDreamStatus(wiki);
  assert.equal(status.commitsSinceDream, 0);
  assert.ok(status.lastDreamAt);

  // "mark as done" with nothing to apply still anchors the reminder on the current commit
  await wiki.writeDocument('topics/later.md', '# Later\n');
  assert.equal((await dream.getDreamStatus(wiki)).commitsSinceDream, 1);
  await dream.applyDreamProposal(wiki, { merges: [], updates: [] });
  assert.equal((await dream.getDreamStatus(wiki)).commitsSinceDream, 0);

  // a different wiki must not inherit that state
  const { WikiService } = await import('../src/server/wikiService.ts');
  const other = new WikiService(path.join(dir, 'other-wiki'));
  await other.ensureInitialized(false);
  await other.writeDocument('topics/x.md', '# X\n');
  const otherStatus = await dream.getDreamStatus(other);
  assert.equal(otherStatus.lastDreamAt, null);
  assert.ok(otherStatus.commitsSinceDream >= 1);

  const mode = fs.statSync(path.join(dir, '.mdtool', 'config.json')).mode & 0o777;
  if (process.platform !== 'win32') assert.equal(mode, 0o600);
});

test('a suggestion that drops code or a conflict is flagged in the preview', async () => {
  await wiki.writeDocument(
    'topics/flag-a.md',
    '# Flag A\n\n```bash\nredis-cli --latency\n```\n\n> [!WARNING] CONFLICT\n> - A says 30s\n',
  );
  await wiki.writeDocument('topics/flag-b.md', '# Flag B\n\nsame topic\n');
  nextReply = {
    content: {
      summary: 's',
      merges: [
        { keepPath: 'topics/flag-a.md', mergePaths: ['topics/flag-b.md'], mergedContent: '# Flag A\n\nsame topic\n', reason: 'r' },
      ],
      updates: [{ path: 'topics/flag-b.md', updatedContent: '# Flag B\n\nsame topic, tidier\n', reason: 'r' }],
    },
  };
  const proposal = await dream.runDreamPreview(wiki, api());
  const merge = proposal.merges.find((m) => m.keepPath === 'topics/flag-a.md');
  assert.ok(merge?.lostContent?.some((l) => l.includes('redis-cli --latency')), JSON.stringify(merge));
  assert.ok(merge?.lostContent?.some((l) => l.includes('CONFLICT')));
  const update = proposal.updates.find((u) => u.path === 'topics/flag-b.md');
  assert.equal(update?.lostContent, undefined, 'an update that keeps everything is not flagged');
  assert.ok(proposal.warnings.some((w) => w.includes('已默认取消勾选')));
});

test('apply repoints links to a merged-away note, leaving code and still-valid names alone', async () => {
  await wiki.writeDocument('topics/lock-new.md', '---\nname: lock-new\n---\n# Lock\n\nnew\n');
  await wiki.writeDocument('topics/lock-old.md', '---\nname: redis-lock\n---\n# Old lock\n\nold\n');
  await wiki.writeDocument(
    'topics/uses-lock.md',
    '# Uses\n\nSee [[redis-lock]], [[lock-old|the old note]] and [[topics/lock-old]].\n\n```md\n[[redis-lock]]\n```\n',
  );
  const result = await dream.applyDreamProposal(wiki, {
    merges: [
      {
        keepPath: 'topics/lock-new.md',
        mergePaths: ['topics/lock-old.md'],
        mergedContent: '---\nname: lock-new\n---\n# Lock\n\nnew\n\nold\n',
        reason: 'r',
      },
    ],
    updates: [],
  });
  assert.equal(result.repointedLinks, 3);
  assert.equal(result.repointedFiles, 1);
  assert.equal(
    read('topics/uses-lock.md'),
    '# Uses\n\nSee [[lock-new]], [[lock-new|the old note]] and [[lock-new]].\n\n```md\n[[redis-lock]]\n```\n',
  );
  assert.ok(!fs.existsSync(path.join(wiki.wikiDir, 'topics/lock-old.md')));
  const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: wiki.wikiDir, encoding: 'utf-8' });
  assert.equal(dirty, '', 'the repointed links are part of the dream commit');
});
