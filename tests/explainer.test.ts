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

test('installing the skill fills in its folder and copies the explainer template beside it', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-skill-'));
  try {
    const destFile = path.join(home, 'agent', 'skills', 'wiki', 'SKILL.md');
    const installed = installWikiSkill('/tmp/some-wiki', false, [
      { label: 'test agent', destFile, alwaysInstall: true, detectDir: home },
      { label: 'absent agent', destFile: path.join(home, 'no', 'SKILL.md'), alwaysInstall: false, detectDir: path.join(home, 'missing') },
    ]);
    assert.equal(installed.length, 1);
    const skill = fs.readFileSync(destFile, 'utf-8');
    assert.doesNotMatch(skill, /\{\{(WIKI_DIR|SKILL_DIR)\}\}/);
    assert.ok(skill.includes('/tmp/some-wiki'));
    assert.ok(skill.includes(`${path.dirname(destFile).replace(/\\/g, '/')}/explainer-template.html`));
    assert.equal(
      fs.readFileSync(path.join(path.dirname(destFile), 'explainer-template.html'), 'utf-8'),
      fs.readFileSync(path.join(path.dirname(findSkillTemplatePath()), 'explainer-template.html'), 'utf-8'),
    );
    assert.equal(fs.existsSync(path.join(home, 'no')), false);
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
  const ctx: Record<string, unknown> = new Proxy({}, { get: (target: Record<string, unknown>, key: string) => (key in target ? target[key] : () => undefined), set: (target: Record<string, unknown>, key: string, value) => ((target[key] = value), true) });
  const sandbox = vm.createContext({ Math, console });
  vm.runInContext(scripts[0], sandbox);
  vm.runInContext(scripts[1], sandbox);
  const { ids, sceneIds, problems } = JSON.parse(vm.runInContext(
    `(() => {
      const ids = PAGE.sections.flatMap((s) => s.entries.map((e) => e.id)), problems = [];
      const g = kit(__ctx);
      for (const [id, scene] of Object.entries(SCENES)) {
        if (!(scene.D > 0) || !(scene.still >= 0 && scene.still <= scene.D)) problems.push(id + ': D or still');
        if (!scene.wide && (!Array.isArray(scene.labels) || scene.labels.length !== 2)) problems.push(id + ': labels');
        for (let t = 0; t <= scene.D; t += 0.05) for (const on of scene.wide ? [undefined] : [false, true]) scene.draw(g, t, on);
      }
      return JSON.stringify({ ids, sceneIds: Object.keys(SCENES), problems });
    })()`,
    Object.assign(sandbox, { __ctx: ctx }),
  ) as string) as { ids: string[]; sceneIds: string[]; problems: string[] };
  assert.deepEqual(problems, []);
  assert.deepEqual([...ids].sort(), [...sceneIds].sort());
});
