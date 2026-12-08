import type {
  DreamMergeItem,
  DreamProposal,
  DreamStatus,
  DreamUpdateItem,
  GitCommitSummary,
  SearchResult,
  TreeNode,
  WikiDocument,
  WikiStats,
} from './types';

/** API failure carrying the HTTP status and the server's machine-readable `code`. */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(err: unknown, code?: string): err is ApiError {
  return err instanceof ApiError && (code === undefined || err.code === code);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    let code: string | undefined;
    let details: Record<string, unknown> = {};
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (data.error) msg = data.error;
      code = data.code;
      details = data as Record<string, unknown>;
    } catch {
      // ignore json parse failure
    }
    throw new ApiError(msg, res.status, code, details);
  }
  return (await res.json()) as T;
}

export const api = {
  getTree(): Promise<{ tree: TreeNode[]; stats: WikiStats; slugMap: Record<string, string> }> {
    return request('/api/tree');
  },

  getDocument(path: string): Promise<WikiDocument> {
    return request(`/api/file?path=${encodeURIComponent(path)}`);
  },

  /**
   * Save a document.
   * - `createOnly`: fail (code `already_exists`) instead of replacing an existing note.
   * - `baseVersion`: the `version` this edit started from; the save fails (code
   *   `version_conflict`) if the file changed on disk since.
   */
  saveDocument(
    path: string,
    content: string,
    commitMessage?: string,
    options: { createOnly?: boolean; baseVersion?: string } = {},
  ): Promise<{ doc: WikiDocument; committed: boolean; hash?: string }> {
    return request('/api/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, commitMessage, ...options }),
    });
  },

  deleteDocument(path: string): Promise<{ ok: boolean }> {
    return request(`/api/file?path=${encodeURIComponent(path)}`, {
      method: 'DELETE',
    });
  },

  search(q: string, tag?: string): Promise<{ results: SearchResult[] }> {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (tag) params.set('tag', tag);
    return request(`/api/search?${params.toString()}`);
  },

  uploadAsset(
    topicSlug: string,
    filename: string,
    data: string,
  ): Promise<{ assetRelPath: string; url: string }> {
    return request('/api/assets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topicSlug, filename, data }),
    });
  },

  saveExcalidrawSvg(params: {
    topicSlug: string;
    svgText: string;
    filename?: string;
    overwritePath?: string;
  }): Promise<{ assetRelPath: string; url: string }> {
    return request('/api/assets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        topicSlug: params.topicSlug,
        filename: params.filename || 'whiteboard.excalidraw.svg',
        textContent: params.svgText,
        overwritePath: params.overwritePath,
      }),
    });
  },

  getGitHistory(path?: string, limit = 30): Promise<{ commits: GitCommitSummary[] }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (path) params.set('path', path);
    return request(`/api/git/history?${params.toString()}`);
  },

  getGitDiff(hash: string, path?: string): Promise<{ hash: string; diff: string }> {
    const params = new URLSearchParams({ hash });
    if (path) params.set('path', path);
    return request(`/api/git/diff?${params.toString()}`);
  },

  restoreFile(hash: string, path: string): Promise<{ ok: boolean; doc: WikiDocument }> {
    return request('/api/git/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hash, path }),
    });
  },

  pickFolder(): Promise<{ supported: boolean; cancelled: boolean; path?: string; reason?: string }> {
    return request('/api/settings/pick-folder', { method: 'POST' });
  },

  listDirs(dirPath?: string): Promise<{
    currentPath: string;
    parentPath: string | null;
    roots: Array<{ label: string; path: string }>;
    entries: Array<{ name: string; path: string }>;
  }> {
    const query = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
    return request(`/api/settings/list-dirs${query}`);
  },

  createDir(parentPath: string, name: string): Promise<{ path: string }> {
    return request('/api/settings/mkdir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parentPath, name }),
    });
  },

  changeWikiDir(params: {
    wikiDir: string;
    migrateExisting: boolean;
    syncSkills: boolean;
    /** Set after the user confirmed using a non-empty folder that is not an MDTool wiki. */
    confirmNonEmpty?: boolean;
  }): Promise<{
    wikiDir: string;
    migrated: boolean;
    syncedSkills: string[];
    tree: TreeNode[];
    stats: WikiStats;
    slugMap: Record<string, string>;
  }> {
    return request('/api/settings/wiki-dir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },

  getDreamStatus(): Promise<DreamStatus> {
    return request('/api/dream/status');
  },

  saveDreamConfig(params: {
    provider?: 'openai' | 'anthropic';
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }): Promise<DreamStatus> {
    return request('/api/dream/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },

  previewDream(params: {
    provider?: 'openai' | 'anthropic';
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }): Promise<DreamProposal> {
    return request('/api/dream/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },

  applyDream(params: {
    merges: DreamMergeItem[];
    updates: DreamUpdateItem[];
    newIndexContent?: string;
    summary?: string;
  }): Promise<{
    appliedMerges: number;
    appliedUpdates: number;
    updatedIndex: boolean;
    repointedLinks: number;
    repointedFiles: number;
    commitHash?: string;
    dreamStatus: DreamStatus;
    tree: TreeNode[];
    stats: WikiStats;
    slugMap: Record<string, string>;
  }> {
    return request('/api/dream/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },
};

/**
 * Resolve a relative asset/link path inside a markdown doc (e.g. "../assets/a/b.png" in "topics/foo.md")
 * into a POSIX path relative to the wiki root (e.g. "assets/a/b.png").
 */
export function resolveWikiRelativePath(currentDocPath: string, targetPath: string): string {
  if (/^(https?:|data:|mailto:|#)/i.test(targetPath)) {
    return targetPath;
  }
  const cleanTarget = targetPath.replace(/\\/g, '/').split('#')[0].split('?')[0];
  if (cleanTarget.startsWith('/')) {
    return cleanTarget.replace(/^\/+/, '');
  }
  const baseParts = currentDocPath.replace(/\\/g, '/').split('/');
  baseParts.pop(); // remove filename
  for (const seg of cleanTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return baseParts.join('/');
}

/**
 * Build relative path from a markdown doc to an asset path (e.g. "topics/a/b.md" -> "../../assets/...")
 */
export function relativePathToAsset(currentDocPath: string, assetRelPath: string): string {
  const depth = currentDocPath.replace(/\\/g, '/').split('/').length - 1;
  const prefix = depth > 0 ? '../'.repeat(depth) : './';
  return `${prefix}${assetRelPath.replace(/^\/+/, '')}`;
}
