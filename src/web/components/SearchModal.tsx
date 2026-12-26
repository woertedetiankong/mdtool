import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, Search, Tag, X } from 'lucide-react';
import { api } from '../api';
import type { SearchResult } from '../types';
import { stillUrl, type CardNode } from '../utils/cards';

interface SearchModalProps {
  initialTag?: string;
  /** Every card: a result that is one shows its picture and set. */
  cards: CardNode[];
  onSelect: (path: string) => void;
  onClose: () => void;
}

/** A line of Markdown as one would read it. The server may have cut it in the middle of a link. */
const plain = (line: string) =>
  line
    .replace(/!\[([^\]]*)(\]\([^)]*\)?)?/g, '画面：$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, slug: string, label?: string) => label || slug)
    .replace(/\[([^\]]+)\]\([^)]*\)?/g, '$1')
    .replace(/^[#>*\-\s]+/, '')
    .replace(/\*\*|`/g, '');

/** The lines of a result worth showing: not the title and description again. */
function snippetsOf(item: SearchResult): SearchResult['matches'] {
  return item.matches
    .filter((m) => !/^(name|description|tags|updated|source|set|order|by|link)\s*:/.test(m.snippet))
    .map((m) => ({ ...m, snippet: plain(m.snippet) }))
    .filter((m) => m.snippet && m.snippet !== item.title)
    .slice(0, 2);
}

export const SearchModal: React.FC<SearchModalProps> = ({
  initialTag,
  cards,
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
                : '搜标题、报错信息、代码片段，多个词用空格隔开'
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
              会搜到所有卡片（包括背面）和长笔记
            </div>
          ) : loading ? (
            <div style={{ padding: '20px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
              正在搜索...
            </div>
          ) : results.length === 0 ? (
            <div style={{ padding: '24px 8px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13.5 }}>
              没有找到。换个说法，或者少写几个词试试。
            </div>
          ) : (
            results.map((item, idx) => {
              const card = cards.find((c) => c.path === item.path)?.card;
              const still = card?.media && stillUrl(card.media);
              return (
                <div
                  key={item.path}
                  className={`search-result-item ${card ? 'is-card' : ''} ${idx === selectedIdx ? 'selected' : ''}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    onSelect(item.path);
                    onClose();
                  }}
                >
                  {card && <span className="search-thumb">{still && <img src={still} alt="" loading="lazy" />}</span>}
                  <div className="search-result-text">
                    <div className="search-result-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {!card && <FileText size={14} />}
                      <span>{item.title}</span>
                      {item.hasConflict && (
                        <span className="conflict-badge" title="包含待裁决 CONFLICT">
                          <AlertTriangle size={12} />
                        </span>
                      )}
                    </div>
                    {!card && <div className="search-result-path">{item.path}</div>}
                    {card?.set && <div className="search-result-set">{card.set}</div>}
                    {item.description && (
                      <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                        {item.description}
                      </div>
                    )}
                    {snippetsOf(item).map((m) => (
                      <div key={m.line} className="search-snippet">
                        {m.snippet}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
