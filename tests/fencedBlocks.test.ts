import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractOriginMermaidMap,
  findFencedBlocks,
  replaceMermaidBlock,
  replaceSvgBlock,
  restoreMermaidFromWhiteboard,
  updateMermaidWithWhiteboard,
} from '../src/web/utils/fencedBlocks.ts';

const F = '```';

test('replaces only the targeted mermaid block', () => {
  const md = `# T\n\n${F}mermaid\ngraph TD\nA-->B\n${F}\n\ntext\n\n${F}mermaid\ngraph LR\nC-->D\n${F}\n`;
  const out = replaceMermaidBlock(md, 1, 'graph LR\nX-->Y');
  assert.equal(out, `# T\n\n${F}mermaid\ngraph TD\nA-->B\n${F}\n\ntext\n\n${F}mermaid\ngraph LR\nX-->Y\n${F}\n`);
});

test('a mermaid example nested inside a longer fence is not a diagram', () => {
  const md = `${F}${F}markdown\n${F}mermaid\ngraph TD\nDOC-->EXAMPLE\n${F}\n${F}${F}\n\n${F}mermaid\ngraph TD\nREAL-->ONE\n${F}\n`;
  const blocks = findFencedBlocks(md).filter((b) => b.lang === 'mermaid');
  assert.equal(blocks.length, 1);
  const out = replaceMermaidBlock(md, 0, 'graph TD\nNEW-->ONE');
  assert.ok(out.includes('DOC-->EXAMPLE'), 'the documentation example must stay');
  assert.ok(out.includes('NEW-->ONE') && !out.includes('REAL-->ONE'));
});

test('tilde fences and "$" in replacement text', () => {
  const md = `~~~mermaid\ngraph TD\nA-->B\n~~~\n`;
  const out = replaceMermaidBlock(md, 0, 'graph TD\nA["cost $& $1 $$"]-->B');
  assert.equal(out, `~~~mermaid\ngraph TD\nA["cost $& $1 $$"]-->B\n~~~\n`);
});

test('blocks inside lists and blockquotes keep their prefix', () => {
  const md = `- item\n\n  ${F}mermaid\n  graph TD\n  A-->B\n  ${F}\n\n> ${F}svg\n> <svg></svg>\n> ${F}\n`;
  const out = replaceMermaidBlock(md, 0, 'graph TD\nX-->Y\nY-->Z');
  assert.ok(out.includes(`  ${F}mermaid\n  graph TD\n  X-->Y\n  Y-->Z\n  ${F}\n`));
  const out2 = replaceSvgBlock(md, 0, '<svg><rect/></svg>');
  assert.ok(out2.includes(`> ${F}svg\n> <svg><rect/></svg>\n> ${F}\n`));
});

test('refuses to edit when the block on disk is not the one the user saw', () => {
  const md = `${F}mermaid\ngraph TD\nA-->B\n${F}\n\n${F}mermaid\ngraph TD\nC-->D\n${F}\n`;
  // index is stale (a block was inserted above) but the code still identifies it
  const out = replaceMermaidBlock(md, 0, 'graph TD\nC-->Z', 'graph TD\nC-->D');
  assert.ok(out.includes('A-->B') && out.includes('C-->Z') && !out.includes('C-->D'));
  assert.throws(() => replaceMermaidBlock(md, 0, 'x', 'graph TD\nGONE-->GONE'), /未能在源文件中定位/);
  assert.throws(() => replaceMermaidBlock(md, 5, 'x'), /未能在源文件中定位/);
});

test('whiteboard replace + restore round-trips the original diagram', () => {
  const original = 'graph TD\nA["price $1 & $&"]-->B';
  const md = `intro\n\n${F}mermaid\n${original}\n${F}\n\noutro\n`;
  const img = '![Excalidraw 白板图](../assets/锁/diagram-abc.excalidraw.svg)';
  const replaced = updateMermaidWithWhiteboard(md, 0, img, true, original);
  assert.ok(!replaced.includes(`${F}mermaid`));
  const map = extractOriginMermaidMap(replaced);
  assert.deepEqual(map, { '../assets/锁/diagram-abc.excalidraw.svg': original });
  const restored = restoreMermaidFromWhiteboard(replaced, '../assets/锁/diagram-abc.excalidraw.svg', original);
  assert.equal(restored, md);
});

test('whiteboard append keeps the mermaid block', () => {
  const md = `${F}mermaid\ngraph TD\nA-->B\n${F}\nafter\n`;
  const out = updateMermaidWithWhiteboard(md, 0, '![x](a.excalidraw.svg)', false);
  assert.equal(out, `${F}mermaid\ngraph TD\nA-->B\n${F}\n\n![x](a.excalidraw.svg)\nafter\n`);
});

test('CRLF documents', () => {
  const md = `${F}mermaid\r\ngraph TD\r\nA-->B\r\n${F}\r\nafter\r\n`;
  const out = replaceMermaidBlock(md, 0, 'graph TD\nX-->Y', 'graph TD\nA-->B');
  assert.ok(out.startsWith(`${F}mermaid\r\ngraph TD\nX-->Y\n${F}\r\nafter`));
});

test('whiteboard restore inside a blockquote or list keeps the prefix on every line', () => {
  const original = 'graph TD\nA-->B\n\nB-->C';
  const img = '![Excalidraw 白板图](a.excalidraw.svg)';
  for (const prefix of ['> ', '  ', '> > ']) {
    const quoted = original
      .split('\n')
      .map((l) => `${prefix}${l}`)
      .join('\n');
    const md = `intro\n\n${prefix}${F}mermaid\n${quoted}\n${prefix}${F}\n\nafter\n`;
    const replaced = updateMermaidWithWhiteboard(md, 0, img, true, original);
    assert.ok(replaced.includes(`${prefix}${img}\n`), replaced);
    const restored = restoreMermaidFromWhiteboard(replaced, 'a.excalidraw.svg', original);
    assert.equal(restored, md, `prefix ${JSON.stringify(prefix)}`);
    // the restored block is found again as the same diagram, so "after" stays outside the fence
    const blocks = findFencedBlocks(restored).filter((b) => b.lang === 'mermaid');
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].body, original);
    assert.ok(blocks[0].closed);
  }
});
