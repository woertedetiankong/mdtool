import React, { useMemo, useState } from 'react';
import { AlertTriangle, FileText, Image as ImageIcon, Inbox, Link2, Loader2, X } from 'lucide-react';
import { api } from '../api';
import { CARDS_DIR } from '../../shared/card';
import { UNSIGNED, formatBytes, type PackSaveResult, type PackSummary } from '../../shared/notePack';
import type { TreeNode, WikiStats } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';

type SaveResponse = PackSaveResult & { tree: TreeNode[]; stats: WikiStats; slugMap: Record<string, string> };

interface ImportPackDialogProps {
  summary: PackSummary;
  theme: 'light' | 'dark';
  /** The receiver's own [[slug]] map, so links render as they will once saved. */
  slugMap: Record<string, string>;
  onSaved: (result: SaveResponse) => void;
  /** Closed without saving (the staged copy has been deleted). */
  onDiscarded: () => void;
  onNotify: (msg: string) => void;
}

const ASSET_STATUS: Record<PackSummary['assets'][number]['status'], string> = {
  new: '新文件',
  same: '知识库里已有相同文件，直接复用',
  renamed: '同名文件内容不同，另存为新名字',
};

function formatExportedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}

/**
 * Preview of a received note pack, held outside the wiki until the receiver decides.
 * The notes are rendered exactly as they will look once saved (provenance included), with their
 * images and animations served from the holding folder.
 */
export const ImportPackDialog: React.FC<ImportPackDialogProps> = ({
  summary,
  theme,
  slugMap,
  onSaved,
  onDiscarded,
  onNotify,
}) => {
  const [active, setActive] = useState(0);
  const [keepBoth, setKeepBoth] = useState(false);
  const [busy, setBusy] = useState<'save' | 'discard' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clashes = summary.notes.filter((n) => n.clash);
  const onlyCards = summary.notes.every((n) => n.path.startsWith(CARDS_DIR));
  const note = summary.notes[active] ?? summary.notes[0];
  const assetBase = `/inbox-assets/${summary.id}/`;

  // Links between the received notes switch the preview; links to the receiver's own notes
  // resolve as they will after saving.
  const previewSlugMap = useMemo(() => {
    const map: Record<string, string> = { ...slugMap };
    for (const n of summary.notes) {
      const stem = n.savePath.split('/').pop()!.replace(/\.md$/i, '').toLowerCase();
      map[stem] = n.path;
      map[n.path.replace(/\.md$/i, '').toLowerCase()] = n.path;
    }
    return map;
  }, [slugMap, summary.notes]);

  const navigate = (target: string) => {
    const idx = summary.notes.findIndex((n) => n.path === target);
    if (idx >= 0) setActive(idx);
    else onNotify('这条链接指向你知识库里的笔记，先保存或关闭预览再打开');
  };

  const discard = async () => {
    if (!summary.id) return;
    setBusy('discard');
    try {
      await api.discardPack(summary.id);
      onDiscarded();
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };

  const save = async () => {
    if (!summary.id) return;
    setBusy('save');
    setError(null);
    try {
      onSaved(await api.savePack(summary.id, keepBoth));
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box modal-wide import-dialog" role="dialog" aria-label="收到的分享">
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Inbox size={15} />
            收到的分享 · 还没有存进知识库
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy !== null}
            onClick={() => void discard()}
            title="关闭并丢弃这份分享（不保存）"
          >
            <X size={16} />
          </button>
        </div>

        <div className="import-layout">
          <aside className="import-summary">
            <div className="import-from">
              <div className="share-section-title">署名</div>
              <div className="import-from-name">{summary.from || UNSIGNED}</div>
              <div className="share-muted">由发送者自己填写，未经核实 · 导出于 {formatExportedAt(summary.exportedAt)}</div>
            </div>

            <section className="share-section">
              <div className="share-section-title">
                <FileText size={13} />
                <span>{onlyCards ? `卡片 ${summary.notes.length} 张` : `笔记 ${summary.notes.length} 篇`}</span>
              </div>
              {summary.notes.map((n, i) => (
                <button
                  key={n.path}
                  type="button"
                  className={`import-note-btn ${i === active ? 'active' : ''}`}
                  onClick={() => setActive(i)}
                >
                  <span className="share-row-main">
                    <span>{n.title}</span>
                    <span className="share-path">{n.path}</span>
                  </span>
                  <span className="share-size">{formatBytes(n.size)}</span>
                  {n.clash && <AlertTriangle size={13} style={{ color: 'var(--warning)', flexShrink: 0 }} />}
                </button>
              ))}
            </section>

            {summary.assets.length > 0 && (
              <section className="share-section">
                <div className="share-section-title">
                  <ImageIcon size={13} />
                  <span>图片、视频和动画 {summary.assets.length} 个</span>
                </div>
                <ul className="share-list">
                  {summary.assets.map((a) => (
                    <li key={a.path}>
                      <span className="share-row-main">
                        <span className="share-path">{a.path}</span>
                        <span className="share-muted">
                          {ASSET_STATUS[a.status]}
                          {a.status === 'renamed' ? `：${a.savePath}` : ''}
                        </span>
                      </span>
                      <span className="share-size">{formatBytes(a.size)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {summary.linksNotIncluded.length > 0 && (
              <section className="share-section">
                <div className="share-section-title">
                  <Link2 size={13} />
                  <span>链接到但没有包含的笔记</span>
                </div>
                <ul className="share-list">
                  {summary.linksNotIncluded.map((l) => (
                    <li key={l.ref}>
                      <span className="share-row-main">
                        <span>[[{l.ref}]]</span>
                        <span className="share-path">
                          {l.localPath ? `会指向你自己的 ${l.localPath}` : '保存后是断开的链接'}
                        </span>
                      </span>
                      <span className="share-tag">未包含</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {summary.missingAssets.length > 0 && (
              <section className="share-section">
                {summary.missingAssets.map((ref) => (
                  <div key={ref} className="share-warning">
                    <AlertTriangle size={13} />
                    <span>引用了 {ref}，但包里没有这个文件</span>
                  </div>
                ))}
              </section>
            )}

            <div className="share-total">共 {formatBytes(summary.totalBytes)}</div>
          </aside>

          <main className="import-preview">
            {summary.notes.length > 1 && (
              <div className="import-tabs">
                {summary.notes.map((n, i) => (
                  <button
                    key={n.path}
                    type="button"
                    className={`import-tab ${i === active ? 'active' : ''}`}
                    onClick={() => setActive(i)}
                  >
                    {n.title}
                  </button>
                ))}
              </div>
            )}
            <div className="article-container">
              <MarkdownRenderer
                key={note.path}
                content={note.content}
                docPath={note.path}
                theme={theme}
                slugMap={previewSlugMap}
                assetBase={assetBase}
                receivedFrom={{ from: summary.from, preview: true }}
                onNavigateDoc={navigate}
              />
            </div>
          </main>
        </div>

        <div className="modal-footer import-footer">
          <div className="import-footer-info">
            {clashes.length > 0 ? (
              <label className="import-clash">
                <input type="checkbox" checked={keepBoth} onChange={(e) => setKeepBoth(e.target.checked)} />
                <span>
                  知识库里已有同名笔记（
                  {clashes.map((n) => n.clash!.path).join('、')}
                  ）。保留两份：收到的笔记另存为 {clashes.map((n) => n.savePath).join('、')}，原有笔记不变
                </span>
              </label>
            ) : (
              <span className="share-muted">保存前不会写入知识库；选「不保存」会删除暂存的副本。</span>
            )}
            {error && <div className="share-error">{error}</div>}
          </div>
          <button type="button" className="btn" disabled={busy !== null} onClick={() => void discard()}>
            {busy === 'discard' && <Loader2 size={14} className="spin" />}
            <span>不保存</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null || (clashes.length > 0 && !keepBoth)}
            onClick={() => void save()}
            title={clashes.length > 0 && !keepBoth ? '有同名笔记：勾选「保留两份」后才能保存' : undefined}
          >
            {busy === 'save' && <Loader2 size={14} className="spin" />}
            <span>保存到知识库</span>
          </button>
        </div>
      </div>
    </div>
  );
};
