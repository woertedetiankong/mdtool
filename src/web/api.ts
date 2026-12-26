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
import {
  PACK_LIMITS,
  formatBytes,
  type ExportPlan,
  type PackSaveResult,
  type PackSummary,
} from '../shared/notePack';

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

async function toApiError(res: Response): Promise<ApiError> {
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
  return new ApiError(msg, res.status, code, details);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

/** File name from a Content-Disposition header (`filename*=UTF-8''…` preferred). */
function dispositionFileName(header: string | null, fallback: string): string {
  const star = header?.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // fall through
    }
  }
  return header?.match(/filename="([^"]+)"/i)?.[1] || fallback;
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

  /**
   * Store a picture or film for a note. The file goes up as it is; the commit comes with the note
   * that shows it. With `coverOf`, it becomes the cover of a film stored before.
   */
  uploadFile(
    topicSlug: string,
    name: string,
    data: Blob,
    options: { coverOf?: string } = {},
  ): Promise<{ assetRelPath: string; url: string }> {
    const query = new URLSearchParams({ topic: topicSlug, name, ...options });
    return request(`/api/assets/file?${query.toString()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: data,
    });
  },

  /** Put the example cards that ship with MDTool into the current wiki. */
  addStarterCards(): Promise<{
    added: Array<{ slug: string; path: string; claim: string }>;
    tree: TreeNode[];
    stats: WikiStats;
    slugMap: Record<string, string>;
  }> {
    return request('/api/cards/starter', { method: 'POST' });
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

  /** What sharing `path` (plus the linked notes in `withRefs`) would put into the file. */
  sharePlan(path: string, withRefs: string[]): Promise<ExportPlan> {
    return request('/api/share/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, with: withRefs }),
    });
  },

  /** Build the .mdpack file; the server remembers `from` as the signature for next time. */
  async shareExport(path: string, withRefs: string[], from: string): Promise<{ blob: Blob; fileName: string }> {
    const res = await fetch('/api/share/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, with: withRefs, from }),
    });
    if (!res.ok) throw await toApiError(res);
    const fileName = dispositionFileName(res.headers.get('Content-Disposition'), 'note.mdpack');
    return { blob: await res.blob(), fileName };
  },

  /** Send a received .mdpack to the server, which checks it and holds it outside the wiki. */
  async importPack(file: File): Promise<PackSummary> {
    if (file.size > PACK_LIMITS.maxPackBytes) {
      throw new ApiError(`分享文件过大（上限 ${formatBytes(PACK_LIMITS.maxPackBytes)}）`, 413, 'pack_too_large');
    }
    return request('/api/share/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await file.text(),
    });
  },

  savePack(
    id: string,
    keepBoth: boolean,
  ): Promise<PackSaveResult & { tree: TreeNode[]; stats: WikiStats; slugMap: Record<string, string> }> {
    return request(`/api/share/inbox/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepBoth }),
    });
  },

  discardPack(id: string): Promise<{ ok: boolean }> {
    return request(`/api/share/inbox/${encodeURIComponent(id)}`, { method: 'DELETE' });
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

/** Address of a file in the wiki. `version` lets the browser keep it until the file changes. */
export function assetUrl(assetRelPath: string, version?: string | number): string {
  const url = `/wiki-assets/${assetRelPath.split('/').map(encodeURIComponent).join('/')}`;
  return version ? `${url}?v=${version}` : url;
}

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
