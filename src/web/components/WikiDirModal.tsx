import React, { useState } from 'react';
import { FolderOpen, Save, X } from 'lucide-react';
import { api } from '../api';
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

  const handleBrowse = async () => {
    setPicking(true);
    setError(null);
    try {
      const res = await api.pickFolder();
      if (!res.supported) {
        setError('当前系统未检测到图形文件夹选择器，请直接在上方输入框填写或粘贴目录路径');
        return;
      }
      if (!res.cancelled && res.path) {
        setDirInput(res.path);
      }
    } catch (err) {
      setError(`打开系统文件夹选择器失败：${(err as Error).message}`);
    } finally {
      setPicking(false);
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
      const res = await api.changeWikiDir({
        wikiDir: trimmed,
        migrateExisting,
        syncSkills: true,
      });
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
        style={{ maxWidth: 540 }}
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
                title="调用 Windows / macOS 原生文件夹选择弹窗"
              >
                <FolderOpen size={14} />
                <span>{picking ? '等待选择...' : '浏览...'}</span>
              </button>
            </div>
          </div>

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
