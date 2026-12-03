import { parseFrontmatter } from '../../shared/frontmatter';
import type { DocFrontmatter } from '../types';

/** Same parser the server uses, so the client and the API never disagree on metadata. */
export function parseFrontmatterClient(markdown: string): {
  frontmatter: DocFrontmatter;
  body: string;
} {
  return parseFrontmatter(markdown);
}

/**
 * Strip HTML comments (such as `<!-- mdtool-origin-mermaid:... -->`) outside fenced code blocks
 * and inline code spans, since ReactMarkdown escapes raw HTML by default instead of hiding comments.
 */
export function stripHtmlComments(markdown: string): string {
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // inside fenced code block
      const inlineParts = seg.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((part, i) => {
          if (i % 2 === 1) return part; // inside inline code
          return part
            .replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n?/gm, '')
            .replace(/<!--[\s\S]*?-->/g, '');
        })
        .join('');
    })
    .join('');
}

/**
 * Convert [[slug]] or [[slug|label]] outside fenced code blocks & inline code into standard markdown links
 * using the `wikilink:` scheme so ReactMarkdown renders them as clickable internal links.
 */
export function preprocessWikiLinks(markdown: string): string {
  // Split by fenced code blocks first so we never touch code
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg; // inside fenced code block
      // Split by inline code spans
      const inlineParts = seg.split(/(`[^`\n]+`)/g);
      return inlineParts
        .map((part, i) => {
          if (i % 2 === 1) return part; // inside inline code
          return part.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, slug: string, label?: string) => {
            const cleanSlug = slug.trim();
            const display = (label || cleanSlug).trim();
            return `[${display}](wikilink:${encodeURIComponent(cleanSlug)})`;
          });
        })
        .join('');
    })
    .join('');
}

export interface TocHeading {
  id: string;
  level: 2 | 3;
  text: string;
}
