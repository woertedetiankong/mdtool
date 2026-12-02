import React, { useEffect, useState } from 'react';
import { GitCommitHorizontal, History, RotateCcw, X } from 'lucide-react';
import { api } from '../api';
import type { GitCommitSummary } from '../types';

interface GitHistoryDrawerProps {
  docPath: string;
  onRestored: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const GitHistoryDrawer: React.FC<GitHistoryDrawerProps> = ({
  docPath,
  onRestored,
  onClose,
  onNotify,
}) => {
  const [scope, setScope] = useState<'file' | 'all'>('file');
  const [commits, setCommits] = useState<GitCommitSummary[]>([]);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [diffText, setDiffText] = useState<string>('');
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoadingList(true);
      try {
        const res = await api.getGitHistory(scope === 'file' ? docPath : undefined, 30);
        if (!cancelled) {
          setCommits(res.commits);
          setSelectedHash(res.commits[0]?.hash ?? null);
        }
      } catch {
        if (!cancelled) {
          setCommits([]);
          setSelectedHash(null);
        }
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [docPath, scope]);

  useEffect(() => {
    if (!selectedHash) {
      setDiffText('');
      return;
    }
    let cancelled = false;
    const loadDiff = async () => {
      setLoadingDiff(true);
      try {
        const res = await api.getGitDiff(selectedHash, scope === 'file' ? docPath : undefined);
        if (!cancelled) setDiffText(res.diff || '（此次提交无文本差异）');
      } catch (err) {
        if (!cancelled) setDiffText(`加载 Diff 失败：${(err as Error).message}`);
      } finally {
        if (!cancelled) setLoadingDiff(false);
      }
    };
    void loadDiff();
    return () => {
      cancelled = true;
    };
  }, [selectedHash, scope, docPath]);

  const handleRestore = async () => {
    if (!selectedHash || scope !== 'file') return;
    if (!window.confirm(`确定要将 ${docPath} 回滚到版本 ${selectedHash.slice(0, 7)} 吗？（回滚也会自动提交 Git 历史，随时可撤销）`)) {
      return;
    }
    setRestoring(true);
    try {
      await api.restoreFile(selectedHash, docPath);
      onNotify(`已回滚到版本 ${selectedHash.slice(0, 7)}`);
      onRestored();
      onClose();
    } catch (err) {
      onNotify(`回滚失败：${(err as Error).message}`);
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={16} />
            <span>Git 更新记录与 Diff 对比</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className={`btn btn-sm ${scope === 'file' ? 'btn-primary' : ''}`}
              onClick={() => setScope('file')}
            >
              当前文档
            </button>
            <button
              className={`btn btn-sm ${scope === 'all' ? 'btn-primary' : ''}`}
              onClick={() => setScope('all')}
            >
              全库记录
            </button>
            <button className="btn btn-ghost btn-sm" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          <div className="commit-list">
            {loadingList ? (
              <div style={{ padding: 14, fontSize: 13, color: 'var(--text-muted)' }}>加载提交历史...</div>
            ) : commits.length === 0 ? (
              <div style={{ padding: 14, fontSize: 13, color: 'var(--text-muted)' }}>暂无 Git 提交记录</div>
            ) : (
              commits.map((c) => (
                <div
                  key={c.hash}
                  className={`commit-item ${selectedHash === c.hash ? 'active' : ''}`}
                  onClick={() => setSelectedHash(c.hash)}
                >
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{c.message}</div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 11.5,
                      color: 'var(--text-muted)',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <GitCommitHorizontal size={12} />
                      {c.shortHash}
                    </span>
                    <span>{c.relativeDate}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {scope === 'file' && selectedHash && (
              <div
                style={{
                  padding: '8px 14px',
                  borderBottom: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'var(--bg-subtle)',
                  fontSize: 12.5,
                }}
              >
                <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-secondary)' }}>
                  Commit {selectedHash.slice(0, 7)} · {docPath}
                </span>
                <button
                  className="btn btn-sm"
                  disabled={restoring}
                  onClick={handleRestore}
                >
                  <RotateCcw size={12} />
                  <span>{restoring ? '回滚中...' : '回滚到此版本'}</span>
                </button>
              </div>
            )}

            <div className="diff-viewer" style={{ flex: 1 }}>
              {loadingDiff ? (
                <div style={{ color: 'var(--text-muted)' }}>正在加载 Diff...</div>
              ) : (
                diffText.split(/\r?\n/).map((line, i) => {
                  let cls = '';
                  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) {
                    cls = 'meta';
                  } else if (line.startsWith('@@')) {
                    cls = 'hunk';
                  } else if (line.startsWith('+')) {
                    cls = 'add';
                  } else if (line.startsWith('-')) {
                    cls = 'del';
                  }
                  return (
                    <div key={i} className={`diff-line ${cls}`}>
                      {line || ' '}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
