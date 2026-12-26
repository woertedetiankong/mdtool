import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, Film, GalleryVerticalEnd, Image as ImageIcon, Link2, Loader2, Share2, X } from 'lucide-react';
import { api } from '../api';
import { isVideoPath } from '../../shared/media';
import { PACK_LIMITS, formatBytes, type ExportPlan } from '../../shared/notePack';

interface ShareDialogProps {
  docPath: string;
  /** Set when it is a card; with the rest of its set, which can go along as one. */
  card?: { set?: string; mates: string[] };
  onClose: () => void;
  onNotify: (msg: string) => void;
}

/** Save a Blob under `fileName` through the browser's download. */
function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Share one note as a `.mdpack` file. Shows exactly what goes in (notes, assets, sizes), lets
 * the sender add the notes it links to (all unchecked at first), lists the links that stay out,
 * and asks for a signature, remembered for next time.
 */
export const ShareDialog: React.FC<ShareDialogProps> = ({ docPath, card, onClose, onNotify }) => {
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [withPaths, setWithPaths] = useState<string[]>([]);
  const [signature, setSignature] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signatureLoaded = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .sharePlan(docPath, withPaths)
      .then((next) => {
        if (cancelled) return;
        setPlan(next);
        setError(null);
        if (!signatureLoaded.current) {
          setSignature(next.signature);
          signatureLoaded.current = true;
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docPath, withPaths]);

  const toggleLinked = (path: string) => {
    setWithPaths((prev) => (prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]));
  };

  const mates = card?.mates ?? [];
  const wholeSet = mates.length > 0 && mates.every((p) => withPaths.includes(p));
  const toggleSet = () => {
    setWithPaths((prev) => [...prev.filter((p) => !mates.includes(p)), ...(wholeSet ? [] : mates)]);
  };
  const linkedNotes = (plan?.linkedNotes ?? []).filter((l) => !mates.includes(l.path));

  const handleExport = async () => {
    if (!plan) return;
    setExporting(true);
    try {
      const { blob, fileName } = await api.shareExport(docPath, withPaths, signature);
      downloadBlob(blob, fileName);
      onNotify(`已生成分享文件 ${fileName}，可以通过聊天或邮件发给对方`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const leftOutLocal = new Map(
    (plan?.linkedNotes ?? []).filter((l) => !l.included).map((l) => [l.ref, l] as const),
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box share-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Share2 size={15} />
            {card ? '分享这张卡片' : '分享这篇笔记'}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body share-body">
          {!plan && loading && <div className="share-muted">正在整理要分享的内容…</div>}
          {error && <div className="share-error">{error}</div>}

          {plan && (
            <>
              <p className="share-lead">
                「{plan.note.title}」会被做成一个 <code>.mdpack</code> 文件，你可以通过聊天或邮件发给同样在用
                MDTool 的人；对方先预览，再决定是否存进自己的知识库。
              </p>

              {mates.length > 0 && (
                <section className="share-section">
                  <label className="share-check-row">
                    <input type="checkbox" checked={wholeSet} disabled={loading || exporting} onChange={toggleSet} />
                    <GalleryVerticalEnd size={14} style={{ flexShrink: 0 }} />
                    <span className="share-row-main">
                      <span>
                        带上整个卡组「{card?.set}」，另外 {mates.length} 张
                      </span>
                    </span>
                  </label>
                </section>
              )}

              {linkedNotes.length > 0 && (
                <section className="share-section">
                  <div className="share-section-title">
                    <Link2 size={13} />
                    <span>{card ? '这张卡片' : '这篇笔记'}链接到的笔记（勾选的才会一起带上）</span>
                  </div>
                  {linkedNotes.map((l) => (
                    <label key={l.path} className="share-check-row">
                      <input
                        type="checkbox"
                        checked={withPaths.includes(l.path)}
                        disabled={loading || exporting}
                        onChange={() => toggleLinked(l.path)}
                      />
                      <span className="share-row-main">
                        <span>{l.title}</span>
                        <span className="share-path">{l.path}</span>
                      </span>
                      <span className="share-size">{formatBytes(l.size)}</span>
                    </label>
                  ))}
                </section>
              )}

              <section className="share-section">
                <div className="share-section-title">
                  <FileText size={13} />
                  <span>文件里会有</span>
                </div>
                <ul className="share-list">
                  {plan.notes.map((n) => (
                    <li key={n.path}>
                      <span className="share-row-main">
                        <span>{n.title}</span>
                        <span className="share-path">{n.path}</span>
                      </span>
                      <span className="share-size">{formatBytes(n.size)}</span>
                    </li>
                  ))}
                  {plan.assets.map((a) => (
                    <li key={a.path}>
                      <span className="share-row-main">
                        <span className="share-path" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {isVideoPath(a.path) ? <Film size={12} /> : <ImageIcon size={12} />}
                          {a.path}
                        </span>
                      </span>
                      <span className="share-size">{formatBytes(a.size)}</span>
                    </li>
                  ))}
                </ul>
                <div className="share-total">
                  合计 {formatBytes(plan.totalBytes)}（上限 {formatBytes(PACK_LIMITS.maxPackBytes)}）· 文件名{' '}
                  <code>{plan.fileName}</code>
                </div>
                <div className="share-muted">
                  只有上面列出的{card ? '卡片' : '笔记'}和它们用到的图片、视频、动画；不含你的电脑路径、Git 用户名或邮箱，也不含知识库里的其他内容。
                </div>
              </section>

              {plan.linksNotIncluded.length > 0 && (
                <section className="share-section">
                  <div className="share-section-title">
                    <Link2 size={13} />
                    <span>不会包含（对方那里这些链接会是断开的，除非他也有同名笔记）</span>
                  </div>
                  <ul className="share-list">
                    {plan.linksNotIncluded.map((ref) => (
                      <li key={ref}>
                        <span className="share-row-main">
                          <span>[[{ref}]]</span>
                          <span className="share-path">
                            {leftOutLocal.get(ref)?.path ?? '你的知识库里也没有这篇'}
                          </span>
                        </span>
                        <span className="share-tag">未包含</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {(plan.missingAssets.length > 0 || plan.warnings.length > 0 || plan.problem) && (
                <section className="share-section">
                  {plan.problem && <div className="share-error">{plan.problem}</div>}
                  {plan.missingAssets.map((m) => (
                    <div key={`${m.note}:${m.ref}`} className="share-warning">
                      <AlertTriangle size={13} />
                      <span>
                        {m.note} 引用的 <code>{m.ref}</code> 不会带上：{m.reason}
                      </span>
                    </div>
                  ))}
                  {plan.warnings.map((w) => (
                    <div key={w} className="share-warning">
                      <AlertTriangle size={13} />
                      <span>{w}</span>
                    </div>
                  ))}
                </section>
              )}

              <section className="share-section">
                <label className="dream-label" htmlFor="share-signature">
                  署名（对方会看到；会记住，下次自动填好；可以留空）
                </label>
                <input
                  id="share-signature"
                  className="input"
                  maxLength={PACK_LIMITS.maxSignatureLength}
                  placeholder="例如：小王"
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                />
              </section>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!plan || loading || exporting || Boolean(plan?.problem)}
            onClick={() => void handleExport()}
          >
            {exporting || loading ? <Loader2 size={14} className="spin" /> : <Share2 size={14} />}
            <span>{exporting ? '正在生成…' : '生成分享文件'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
