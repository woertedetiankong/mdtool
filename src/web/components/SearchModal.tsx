import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, Search, Tag, X } from 'lucide-react';
import { api } from '../api';
import type { SearchResult } from '../types';

interface SearchModalProps {
  initialTag?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  initialTag,
  onSelect,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState(initialTag || '');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    const tag = activeTag.trim();
    if (!q && !tag) {
      setResults([]);
      setSelectedIdx(0);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.search(q, tag || undefined);
        if (!cancelled) {
          setResults(res.results);
          setSelectedIdx(0);
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 100);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, activeTag]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && results[selectedIdx]) {
      e.preventDefault();
      onSelect(results[selectedIdx].path);
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="search-input-wrap">
          <Search size={18} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          {activeTag && (
            <span className="fm-tag" style={{ flexShrink: 0, gap: 5 }}>
              <Tag size={11} />
              <span>{activeTag}</span>
              <button
                type="button"
                onClick={() => setActiveTag('')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  color: 'inherit',
                }}
                title="清除标签筛选"
              >
                <X size={11} />
              </button>
            </span>
          )}
          <input
            ref={inputRef}
            className="search-input"
            placeholder={
              activeTag
                ? `在标签 #${activeTag} 中继续输入关键词...`
                : '输入关键字搜索标题、报错信息、代码片段（支持空格多词）...'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ maxHeight: 440 }}>
          {!query.trim() && !activeTag ? (
            <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
              输入关键词即可毫秒级检索本地所有 Markdown 笔记
            </div>
          ) : loading ? (
            <div style={{ padding: '20px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
              正在搜索...
            </div>
          ) : results.length === 0 ? (
            <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
              未找到匹配的笔记
            </div>
          ) : (
            results.map((item, idx) => (
              <div
                key={item.path}
                className={`search-result-item ${idx === selectedIdx ? 'selected' : ''}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => {
                  onSelect(item.path);
                  onClose();
                }}
              >
                <div className="search-result-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <FileText size={14} />
                  <span>{item.title}</span>
                  {item.hasConflict && (
                    <span className="conflict-badge" title="包含待裁决 CONFLICT">
                      <AlertTriangle size={12} />
                    </span>
                  )}
                </div>
                <div className="search-result-path">{item.path}</div>
                {item.description && (
                  <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                    {item.description}
                  </div>
                )}
                {item.matches.slice(0, 2).map((m, i) => (
                  <div key={i} className="search-snippet">
                    L{m.line}: {m.snippet}
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
