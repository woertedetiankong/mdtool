import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import {
  ASSET_CSP,
  EXPLAINER_CSP,
  assetCsp,
  explainerScene,
  isExplainerPath,
} from '../src/shared/explainer.ts';
import { findSkillTemplatePath, installWikiSkill } from '../src/server/skillService.ts';

test('an explainer is recognised by its file name only', () => {
  assert.equal(isExplainerPath('../../assets/agent-memory/explainer.html#salience'), true);
  assert.equal(isExplainerPath('/wiki-assets/assets/x/terms.explainer.html?v=3'), true);
  assert.equal(isExplainerPath('assets\\x\\Explainer.HTML'), true);
  assert.equal(isExplainerPath('assets/x/page.html'), false);
  assert.equal(isExplainerPath('assets/x/explainer.html.png'), false);
  assert.equal(isExplainerPath('assets/x/curves.svg#explainer.html'), false);
});

test('the scene a note asks for comes from the fragment', () => {
  assert.equal(explainerScene('a/explainer.html#salience'), 'salience');
  assert.equal(explainerScene('a/explainer.html#learning-loop&theme=dark'), 'learning-loop');
  assert.equal(explainerScene('a/explainer.html'), '');
  assert.equal(explainerScene('a/explainer.html#<script>'), '');
});

test('only an explainer file may run script, and never with the network or the app origin', () => {
  assert.equal(assetCsp('/assets/x/curves.svg'), ASSET_CSP);
  assert.equal(assetCsp('/assets/x/page.html'), ASSET_CSP);
  assert.equal(assetCsp('/assets/x/explainer.html'), EXPLAINER_CSP);
  assert.equal(assetCsp('/assets/%E5%9B%BE%E8%A7%A3/terms.explainer.html'), EXPLAINER_CSP);
  // Decided on the file that would be served, after decoding: neither of these is an explainer.
  assert.equal(assetCsp('/assets/x/evil.svg%23explainer.html'), ASSET_CSP);
  assert.equal(assetCsp('/assets/x/explainer.html%2Fevil.svg'), ASSET_CSP);
  assert.equal(assetCsp('/assets/x/%E0%A4%A'), ASSET_CSP);

  assert.match(EXPLAINER_CSP, /^sandbox allow-scripts;/);
  assert.doesNotMatch(EXPLAINER_CSP, /allow-same-origin|allow-top-navigation|allow-popups|allow-forms/);
  assert.match(EXPLAINER_CSP, /default-src 'none'/);
  assert.doesNotMatch(EXPLAINER_CSP, /connect-src|https?:/);
  assert.match(ASSET_CSP, /^sandbox;/);
});

test('installing the skill fills in its pages and copies the files they name beside them', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-skill-'));
  try {
    const dir = path.join(home, 'agent', 'skills', 'wiki');
    const installed = installWikiSkill('/tmp/some-wiki', false, [
      { label: 'test agent', destFile: path.join(dir, 'SKILL.md'), alwaysInstall: true, detectDir: home },
      { label: 'absent agent', destFile: path.join(home, 'no', 'SKILL.md'), alwaysInstall: false, detectDir: path.join(home, 'missing') },
    ]);
    assert.equal(installed.length, 1);
    assert.equal(fs.existsSync(path.join(home, 'no')), false);

    const here = `${dir.replace(/\\/g, '/')}/`;
    /** The files of the skill's own folder that one of its pages sends the reader to. */
    const named = (page: string) => {
      const text = fs.readFileSync(path.join(dir, page), 'utf-8');
      assert.doesNotMatch(text, /\{\{[A-Z_]+\}\}/, page);
      return new Set(text.split(here).slice(1).map((rest) => rest.match(/^[\w.-]*\w/)?.[0]));
    };
    assert.deepEqual([...named('SKILL.md')].sort(), ['explainer.md', 'film-stage.html', 'long-note.md']);
    assert.deepEqual([...named('explainer.md')].sort(), ['explainer-template.html', 'long-note.md']);
    assert.deepEqual([...named('long-note.md')].sort(), ['SKILL.md', 'explainer.md']);
    const source = path.dirname(findSkillTemplatePath());
    for (const name of ['film-stage.html', 'explainer-template.html']) {
      assert.equal(fs.readFileSync(path.join(dir, name), 'utf-8'), fs.readFileSync(path.join(source, name), 'utf-8'));
    }

    const skill = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf-8');
    assert.ok(skill.includes('/tmp/some-wiki'));
    const examples = skill.match(/`([^`]+)\/\*\/film\.js`/)?.[1];
    assert.ok(examples && fs.existsSync(path.join(examples, 'one-card-one-idea', 'film.js')), 'the example scripts are where the skill says');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the explainer template is self-contained and its example scenes draw at every moment', () => {
  const html = fs.readFileSync(path.join(path.dirname(findSkillTemplatePath()), 'explainer-template.html'), 'utf-8');
  // Nothing may be fetched: the file is served with the network off and must open offline.
  assert.doesNotMatch(html, /<(script|link|img|iframe)[^>]*\s(src|href)=/i);
  assert.doesNotMatch(html, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|document\.cookie/);

  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 3);
  assert.ok(scripts[1].includes('EDIT FROM HERE') && scripts[1].includes('EDIT UP TO HERE'));

  // Run the drawing helpers and the editable block against a canvas that accepts every call.
  const ctx: Record<string, unknown> = new Proxy(
    { measureText: (s: string) => ({ width: String(s).length * 8 }) } as Record<string, unknown>,
    { get: (target: Record<string, unknown>, key: string) => (key in target ? target[key] : () => undefined), set: (target: Record<string, unknown>, key: string, value) => ((target[key] = value), true) },
  );
  const sandbox = vm.createContext({ Math, console });
  vm.runInContext(scripts[0], sandbox);
  vm.runInContext(scripts[1], sandbox);
  const { ids, sceneIds, problems } = JSON.parse(vm.runInContext(
    `(() => {
      ctx = __ctx;
      const ids = PAGE.sections.flatMap((s) => s.entries.map((e) => e.id)), problems = [];
      for (const [id, scene] of Object.entries(SCENES)) {
        if (!(scene.D > 0) || !(scene.still >= 0 && scene.still <= scene.D)) problems.push(id + ': D or still');
        if (scene.labels && (!Array.isArray(scene.labels) || scene.labels.length !== 2)) problems.push(id + ': labels');
        for (let t = 0; t <= scene.D; t += 0.05) for (const on of scene.labels ? [false, true] : [undefined]) scene.draw(t, on);
      }
      if (MAP) for (let k = 0; k <= 1; k += 0.25) for (const small of [false, true]) MAP.draw({}, { small, t: k });
      return JSON.stringify({ ids, sceneIds: Object.keys(SCENES), problems });
    })()`,
    Object.assign(sandbox, { __ctx: ctx }),
  ) as string) as { ids: string[]; sceneIds: string[]; problems: string[] };
  assert.deepEqual(problems, []);
  assert.deepEqual([...ids].sort(), [...sceneIds].sort());

  // The helpers that make something move rather than appear.
  const moved = JSON.parse(vm.runInContext(
    `JSON.stringify({
      corner: spot([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 0.75),
      ends: [spot([{ x: 2, y: 3 }, { x: 8, y: 3 }], -1), spot([{ x: 2, y: 3 }, { x: 8, y: 3 }], 2)],
      phases: [cyc(0.5, 2), cyc(2.5, 2), cyc(1, 2, 3), cyc(4, 2, 3)],
      token: [token([{ x: 0, y: 0 }, { x: 10, y: 0 }], 0), token([{ x: 0, y: 0 }, { x: 10, y: 0 }], 0.5), token([{ x: 0, y: 0 }, { x: 10, y: 0 }], 1), token([{ x: 0, y: 0 }, { x: 10, y: 0 }], 1, { keep: true })],
    })`,
    sandbox,
  ) as string);
  assert.deepEqual(moved.corner, { x: 10, y: 5 });
  assert.deepEqual(moved.ends, [{ x: 2, y: 3 }, { x: 8, y: 3 }]);
  assert.deepEqual(moved.phases, [0.25, 0.25, 0, 0.5]);
  assert.deepEqual(moved.token, [null, { x: 5, y: 0 }, null, { x: 10, y: 0 }]);

  // A lane scene is draw(t, on): no helper may share that name, or the lane could not call it.
  assert.equal(vm.runInContext("typeof on", sandbox), "undefined");
  // A stamp lands from larger down to its size and never under it, so size-13 text stays size 13.
  const smallest = vm.runInContext(
    `(() => { const seen = []; ctx.scale = (k) => seen.push(k); for (let k = 0.05; k <= 1.0001; k += 0.05) stamp("x", 0, 0, k, { size: 13 }); return Math.min(...seen); })()`,
    sandbox,
  ) as number;
  assert.ok(smallest >= 1, `stamp drawn at scale ${smallest}`);
});
