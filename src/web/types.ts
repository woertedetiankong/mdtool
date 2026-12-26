import type { CardInfo } from '../shared/card';
import type { DocFrontmatter } from '../shared/frontmatter';

export type { DocFrontmatter };

export interface TreeNode {
  name: string;
  slug?: string;
  title: string;
  description?: string;
  tags?: string[];
  hasConflict?: boolean;
  path: string;
  type: 'file' | 'folder';
  updatedAt?: string;
  /** First local image the note shows, as a path from the wiki root. */
  cover?: string;
  /** What a training-phenomenon entry calls the phenomenon. */
  term?: string;
  /** Set when the note is a card: what its two sides hold. */
  card?: CardInfo;
  children?: TreeNode[];
}

export interface BacklinkItem {
  path: string;
  slug: string;
  title: string;
}

export interface WikiStats {
  totalDocs: number;
  totalCards: number;
  totalAssets: number;
  wikiDir: string;
}

export interface WikiDocument {
  path: string;
  slug: string;
  title: string;
  frontmatter: DocFrontmatter;
  hasConflict: boolean;
  backlinks: BacklinkItem[];
  content: string;
  /** Hash of `content`; sent back as `baseVersion` on save to detect concurrent edits. */
  version: string;
  updatedAt: string;
  size: number;
}

export interface SearchResult {
  path: string;
  slug: string;
  title: string;
  description?: string;
  tags?: string[];
  hasConflict?: boolean;
  score: number;
  matches: Array<{
    line: number;
    snippet: string;
  }>;
}

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  date: string;
  relativeDate: string;
  message: string;
  author: string;
  filesChanged: string[];
}

export type DreamProviderType = 'openai' | 'anthropic';

export interface DreamStatus {
  lastDreamAt: string | null;
  commitsSinceDream: number;
  docsAddedSinceDream: number;
  totalDocs: number;
  shouldRemind: boolean;
  remindReason: string | null;
  apiConfig: {
    provider: DreamProviderType;
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    maskedApiKey: string;
  };
}

export interface DreamMergeItem {
  keepPath: string;
  mergePaths: string[];
  reason: string;
  mergedContent: string;
  /** What the sources hold that the merged text does not (code, images, CONFLICT/history, links). */
  lostContent?: string[];
}

export interface DreamUpdateItem {
  path: string;
  reason: string;
  updatedContent: string;
  /** What the note holds that the updated text does not. */
  lostContent?: string[];
}

export interface DreamConflictItem {
  paths: string[];
  description: string;
}

export interface DreamProposal {
  summary: string;
  merges: DreamMergeItem[];
  updates: DreamUpdateItem[];
  conflictsFound: DreamConflictItem[];
  newIndexContent?: string;
  changes: string[];
  modelUsed: string;
  docsScanned: number;
  docsTotal?: number;
  warnings?: string[];
}
