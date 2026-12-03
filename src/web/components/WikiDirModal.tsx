import React, { useState } from 'react';
import {
  ArrowUp,
  Check,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Save,
  X,
} from 'lucide-react';
import { api, isApiError } from '../api';
import type { TreeNode, WikiStats } from '../types';

interface WikiDirModalProps {
  currentDir: string;
  onChanged: (payload: {
    wikiDir: string;
    migrated: boolean;
    syncedSkills: string[];
    tree: TreeNode[];
    stats: WikiStats;
    slugMap: Record<string, string>;
  }) => void;
  onClose: () => void;
}

interface DirBrowserData {
  currentPath: string;
  parentPath: string | null;
  roots: Array<{ label: string; path: string }>;
  entries: Array<{ name: string; path: string }>;
}

export const WikiDirModal: React.FC<WikiDirModalProps> = ({
  currentDir,
  onChanged,
  onClose,
}) => {
  const [dirInput, setDirInput] = useState(currentDir);
  const [migrateExisting, setMigrateExisting] = useState(true);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Built-in in-page folder browser fallback (used when native OS dialog is unavailable, e.g. Agent/isolated desktop)
  const [showBrowser, setShowBrowser] = useState(false);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [browserData, setBrowserData] = useState<DirBrowserData | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  const loadBrowserDir = async (targetPath?: string) => {
    setBrowserLoading(true);
    setBrowserError(null);
    try {
      const data = await api.listDirs(targetPath);
      setBrowserData(data);
    } catch (err) {
      setBrowserError((err as Error).message);
    } finally {
      setBrowserLoading(false);
    }
  };

  const openInPageBrowser = async () => {
    setShowBrowser(true);
    setCreatingFolder(false);
    setNewFolderName('');
    await loadBrowserDir(dirInput.trim() || currentDir);
  };

  const handleBrowse = async () => {
    setPicking(true);
    setError(null);
    try {
      const res = await api.pickFolder();
      if (!res.supported) {
        await openInPageBrowser();
        return;
      }
      if (!res.cancelled && res.path) {
        setDirInput(res.path);
      }
    } catch {
      // Fallback gracefully to built-in folder browser if native picker fails
      await openInPageBrowser();
    } finally {
      setPicking(false);
    }
  };

  const handleCreateFolder = async () => {
    if (!browserData) return;
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setBrowserError(null);
    try {
      const created = await api.createDir(browserData.currentPath, trimmed);
      setCreatingFolder(false);
      setNewFolderName('');
      await loadBrowserDir(created.path);
    } catch (err) {
      setBrowserError((err as Error).message);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = dirInput.trim();
    if (!trimmed) {
      setError('请输入有效的文件夹路径');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const params = { wikiDir: trimmed, migrateExisting, syncSkills: true };
      let res;
      try {
        res = await api.changeWikiDir(params);
      } catch (err) {
        // The folder already has content and is not an MDTool wiki. Every save commits
        // everything in the wiki folder to Git, so make the user confirm that explicitly.
        if (!isApiError(err, 'non_empty_dir')) throw err;
        const ok = window.confirm(
          `${err.message}。\n\n继续的话，MDTool 会在该目录初始化知识库，并且之后每次保存都会把这个目录里的所有文件一起提交到 Git。\n\n建议改为在其中新建一个空的子文件夹。仍要使用这个目录吗？`,
        );
        if (!ok) return;
        res = await api.changeWikiDir({ ...params, confirmNonEmpty: true });
      }
      onChanged(res);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-box"
        style={{ maxWidth: showBrowser ? 620 : 540, transition: 'max-width 0.15s ease' }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <span>自定义本地知识库存放位置</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            支持将知识库放到任意本地目录或网盘同步文件夹（Windows 如 <code>D:\notes\ai-wiki</code>，macOS 如{' '}
            <code>~/Documents/ai-wiki</code> 或 iCloud 目录）。切换后立即生效，无需重启服务。
          </div>

          <div>
            <label style={{ display: 'block', fontSize: 12.5, marginBottom: 6, fontWeight: 600 }}>
              知识库目录路径
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                value={dirInput}
                onChange={(e) => setDirInput(e.target.value)}
                placeholder="D:\notes\ai-wiki 或 ~/Documents/ai-wiki"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
              <button
                type="button"
                className="btn"
                disabled={picking || saving}
                onClick={handleBrowse}
                title="选择本地目录（自动适配原生弹窗或网页内置目录浏览器）"
              >
                <FolderOpen size={14} />
                <span>{picking ? '打开中...' : '浏览...'}</span>
              </button>
            </div>
          </div>

          {showBrowser && (
            <div
              style={{
                border: '1px solid var(--border-strong)',
                borderRadius: 10,
                background: 'var(--bg-sidebar)',
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <div
                style={{
                  padding: '8px 10px',
                  borderBottom: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  background: 'var(--bg-subtle)',
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                  选择本地文件夹
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!browserData?.parentPath || browserLoading}
                    onClick={() => browserData?.parentPath && loadBrowserDir(browserData.parentPath)}
                    title="返回上级目录"
                  >
                    <ArrowUp size={13} />
                    <span>上级</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!browserData || browserLoading}
                    onClick={() => {
                      setCreatingFolder((v) => !v);
                      setNewFolderName('');
                      setBrowserError(null);
                    }}
                    title="在当前目录下新建文件夹"
                  >
                    <FolderPlus size={13} />
                    <span>新建</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setShowBrowser(false)}
                    title="收起目录浏览器"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>

              {browserData && browserData.roots.length > 0 && (
                <div
                  style={{
                    padding: '7px 10px',
                    borderBottom: '1px solid var(--border)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 6,
                    background: 'var(--bg-app)',
                  }}
                >
                  {browserData.roots.map((root) => {
                    const isActive =
                      browserData.currentPath.toLowerCase() === root.path.toLowerCase();
                    return (
                      <button
                        key={root.path}
                        type="button"
                        onClick={() => loadBrowserDir(root.path)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '3px 8px',
                          borderRadius: 6,
                          fontSize: 12,
                          cursor: 'pointer',
                          border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border)'}`,
                          background: isActive ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                          color: isActive ? 'var(--accent)' : 'var(--text-secondary)',
                          fontWeight: isActive ? 600 : 400,
                        }}
                      >
                        <HardDrive size={11} />
                        <span>{root.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div
                style={{
                  padding: '6px 10px',
                  borderBottom: '1px solid var(--border)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  background: 'var(--bg-app)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
                title={browserData?.currentPath || ''}
              >
                {browserData?.currentPath || '正在读取目录...'}
              </div>

              {creatingFolder && (
                <div
                  style={{
                    padding: '8px 10px',
                    borderBottom: '1px solid var(--border)',
                    display: 'flex',
                    gap: 6,
                    background: 'var(--accent-soft)',
                  }}
                >
                  <input
                    className="input"
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCreateFolder();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setCreatingFolder(false);
                      }
                    }}
                    placeholder="输入新文件夹名称（如 ai-wiki）"
                    style={{ fontSize: 12.5, padding: '5px 8px' }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!newFolderName.trim()}
                    onClick={handleCreateFolder}
                  >
                    创建
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setCreatingFolder(false)}
                  >
                    取消
                  </button>
                </div>
              )}

              {browserError && (
                <div
                  style={{
                    padding: '6px 10px',
                    fontSize: 12,
                    color: 'var(--danger)',
                    background: 'var(--danger-soft)',
                    borderBottom: '1px solid var(--border)',
                  }}
                >
                  {browserError}
                </div>
              )}

              <div
                style={{
                  maxHeight: 210,
                  minHeight: 110,
                  overflowY: 'auto',
                  padding: 6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                {browserLoading ? (
                  <div style={{ padding: 18, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>
                    正在加载目录...
                  </div>
                ) : browserData && browserData.entries.length > 0 ? (
                  browserData.entries.map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => loadBrowserDir(entry.path)}
                      className="tree-item"
                      style={{
                        width: '100%',
                        border: 'none',
                        background: 'transparent',
                        textAlign: 'left',
                        padding: '6px 8px',
                      }}
                    >
                      <Folder size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                      <span className="tree-item-label" style={{ fontSize: 13 }}>
                        {entry.name}
                      </span>
                    </button>
                  ))
                ) : (
                  <div style={{ padding: 18, textAlign: 'center', fontSize: 12.5, color: 'var(--text-muted)' }}>
                    当前目录下没有子文件夹，可直接选择此目录或点击上方「新建」
                  </div>
                )}
              </div>

              <div
                style={{
                  padding: '8px 10px',
                  borderTop: '1px solid var(--border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  background: 'var(--bg-subtle)',
                }}
              >
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  点击文件夹进入，确认后点击右侧按钮选中
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!browserData || browserLoading}
                  onClick={() => {
                    if (browserData) {
                      setDirInput(browserData.currentPath);
                      setShowBrowser(false);
                    }
                  }}
                >
                  <Check size={13} />
                  <span>选择此目录</span>
                </button>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={migrateExisting}
                onChange={(e) => setMigrateExisting(e.target.checked)}
              />
              <span>
                将当前目录的笔记与图片<strong>复制到新位置</strong>（保留旧目录不删除）
              </span>
            </label>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingLeft: 22 }}>
              切换后会自动更新 Antigravity / Claude Code / Codex 的 <code>/wiki</code> 写入位置，无需重启服务。
            </div>
          </div>

          {error && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 8,
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
                fontSize: 12.5,
              }}
            >
              {error}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Save size={14} />
            <span>{saving ? '正在切换并同步...' : '确认切换位置'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
