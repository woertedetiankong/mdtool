export interface DocFrontmatter {
  name?: string;
  description?: string;
  tags?: string[];
  updated?: string;
  source?: string;
}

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
  children?: TreeNode[];
}

export interface BacklinkItem {
  path: string;
  slug: string;
  title: string;
}

export interface WikiStats {
  totalDocs: number;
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
