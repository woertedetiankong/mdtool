import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WikiError, WikiService } from '../src/server/wikiService.ts';

let dir: string;
let wiki: WikiService;
const savedEnv = { ...process.env };

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-test-'));
  // Commits made by the tests must not depend on (or touch) the developer's git identity
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@local',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@local',
    GIT_CONFIG_GLOBAL: path.join(dir, 'no-such-gitconfig'),
  });
  wiki = new WikiService(path.join(dir, 'wiki'));
  await wiki.ensureInitialized(false);
});

after(() => {
  process.env = savedEnv;
  fs.rmSync(dir, { recursive: true, force: true });
});

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (err) {
    return err instanceof WikiError ? err.code : `other:${(err as Error).message}`;
  }
  return 'no-error';
};
const codeOfAsync = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (err) {
    return err instanceof WikiError ? err.code : `other:${(err as Error).message}`;
  }
  return 'no-error';
};

test('only markdown notes outside hidden folders are addressable', () => {
  assert.equal(wiki.normalizeDocPath('topics/a.md'), 'topics/a.md');
  assert.equal(wiki.normalizeDocPath('topics\\b.MD'), 'topics/b.MD');
  for (const bad of ['.git/config', '.git/HEAD', 'topics/.hidden/a.md', 'assets/x.svg', 'a.txt', '']) {
    assert.equal(codeOf(() => wiki.normalizeDocPath(bad)), 'invalid_doc_path', bad);
  }
  assert.notEqual(codeOf(() => wiki.normalizeDocPath('../outside.md')), 'no-error');
  assert.equal(codeOf(() => wiki.readDocument('.git/config')), 'invalid_doc_path');
});

test('createOnly never replaces an existing note', async () => {
  await wiki.writeDocument('topics/redis.md', '# Redis\n\noriginal\n', undefined, { createOnly: true });
  const code = await codeOfAsync(
    wiki.writeDocument('topics/redis.md', '# template\n', undefined, { createOnly: true }),
  );
  assert.equal(code, 'already_exists');
  assert.equal(wiki.readDocument('topics/redis.md').content, '# Redis\n\noriginal\n');
});

test('baseVersion detects a change made behind the editor', async () => {
  await wiki.writeDocument('topics/edit.md', '# v1\n');
  const opened = wiki.readDocument('topics/edit.md');
  // another program (an AI agent) rewrites the file while the editor is open
  fs.writeFileSync(path.join(wiki.wikiDir, 'topics/edit.md'), '# v2 by agent\n');
  const code = await codeOfAsync(
    wiki.writeDocument('topics/edit.md', '# v1 edited\n', undefined, { baseVersion: opened.version }),
  );
  assert.equal(code, 'version_conflict');
  assert.equal(wiki.readDocument('topics/edit.md').content, '# v2 by agent\n');
  // with the current version the save goes through
  const current = wiki.readDocument('topics/edit.md');
  const saved = await wiki.writeDocument('topics/edit.md', '# v3\n', undefined, {
    baseVersion: current.version,
  });
  assert.equal(saved.doc.content, '# v3\n');
  assert.notEqual(saved.doc.version, current.version);
});

test('what is overwritten or deleted stays in the history, even when nobody had committed it', async () => {
  const past = (back: number) =>
    execFileSync('git', ['-C', wiki.wikiDir, 'show', `HEAD~${back}:topics/kept.md`], { encoding: 'utf-8' });
  await wiki.writeDocument('topics/kept.md', '# v1\n');
  const file = path.join(wiki.wikiDir, 'topics/kept.md');
  fs.writeFileSync(file, '# v2 by agent\n');
  await wiki.writeDocument('topics/kept.md', '# mine\n');
  assert.equal(past(0), '# mine\n');
  assert.equal(past(1), '# v2 by agent\n');

  fs.writeFileSync(file, '# v4 by agent\n');
  await wiki.deleteDocument('topics/kept.md');
  assert.equal(fs.existsSync(file), false);
  assert.equal(past(1), '# v4 by agent\n');
});

test('cached reads pick up a same-size edit made outside the app', async () => {
  await wiki.writeDocument('topics/cache.md', '# aaaa\n');
  assert.equal(wiki.readDocument('topics/cache.md').title, 'aaaa');
  const full = path.join(wiki.wikiDir, 'topics/cache.md');
  fs.writeFileSync(full, '# bbbb\n'); // same size
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(full, future, future);
  assert.equal(wiki.readDocument('topics/cache.md').title, 'bbbb');
  assert.ok(wiki.search('bbbb').some((r) => r.path === 'topics/cache.md'));
});

test('_index.md cannot be deleted; missing notes report not_found', async () => {
  assert.equal(await codeOfAsync(wiki.deleteDocument('_index.md')), 'protected_doc');
  assert.equal(await codeOfAsync(wiki.deleteDocument('_INDEX.md')), 'protected_doc');
  assert.equal(await codeOfAsync(wiki.deleteDocument('topics/nope.md')), 'not_found');
  assert.equal(await codeOfAsync(wiki.deleteDocument('.git/HEAD')), 'invalid_doc_path');
  assert.ok(fs.existsSync(path.join(wiki.wikiDir, '.git/HEAD')));
});

test('assets: pictures and films only, Chinese topic names kept', async () => {
  assert.equal(
    await codeOfAsync(wiki.saveAsset('x', 'page.html', undefined, { textContent: '<h1>hi</h1>' })),
    'invalid_asset_type',
  );
  const saved = await wiki.saveAsset('分布式锁', '架构 图.png', Buffer.from('png').toString('base64'));
  assert.match(saved.assetRelPath, /^assets\/分布式锁\/架构-图-[a-z0-9]+\.png$/);
  assert.equal(
    await codeOfAsync(
      wiki.saveAsset('x', 'a.excalidraw.svg', undefined, {
        textContent: '<svg/>',
        overwritePath: 'topics/redis.md',
      }),
    ),
    'invalid_asset_path',
  );
});

test('tree: a note carries its first local image and the name under its 名字 heading', async () => {
  const saved = await wiki.saveAsset('reward-flat', 'curves.png', Buffer.from('png').toString('base64'));
  const body = [
    '---',
    'name: reward-flat',
    'tags: [phenomenon, 症状/奖励涨成绩不涨]',
    '---',
    '',
    '# 奖励上涨，评估不涨',
    '',
    '## 现象',
    '',
    '```md',
    '![in a code block](../../assets/not-this.png)',
    '```',
    '',
    '![remote](https://example.com/x.png)',
    '![动画不算封面](../../assets/reward-flat/explainer.html#overfit)',
    `![曲线](../../${saved.assetRelPath})`,
    '',
    '## 名字',
    '',
    '**过拟合训练集**（overfitting）。模型记住了训练题的答案。',
    '',
    '## 成因',
    '',
    '训练数据太少。',
    '',
  ].join('\n');
  await wiki.writeDocument('topics/phenomena/reward-flat.md', body);
  await wiki.writeDocument(
    'topics/phenomena/no-picture.md',
    '# 没有图\n\n![missing](../../assets/gone/none.png)\n![outside](../../../etc/secret.png)\n',
  );

  const files = new Map<string, { cover?: string; term?: string }>();
  const walk = (nodes: ReturnType<WikiService['getTree']>) => {
    for (const n of nodes) {
      if (n.type === 'file') files.set(n.path, n);
      if (n.children) walk(n.children);
    }
  };
  walk(wiki.getTree());

  const entry = files.get('topics/phenomena/reward-flat.md');
  assert.equal(entry?.cover, saved.assetRelPath);
  assert.equal(entry?.term, '过拟合训练集（overfitting）');
  const bare = files.get('topics/phenomena/no-picture.md');
  assert.equal(bare?.cover, undefined);
  assert.equal(bare?.term, undefined);
});

test('every save is committed (nothing is left uncommitted in the wiki)', () => {
  const status = execFileSync('git', ['-C', wiki.wikiDir, 'status', '--porcelain'], {
    encoding: 'utf-8',
  });
  assert.equal(status.trim(), '');
});
