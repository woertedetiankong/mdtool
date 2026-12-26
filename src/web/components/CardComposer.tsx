import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FlipHorizontal2, ImagePlus, Trash2 } from 'lucide-react';
import {
  CARDS_DIR,
  CARD_TAG,
  FRONT_LIMIT,
  cardSlug,
  composeCard,
  firstSentence,
  mediaKind,
  parseCard,
  readingLength,
  type CardMedia,
} from '../../shared/card';
import { localDateString, parseFrontmatter } from '../../shared/frontmatter';
import { MAX_UPLOAD_BYTES } from '../../shared/media';
import { formatBytes } from '../../shared/notePack';
import { api, isApiError, relativePathToAsset } from '../api';
import type { WikiDocument } from '../types';
import { mediaUrl, stillUrl, type CardNode } from '../utils/cards';
import { groundStyle, readGround, useGround, type Ground } from '../utils/ground';

/** A text field as tall as what is written in it, so that writing a card looks like the card. */
const Lines: React.FC<React.TextareaHTMLAttributes<HTMLTextAreaElement>> = (props) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value, props.className]);
  return <textarea ref={ref} rows={1} {...props} />;
};

/** The frame a film stands on right now, as a JPEG no wider than 1920. */
async function grabFrame(video: HTMLVideoElement): Promise<Blob> {
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    await new Promise((resolve, reject) => {
      video.addEventListener('loadeddata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('浏览器放不了这段视频')), { once: true });
    });
  }
  const scale = Math.min(1, 1920 / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('截不出封面'))), 'image/jpeg', 0.88),
  );
}

/** Why a file cannot become a card's picture, or nothing. */
export function mediaProblem(file: File): string | undefined {
  if (!mediaKind(file.name)) return `放不了这种文件：${file.name}。视频用 mp4、webm、mov，图片用 png、jpg、webp、gif、svg。`;
  if (file.size > MAX_UPLOAD_BYTES) return `${file.name} 有 ${formatBytes(file.size)}，超过了 ${formatBytes(MAX_UPLOAD_BYTES)}，先压缩一下。`;
  return undefined;
}

/**
 * The video or picture a paste brings, or nothing. Text copied from Word or Excel brings a picture
 * of itself along: in a text field, the text is meant. (A file copied in Finder brings its own name.)
 */
export function pastedMedia(target: EventTarget | null, data: DataTransfer | null): File | undefined {
  const file = Array.from(data?.files ?? []).find((f) => mediaKind(f.name));
  const text = data?.getData('text/plain').trim();
  const inField = target instanceof Element && target.closest('input, textarea') !== null;
  return file && text && text !== file.name && inField ? undefined : file;
}

/** What the card shows: what it had, a file picked just now, or nothing. */
type Picture =
  | { from: 'card'; src: string; media?: CardMedia }
  | { from: 'file'; file: File; url: string; kind: CardMedia['kind']; stored?: string };

interface Draft {
  claim: string;
  front: string;
  back: string;
  alt: string;
  set: string;
  order: string;
  tags: string;
  by: string;
  link: string;
}

const EMPTY: Draft = { claim: '', front: '', back: '', alt: '', set: '', order: '', tags: '', by: '', link: '' };

interface CardComposerProps {
  /** The card to change; none for a new one. */
  card?: CardNode;
  /** A video or picture to begin with. */
  file?: File;
  /** Every card in the wiki: the sets and tags to choose from. */
  cards: CardNode[];
  onSaved: (doc: WikiDocument, hash?: string) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onNotify: (message: string) => void;
}

/** Write or change a card in the same room it will be read in. */
export const CardComposer: React.FC<CardComposerProps> = ({
  card,
  file: firstFile,
  cards,
  onSaved,
  onClose,
  onDirtyChange,
  onNotify,
}) => {
  const [base, setBase] = useState<WikiDocument | null>(null);
  const [first, setFirst] = useState<Draft>(EMPTY);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [picture, setPicture] = useState<Picture | null>(null);
  const [pictureChanged, setPictureChanged] = useState(false);
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [saving, setSaving] = useState(false);
  const [over, setOver] = useState(false);
  const [unplayable, setUnplayable] = useState(false);
  const [fresh, setFresh] = useState<{ ground: Ground | null; ratio: number } | null>(null);
  const roomRef = useRef<HTMLFormElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const kept = picture?.from === 'card' ? picture.media : undefined;
  const keptGround = useGround(kept);
  const ground = picture?.from === 'file' ? fresh?.ground : keptGround;
  const ratio = (picture?.from === 'file' ? fresh?.ratio : kept?.ratio) ?? 16 / 9;
  const dirty = pictureChanged || (Object.keys(draft) as Array<keyof Draft>).some((k) => draft[k] !== first[k]);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const take = (next: File) => {
    const problem = mediaProblem(next);
    if (problem) {
      onNotify(problem);
      return;
    }
    setFresh(null);
    setUnplayable(false);
    setPictureChanged(true);
    setPicture({ from: 'file', file: next, url: URL.createObjectURL(next), kind: mediaKind(next.name)! });
  };
  const pickedUrl = picture?.from === 'file' ? picture.url : undefined;
  useEffect(() => () => void (pickedUrl && URL.revokeObjectURL(pickedUrl)), [pickedUrl]);

  // Start from the file on disk, not from the wall: it is what a save will be compared with
  useEffect(() => {
    let gone = false;
    const begin = async () => {
      if (card) {
        const doc = await api.getDocument(card.path);
        if (gone) return;
        const { frontmatter: fm } = parseFrontmatter(doc.content);
        const parts = parseCard(doc.content);
        const loaded: Draft = {
          claim: parts.claim || doc.title,
          front: parts.front,
          back: parts.back,
          alt: parts.media?.alt ?? '',
          set: fm.set ?? '',
          order: fm.order === undefined ? '' : String(fm.order),
          tags: (fm.tags ?? []).filter((t) => t.toLowerCase() !== CARD_TAG).join('，'),
          by: fm.by ?? '',
          link: fm.link ?? '',
        };
        setBase(doc);
        setFirst(loaded);
        setDraft(loaded);
        if (parts.media) setPicture({ from: 'card', src: parts.media.src, media: card.card.media });
      }
      if (firstFile) take(firstFile);
    };
    begin().catch((err: Error) => {
      if (gone) return;
      onNotify(`打不开这张卡片：${err.message}`);
      onClose();
    });
    return () => {
      gone = true;
    };
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pasted = pastedMedia(e.target, e.clipboardData);
      if (!pasted) return;
      e.preventDefault();
      take(pasted);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const setNames = [...new Set(cards.map((c) => c.card.set).filter((s): s is string => Boolean(s)))];
  const nextInSet = (name: string) =>
    Math.max(0, ...cards.filter((c) => c.card.set === name && c.path !== card?.path).map((c) => c.card.order ?? 0)) + 1;
  const tagNames = [...new Set(cards.flatMap((c) => c.tags ?? []))].filter((t) => t.toLowerCase() !== CARD_TAG);

  const field = (name: keyof Draft) => ({
    value: draft[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const { value } = e.target;
      setDraft((d) => ({
        ...d,
        [name]: value,
        // A card joining a set goes to its end until told otherwise
        ...(name === 'set' ? { order: value.trim() ? (value.trim() === first.set ? first.order : String(nextInSet(value.trim()))) : '' } : {}),
      }));
    },
  });

  /** Put the picked file (and a film's cover) into the wiki. A second try does not send the file again. */
  const store = async (topic: string): Promise<string | undefined> => {
    if (!picture) return undefined;
    if (picture.from === 'card') return picture.src;
    let { stored } = picture;
    if (!stored) {
      stored = (await api.uploadFile(topic, picture.file.name, picture.file)).assetRelPath;
      setPicture({ ...picture, stored });
    }
    if (picture.kind === 'video' && videoRef.current) {
      await api.uploadFile('', '', await grabFrame(videoRef.current), { coverOf: stored });
    }
    return relativePathToAsset(card?.path ?? CARDS_DIR, stored);
  };

  const save = async () => {
    if (saving) return;
    const claim = draft.claim.trim();
    if (!claim) {
      onNotify('先写上那一句话：它是这张卡片的标题');
      roomRef.current?.querySelector<HTMLTextAreaElement>('.room-claim')?.focus();
      return;
    }
    if (unplayable) {
      onNotify('浏览器放不了这段视频，换一段再存');
      return;
    }
    setSaving(true);
    videoRef.current?.pause();
    try {
      const stem = card?.slug ?? cardSlug(claim);
      const src = await store(stem);
      const fm = base ? parseFrontmatter(base.content).frontmatter : {};
      const wasDescribed = fm.description && fm.description !== firstSentence(first.front);
      const order = Number(draft.order);
      const link = draft.link.trim();
      const content = (name: string) =>
        composeCard(
          { claim, front: draft.front, back: draft.back, ...(src ? { media: { src, alt: draft.alt.trim() || claim } } : {}) },
          {
            name: fm.name || name,
            description: wasDescribed ? fm.description : firstSentence(draft.front) || claim,
            tags: [CARD_TAG, ...draft.tags.split(/[,，、]/).map((t) => t.trim().replace(/^#/, '')).filter((t) => t && t.toLowerCase() !== CARD_TAG)],
            updated: localDateString(),
            source: fm.source || '手动创建',
            set: draft.set.trim() || undefined,
            order: draft.set.trim() && Number.isFinite(order) && draft.order.trim() ? order : undefined,
            by: draft.by.trim() || undefined,
            link: link && !/^[a-z][a-z\d+.-]*:/i.test(link) ? `https://${link}` : link || undefined,
          },
          base?.content,
        );

      if (base) {
        const next = content(stem);
        const message = `wiki: 更新卡片「${claim}」`;
        try {
          const res = await api.saveDocument(base.path, next, message, { baseVersion: base.version });
          onSaved(res.doc, res.hash);
        } catch (err) {
          if (!isApiError(err, 'version_conflict')) throw err;
          const overwrite = window.confirm(
            '这张卡片在你编辑期间被其他程序改过（比如 AI 通过 /wiki 更新了它）。\n\n' +
              '「确定」：用你现在写的覆盖，对方的版本仍留在更新记录里。\n' +
              '「取消」：先不保存，继续留在这里。',
          );
          if (!overwrite) return;
          const res = await api.saveDocument(base.path, next, message);
          onSaved(res.doc, res.hash);
        }
        return;
      }
      for (let n = 1; ; n++) {
        const name = n === 1 ? stem : `${stem}-${n}`;
        try {
          const res = await api.saveDocument(`${CARDS_DIR}${name}.md`, content(name), `wiki: 新卡片「${claim}」`, { createOnly: true });
          onSaved(res.doc, res.hash);
          return;
        } catch (err) {
          if (!isApiError(err, 'already_exists') || n >= 50) throw err;
        }
      }
    } catch (err) {
      onNotify(`没有存上：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 's' || e.key === 'Enter')) {
        e.preventDefault();
        void saveRef.current();
      } else if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const look = (source: HTMLVideoElement | HTMLImageElement) => {
    const wide = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
    const high = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
    if (wide && high) setFresh({ ground: readGround(source), ratio: wide / high });
  };
  const tooLong = readingLength(draft.front) > FRONT_LIMIT;

  return (
    <form
      ref={roomRef}
      className={`room is-writing ${ground ? 'is-poster' : 'is-paper'}`}
      style={groundStyle(ground)}
      role="dialog"
      aria-modal="true"
      aria-label={card ? '编辑卡片' : '新卡片'}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.items).some((it) => it.kind === 'file')) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        const dropped = e.dataTransfer.files[0];
        setOver(false);
        if (!dropped) return;
        e.preventDefault();
        e.stopPropagation();
        take(dropped);
      }}
    >
      <header className="room-bar">
        <span className="room-where">{card ? '编辑卡片' : '新卡片'}</span>
        <button type="button" className="room-tool" onClick={onClose}>
          <span>取消</span>
        </button>
        <button type="submit" className="room-pill is-solid" disabled={saving} title="保存（⌘S）">
          <span>{saving ? '正在保存…' : card ? '保存' : '存成卡片'}</span>
        </button>
      </header>

      <div className="room-stage">
        <div className="room-picture" style={{ '--ratio': ratio } as React.CSSProperties}>
          {picture?.from === 'file' || kept ? (
            <div className={`room-plate ${over ? 'is-over' : ''}`}>
              {picture?.from === 'file' ? (
                picture.kind === 'video' ? (
                  <video
                    ref={videoRef}
                    src={picture.url}
                    controls
                    autoPlay
                    muted
                    playsInline
                    onLoadedData={(e) => look(e.currentTarget)}
                    onPause={(e) => look(e.currentTarget)}
                    onSeeked={(e) => look(e.currentTarget)}
                    onError={() => setUnplayable(true)}
                  />
                ) : (
                  <img src={picture.url} alt="" onLoad={(e) => look(e.currentTarget)} />
                )
              ) : (
                <img src={stillUrl(kept!) ?? mediaUrl(kept!)} alt="" />
              )}
            </div>
          ) : (
            <button type="button" className={`room-plate room-slot is-button ${over ? 'is-over' : ''}`} onClick={() => fileRef.current?.click()}>
              <ImagePlus size={26} aria-hidden="true" />
              <p>把视频或图片拖到这里</p>
              <small>也可以粘贴截图，或者点一下选文件</small>
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="video/*,image/*"
            hidden
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) take(picked);
              e.target.value = '';
            }}
          />
          {picture && (
            <div className="room-under">
              <input className="room-line" placeholder="画面里发生了什么？搜索和 AI 靠这句话看懂它" aria-label="画面说明" {...field('alt')} />
              <button type="button" className="room-tool" onClick={() => fileRef.current?.click()}>
                <span>换一个</span>
              </button>
              <button
                type="button"
                className="room-tool"
                aria-label="去掉画面"
                title="去掉画面"
                onClick={() => {
                  setPicture(null);
                  setPictureChanged(true);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          )}
          {unplayable ? (
            <p className="room-hint is-warning">浏览器放不了这段视频，多半是编码不支持。先转成 H.264 的 mp4，再拖进来。</p>
          ) : (
            picture?.from === 'file' && picture.kind === 'video' && <p className="room-hint">停在哪一帧，哪一帧就是封面。</p>
          )}
        </div>

        <div className="room-text">
          <Lines
            className={`room-claim ${side === 'back' ? 'is-small' : ''}`}
            placeholder="一句话，说清一件事"
            aria-label="标题：一句话"
            autoFocus={!card}
            {...field('claim')}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return;
              e.preventDefault(); // a title is one line; go on to the next field
              roomRef.current?.querySelector<HTMLTextAreaElement>('.room-body')?.focus();
            }}
          />
          <Lines
            key={side}
            className="room-body"
            placeholder={
              side === 'front'
                ? '两三句话，像讲给朋友听。'
                : '背面留给要用的时候查：命令、数字、可以怎么对 AI 说、怎么看出做对了、出处。'
            }
            aria-label={side === 'front' ? '正面' : '背面'}
            {...field(side)}
          />
          {side === 'front' && tooLong && <p className="room-hint">有点长了，看一眼读不完。细节可以放到背面。</p>}
          <button type="button" className="room-pill room-flip" onClick={() => setSide((s) => (s === 'front' ? 'back' : 'front'))}>
            <FlipHorizontal2 size={15} />
            <span>{side === 'front' ? (draft.back ? '翻到背面' : '写背面') : '翻回正面'}</span>
          </button>
        </div>
      </div>

      <footer className="room-foot room-fields">
        <label>
          <span>卡组</span>
          <input className="room-line" list="card-sets" placeholder="可选，几张卡片讲一件大事" {...field('set')} />
        </label>
        {draft.set.trim() && (
          <label className="is-narrow">
            <span>第几张</span>
            <input className="room-line" inputMode="numeric" {...field('order')} />
          </label>
        )}
        <label>
          <span>标签</span>
          <input className="room-line" list="card-tags" placeholder="用逗号分开" {...field('tags')} />
        </label>
        <label>
          <span>谁说的</span>
          <input className="room-line" placeholder="可选" {...field('by')} />
        </label>
        <label>
          <span>原文链接</span>
          <input className="room-line" inputMode="url" placeholder="https://" {...field('link')} />
        </label>
        <datalist id="card-sets">
          {setNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <datalist id="card-tags">
          {tagNames.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </footer>
    </form>
  );
};
