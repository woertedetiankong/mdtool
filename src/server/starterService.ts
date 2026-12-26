/** The example cards that ship with MDTool (the starter/ folder): what a new wiki opens with. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CARDS_DIR, parseCard } from '../shared/card.js';
import { localDateString, parseFrontmatter, setFrontmatter } from '../shared/frontmatter.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** `source` of everything MDTool itself puts into a new wiki. */
export const STARTER_SOURCE = 'MDTool 示例';

/** The card that explains cards: first on the wall, and so last in the index, where new cards are added at the end. */
export const GUIDE_CARD = 'one-card-one-idea';

function findStarterDir(): string {
  const candidates = [path.resolve(__dirname, '../../starter'), path.resolve(__dirname, '../../../starter')];
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, CARDS_DIR)));
  if (!found) throw new Error(`找不到示例卡片，查过：${candidates.join('、')}`);
  return found;
}

export interface StarterCard {
  slug: string;
  path: string;
  claim: string;
}

/**
 * Copy the example cards and their films into a wiki. Nothing is replaced: a card whose name is
 * already used in the wiki stays out, together with its files. Returns the cards that were added.
 */
export function copyStarterCards(wikiDir: string, isTaken: (slug: string) => boolean): StarterCard[] {
  const from = findStarterDir();
  const cards = fs
    .readdirSync(path.join(from, CARDS_DIR))
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const content = fs.readFileSync(path.join(from, CARDS_DIR, name), 'utf-8');
      return { slug: name.slice(0, -3), content, order: parseFrontmatter(content).frontmatter.order ?? 0 };
    })
    .sort((a, b) => a.order - b.order);

  const added: StarterCard[] = [];
  const now = Date.now();
  for (const { slug, content } of cards) {
    const relPath = `${CARDS_DIR}${slug}.md`;
    const target = path.join(wikiDir, relPath);
    if (isTaken(slug) || fs.existsSync(target)) continue;

    const films = path.join(from, 'assets', slug);
    fs.mkdirSync(path.join(wikiDir, 'assets', slug), { recursive: true });
    for (const file of fs.readdirSync(films)) {
      const to = path.join(wikiDir, 'assets', slug, file);
      if (!file.startsWith('.') && !fs.existsSync(to)) fs.copyFileSync(path.join(films, file), to);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, setFrontmatter(content, { updated: localDateString() }), { flag: 'wx' });
    // The wall shows the newest first: keep the order they have here
    const at = new Date(now - added.length * 1000);
    fs.utimesSync(target, at, at);
    added.push({ slug, path: relPath, claim: parseCard(content).claim });
  }
  return added;
}
