/**
 * Cards: what this wiki keeps. One claim as the title, one film or picture, two or three spoken
 * sentences, and a back for whatever is looked up rather than read. Shared by the server, the web
 * client and the CLI, so all of them agree on what a card file holds:
 *
 *   ---
 *   name, description, tags: [card, …], updated, source
 *   set, order      the run of cards this one belongs to, and its place in it (optional)
 *   by, link        whose idea it is, and the page where they said it (optional)
 *   ---
 *
 *   # The claim, as a whole sentence
 *
 *   ![what the film shows](../../assets/<slug>/film.mp4)
 *
 *   Two or three sentences, the way you would say them to a friend.
 *
 *   ---
 *
 *   The back: exact commands, numbers, how to check it, where it comes from.
 */
import { parseFrontmatter, setFrontmatter } from './frontmatter.js';
import { isImagePath, isVideoPath } from './media.js';

export const CARDS_DIR = 'topics/cards/';
export const CARD_TAG = 'card';

/** What every film is made to. The same words stand in SKILL.md and on the film stage. */
export const FILM_BRIEF =
  'Assume the viewer has no context and will only watch the video quickly once. ' +
  "Stick to 2-3 ideas and explain them like you're talking to a friend. " +
  'Save any punchy lines for a few big moments.';

/** A front longer than this no longer reads at a glance (characters; a CJK character counts as two). */
export const FRONT_LIMIT = 320;

/** A card is a note under topics/cards/, or one tagged `card` anywhere else. */
export function isCardNote(path: string, tags: string[] = []): boolean {
  return path.startsWith(CARDS_DIR) || tags.some((t) => t.toLowerCase() === CARD_TAG);
}

export interface CardParts {
  claim: string;
  /** The film or picture, exactly as the note writes it. */
  media?: { src: string; alt: string };
  front: string;
  back: string;
}

export interface CardMedia {
  /** Path from the wiki root, or an http(s) address. */
  path: string;
  kind: 'video' | 'image';
  /** The film's cover, a picture beside it under the same name. */
  poster?: string;
  /** Width over height, when it could be read. */
  ratio?: number;
  alt: string;
  /** Changes when the file does, so a browser can keep what it has already loaded. */
  version?: string;
}

/** What the wall and the reader need to know about a card besides its title and tags. */
export interface CardInfo {
  front: string;
  back: string;
  media?: CardMedia;
  /** The note names a film or picture that is not there (yet). */
  missing?: string;
  set?: string;
  order?: number;
  by?: string;
  link?: string;
  /** `updated` of the note: a day (YYYY-MM-DD). */
  updated?: string;
  /** Set when the card came in a note pack: the sender's signature. */
  sharedFrom?: string;
}

const IMAGE = /!\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/;

/** Take a card file apart. The first `---` below the frontmatter is where the card turns over. */
export function parseCard(content: string): CardParts {
  const lines = parseFrontmatter(content).body.split(/\r?\n/);
  const front: string[] = [];
  let claim = '';
  let media: CardParts['media'];
  let fence = '';
  let turn = lines.length;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = '';
    else if (!fence) {
      const heading = claim ? null : line.match(/^#\s+(.+?)\s*#*$/);
      if (heading) {
        claim = heading[1].trim();
        continue;
      }
      if (/^ {0,3}(?:-\s*){3,}$/.test(line)) {
        turn = i;
        break;
      }
      const image = media ? null : line.match(IMAGE);
      if (image) {
        const src = image[2].replace(/^<|>$/g, '');
        if (isVideoPath(src) || isImagePath(src)) {
          media = { src, alt: image[1].trim() };
          line = line.replace(IMAGE, '').trimEnd();
          if (!line.trim()) continue;
        }
      }
    }
    front.push(line);
  }
  return {
    claim,
    ...(media ? { media } : {}),
    front: front.join('\n').trim(),
    back: lines.slice(turn + 1).join('\n').trim(),
  };
}

/** A card file from its parts, keeping the frontmatter of `base` (the note being edited) as it is. */
export function composeCard(
  parts: CardParts,
  frontmatter: Parameters<typeof setFrontmatter>[1],
  base = '',
): string {
  const bare = base ? base.slice(0, base.length - parseFrontmatter(base).body.length) : '';
  const media = parts.media && `![${parts.media.alt.replace(/[[\]\n]/g, ' ').trim()}](${mediaUrl(parts.media.src)})`;
  const body = [
    `# ${parts.claim.replace(/\s+/g, ' ').trim()}`,
    media,
    parts.front.trim(),
    ...(parts.back.trim() ? ['---', parts.back.trim()] : []),
  ].filter(Boolean);
  return setFrontmatter(`${bare}\n${body.join('\n\n')}\n`, frontmatter);
}

/** Paths with spaces or brackets need the <…> form to stay one link. */
const mediaUrl = (src: string) => (/[\s()]/.test(src) ? `<${src}>` : src);

/** The first sentence of the front as plain text: the card's `description` when nobody wrote one. */
export function firstSentence(front: string, max = 120): string {
  const text = front
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, slug: string, label?: string) => label || slug)
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const sentence = text.match(/^.+?(?:[。！？]|[.!?](?=\s|$))/)?.[0] ?? text;
  return sentence.length > max ? `${sentence.slice(0, max - 1)}…` : sentence;
}

/** How long a front reads, with a CJK character counted as two. */
export function readingLength(text: string): number {
  return Array.from(text.replace(/\s+/g, ' ').trim()).reduce((n, ch) => n + (/[\u2e80-\uffef]/.test(ch) ? 2 : 1), 0);
}

/** File-name stem for a card: its claim, in letters and digits of any script, cut at a word. */
export function cardSlug(claim: string): string {
  const slug = claim
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= 48) return slug || 'card';
  const cut = slug.slice(0, 48);
  return cut.slice(0, Math.max(cut.lastIndexOf('-'), 24)).replace(/-+$/, '');
}

/** What to paste into an AI session to get a film for a card. */
export function filmPrompt(slug: string): string {
  return `/wiki 短片 [[${slug}]]\n\n${FILM_BRIEF}`;
}

/** What to paste into an AI session to turn a long note into cards. */
export function splitPrompt(slug: string): string {
  return `/wiki 拆 [[${slug}]]\n\n${FILM_BRIEF}`;
}

/** Files that can stand on a card. */
export function mediaKind(name: string): CardMedia['kind'] | null {
  return isVideoPath(name) ? 'video' : isImagePath(name) ? 'image' : null;
}
