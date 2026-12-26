import { CARDS_DIR, CARD_TAG, type CardInfo, type CardMedia } from '../../shared/card';
import { assetUrl } from '../api';
import type { TreeNode } from '../types';

export interface CardNode extends TreeNode {
  card: CardInfo;
}

export function collectCards(nodes: TreeNode[]): CardNode[] {
  return nodes.flatMap((n) => [...(n.card ? [n as CardNode] : []), ...collectCards(n.children ?? [])]);
}

/** What every note is called, by path. */
export function titlesOf(nodes: TreeNode[]): Record<string, string> {
  return Object.assign({}, ...nodes.map((n) => (n.type === 'file' ? { [n.path]: n.title } : titlesOf(n.children ?? []))));
}

/** The tree without its cards (and without folders that held nothing else): the long notes. */
export function withoutCards(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap((n) => {
    if (n.type === 'file') return n.card ? [] : [n];
    const children = withoutCards(n.children ?? []);
    return children.length > 0 ? [{ ...n, children }] : [];
  });
}

const ORIGIN_LINE = /^[^\w\n]*(?:出处|来源|source|origin|from)[^\w\n]{0,3}[：:](.*)$/gim;

/**
 * Notes that cards were made from, by slug: the ones a card's back names as where it comes from
 * (`出处：[[slug]]`). A card that only mentions a note was not made from it.
 */
export function splitSlugs(cards: CardNode[]): Set<string> {
  const origins = cards.flatMap(({ card }) => [...card.back.matchAll(ORIGIN_LINE)].map((m) => m[1]));
  return new Set(origins.flatMap((text) => [...text.matchAll(/\[\[([^\]|\n]+)/g)].map((m) => m[1].trim())));
}

/** Tags worth filtering by: the ones that say what a card is about, most used first. */
export function countTags(cards: CardNode[]): Array<[tag: string, count: number]> {
  const counts = new Map<string, number>();
  for (const tag of cards.flatMap((c) => c.tags ?? [])) {
    if (tag.toLowerCase() !== CARD_TAG) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
}

/** One place on the wall: a card, or a run of cards that belong together. */
export interface WallItem {
  key: string;
  set?: string;
  cards: CardNode[];
}

const newestFirst = (a: CardNode, b: CardNode) =>
  (b.card.updated ?? '').localeCompare(a.card.updated ?? '') || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');

/** The wall, newest first. A set stands where its newest card would, in the order it gives. */
export function buildWall(cards: CardNode[]): WallItem[] {
  const items = new Map<string, WallItem>();
  for (const card of [...cards].sort(newestFirst)) {
    const set = card.card.set;
    const key = set ? `set:${set}` : card.path;
    const item = items.get(key);
    if (item) item.cards.push(card);
    else items.set(key, { key, set, cards: [card] });
  }
  for (const item of items.values()) {
    item.cards.sort((a, b) => (a.card.order ?? Infinity) - (b.card.order ?? Infinity) || a.path.localeCompare(b.path));
  }
  return [...items.values()];
}

/** The address of a card, so that a reload or a shared tab comes back to it. */
export function cardHash(path: string): string {
  const id = (path.startsWith(CARDS_DIR) ? path.slice(CARDS_DIR.length) : path).replace(/\.md$/i, '');
  return `#/card/${id.split('/').map(encodeURIComponent).join('/')}`;
}

/** The card an address names, if there is one. */
export function cardFromHash(hash: string, cards: CardNode[]): CardNode | undefined {
  const raw = hash.match(/^#\/card\/(.+)$/)?.[1];
  if (!raw) return undefined;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // keep the text as it stands
  }
  return cards.find((c) => c.path === `${CARDS_DIR}${id}.md`) ?? cards.find((c) => c.path === `${id}.md`);
}

const isRemote = (path: string) => /^https?:/i.test(path);

export function mediaUrl(media: CardMedia): string {
  return isRemote(media.path) ? media.path : assetUrl(media.path, media.version);
}

/** The still picture of a card: the image itself, or the film's cover when it has one. */
export function stillUrl(media: CardMedia): string | undefined {
  if (media.kind === 'image') return mediaUrl(media);
  return media.poster && assetUrl(media.poster, media.version);
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
