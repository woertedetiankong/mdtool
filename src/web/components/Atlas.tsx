import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LineChart, Plus, Search, X } from 'lucide-react';
import { api } from '../api';
import type { TreeNode, WikiDocument } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';

/** Where `/wiki 现象` files its entries; the tag covers entries kept anywhere else. */
export const PHENOMENA_DIR = 'topics/phenomena/';
const PHENOMENON_TAG = 'phenomenon';
const OPEN_TAG = 'open';
const SYMPTOM_PREFIXES = ['症状/', 'symptom/'];

export function isPhenomenon(node: TreeNode): boolean {
  if (node.type !== 'file') return false;
  return (
    node.path.startsWith(PHENOMENA_DIR) ||
    (node.tags ?? []).some((t) => t.toLowerCase() === PHENOMENON_TAG)
  );
}

export function collectPhenomena(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (isPhenomenon(n)) out.push(n);
    if (n.children) out.push(...collectPhenomena(n.children));
  }
  return out;
}

/** The symptom an entry is filed under: its `症状/…` (or `symptom/…`) tag without the prefix. */
function symptomOf(node: TreeNode): string | null {
  for (const tag of node.tags ?? []) {
    const prefix = SYMPTOM_PREFIXES.find((p) => tag.toLowerCase().startsWith(p));
    if (prefix && tag.length > prefix.length) return tag.slice(prefix.length);
  }
  return null;
}

function isOpen(node: TreeNode): boolean {
  return (node.tags ?? []).some((t) => t.toLowerCase() === OPEN_TAG);
}

type StatusFilter = 'all' | 'fixed' | 'open';

interface AtlasProps {
  tree: TreeNode[];
  theme: 'light' | 'dark';
  slugMap: Record<string, string>;
  assetVersion: number;
  /** Open a note in the reading view. */
  onOpenDoc: (path: string) => void;
  onNewPhenomenon: () => void;
}

export const Atlas: React.FC<AtlasProps> = ({
  tree,
  theme,
  slugMap,
  assetVersion,
  onOpenDoc,
  onNewPhenomenon,
}) => {
  const entries = useMemo(() => collectPhenomena(tree), [tree]);
  const [query, setQuery] = useState('');
  const [symptom, setSymptom] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>('all');
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<WikiDocument | null>(null);
  const loadSeq = useRef(0);

  const symptoms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) {
      const s = symptomOf(e);
      if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'));
  }, [entries]);

  const openCount = useMemo(() => entries.filter(isOpen).length, [entries]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      if (symptom && symptomOf(e) !== symptom) return false;
      if (status === 'open' && !isOpen(e)) return false;
      if (status === 'fixed' && isOpen(e)) return false;
      if (!q) return true;
      const haystack = [e.title, e.term, e.description, ...(e.tags ?? [])]
        .filter(Boolean)
        .join('\n')
        .toLowerCase();
      return q.split(/\s+/).every((word) => haystack.includes(word));
    });
  }, [entries, query, symptom, status]);

  // A filter that no longer matches anything (its last entry was retagged) falls back to "all"
  useEffect(() => {
    if (symptom && !symptoms.some(([s]) => s === symptom)) setSymptom(null);
  }, [symptom, symptoms]);

  // The side panel follows the selection, and refreshes when the wiki changes on disk
  useEffect(() => {
    if (!selectedPath) {
      setPreview(null);
      return;
    }
    if (!entries.some((e) => e.path === selectedPath)) {
      setSelectedPath(null);
      return;
    }
    const seq = ++loadSeq.current;
    api
      .getDocument(selectedPath)
      .then((doc) => {
        if (seq === loadSeq.current) setPreview(doc);
      })
      .catch(() => {
        if (seq === loadSeq.current) setPreview(null);
      });
  }, [selectedPath, entries, assetVersion]);

  const filtered = Boolean(query.trim()) || symptom !== null || status !== 'all';
  const clearFilters = () => {
    setQuery('');
    setSymptom(null);
    setStatus('all');
  };

  return (
    <main className="atlas">
      <div className="atlas-head">
        <h1>训练现象</h1>
        <label className="atlas-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            aria-label="按症状搜索"
            placeholder="你看到了什么？比如：奖励不涨、原地抖动"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button className="btn btn-primary" onClick={onNewPhenomenon}>
          <Plus size={14} />
          <span>记一条现象</span>
        </button>
      </div>

      {entries.length === 0 ? (
        <div className="atlas-empty">
          <span>
            这里还没有训练现象。训练出了问题并修好之后，在 AI 对话里输入 <code>/wiki 现象</code>
            ，或者点「记一条现象」自己写，第一条就会出现在这里。
          </span>
        </div>
      ) : (
        <div className="atlas-body">
          <nav className="atlas-filters" aria-label="筛选训练现象">
            <div className="atlas-filter-group">
              <div className="atlas-filter-title">按症状</div>
              <button
                className={`atlas-filter ${symptom === null ? 'active' : ''}`}
                aria-pressed={symptom === null}
                onClick={() => setSymptom(null)}
              >
                <span>全部</span>
                <span className="count">{entries.length}</span>
              </button>
              {symptoms.map(([name, count]) => (
                <button
                  key={name}
                  className={`atlas-filter ${symptom === name ? 'active' : ''}`}
                  aria-pressed={symptom === name}
                  onClick={() => setSymptom(symptom === name ? null : name)}
                >
                  <span>{name}</span>
                  <span className="count">{count}</span>
                </button>
              ))}
            </div>
            <div className="atlas-filter-group">
              <div className="atlas-filter-title">按状态</div>
              <button
                className={`atlas-filter ${status === 'fixed' ? 'active' : ''}`}
                aria-pressed={status === 'fixed'}
                onClick={() => setStatus(status === 'fixed' ? 'all' : 'fixed')}
              >
                <span>已修复</span>
                <span className="count">{entries.length - openCount}</span>
              </button>
              <button
                className={`atlas-filter ${status === 'open' ? 'active' : ''}`}
                aria-pressed={status === 'open'}
                onClick={() => setStatus(status === 'open' ? 'all' : 'open')}
              >
                <span>未修复</span>
                <span className="count">{openCount}</span>
              </button>
            </div>
          </nav>

          {visible.length === 0 ? (
            <div className="atlas-empty">
              <span>没有符合这些条件的条目。</span>
              {filtered && (
                <button className="btn" onClick={clearFilters}>
                  清除筛选
                </button>
              )}
            </div>
          ) : (
            <div className="atlas-grid">
              {visible.map((e) => {
                const open = isOpen(e);
                const coverUrl = e.cover
                  ? `/wiki-assets/${e.cover.split('/').map(encodeURIComponent).join('/')}?v=${assetVersion}`
                  : null;
                return (
                  <button
                    key={e.path}
                    className={`atlas-plate ${open ? 'is-open' : ''} ${
                      selectedPath === e.path ? 'is-selected' : ''
                    }`}
                    aria-pressed={selectedPath === e.path}
                    title="单击在右侧预览，双击打开全文"
                    onClick={() => setSelectedPath(e.path)}
                    onDoubleClick={() => onOpenDoc(e.path)}
                  >
                    <span className={`atlas-thumb ${coverUrl ? 'has-img' : ''}`}>
                      {coverUrl ? (
                        <img src={coverUrl} alt="" loading="lazy" />
                      ) : (
                        <LineChart size={30} strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </span>
                    <span className="atlas-plate-text">
                      <strong>{e.title}</strong>
                      <span className="atlas-term">{e.term || '名字未记录'}</span>
                      <span className="atlas-status">{open ? '未修复' : '已修复'}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {selectedPath && preview && preview.path === selectedPath && (
            <aside className="atlas-drawer" aria-label="选中的条目">
              <div className="atlas-drawer-bar">
                <button className="btn btn-primary" onClick={() => onOpenDoc(preview.path)}>
                  打开全文
                </button>
                <button
                  className="btn btn-ghost btn-sm"
                  aria-label="关闭预览"
                  onClick={() => setSelectedPath(null)}
                >
                  <X size={16} />
                </button>
              </div>
              <MarkdownRenderer
                content={preview.content}
                docPath={preview.path}
                theme={theme}
                slugMap={slugMap}
                backlinks={preview.backlinks}
                assetVersion={assetVersion}
                onNavigateDoc={onOpenDoc}
              />
            </aside>
          )}
        </div>
      )}
    </main>
  );
};
