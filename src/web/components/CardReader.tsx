import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  FileCode2,
  History,
  ImagePlus,
  Inbox,
  MoreHorizontal,
  Pencil,
  Play,
  RotateCcw,
  Share2,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { filmPrompt, type CardMedia } from '../../shared/card';
import { mediaUrl, reducedMotion, stillUrl, type CardNode } from '../utils/cards';
import { groundStyle, useGround } from '../utils/ground';
import { Claim, CopyPrompt } from './CardPieces';
import { MarkdownRenderer } from './MarkdownRenderer';

interface ScreenProps {
  media: CardMedia;
  /** The reader is busy elsewhere (a dialog in front, or the words of the card): hold the film. */
  held: boolean;
  /** The line that fills while the film runs. */
  progress: React.RefObject<HTMLElement | null>;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

/** The film (or picture) of the open card. A film plays once and stays on its closing picture. */
const Screen: React.FC<ScreenProps> = ({ media, held, progress, videoRef }) => {
  const still = stillUrl(media);
  const [phase, setPhase] = useState<'waiting' | 'playing' | 'paused' | 'ended'>('waiting');
  const [hasSound, setHasSound] = useState(false);
  const [sound, setSound] = useState(false);
  const [ratio, setRatio] = useState(media.ratio ?? 16 / 9);
  const startAlone = useRef(!reducedMotion()).current;

  // Held, the film waits where it is; let go, it runs on, unless the reader had stopped it
  useEffect(() => {
    const video = videoRef.current;
    if (!held || !video) return;
    const rolling = !video.paused || (startAlone && video.currentTime === 0);
    video.pause();
    return () => {
      if (rolling && video.isConnected) video.play().catch(() => {});
    };
  }, [held, startAlone, videoRef]);

  // The line follows the film itself, without a render for every frame
  useEffect(() => {
    if (media.kind !== 'video') {
      progress.current?.style.setProperty('--p', '1');
      return;
    }
    let frame = 0;
    const follow = () => {
      const video = videoRef.current;
      progress.current?.style.setProperty('--p', String(video?.duration ? video.currentTime / video.duration : 0));
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [media, progress, videoRef]);

  const style = { '--ratio': ratio } as React.CSSProperties;
  if (media.kind === 'image') {
    return (
      <a className="room-plate" style={style} href={mediaUrl(media)} target="_blank" rel="noreferrer" title="在新标签页里看原图">
        <img
          src={still}
          alt={media.alt}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight);
          }}
        />
      </a>
    );
  }

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  };
  return (
    <div className={`room-plate is-film is-${phase}`} style={style}>
      {still && <img src={still} alt="" />}
      <video
        ref={videoRef}
        src={mediaUrl(media)}
        aria-label={media.alt}
        muted={!sound}
        playsInline
        autoPlay={startAlone}
        preload="auto"
        onLoadedMetadata={(e) => {
          const { videoWidth, videoHeight } = e.currentTarget;
          if (videoWidth && videoHeight) setRatio(videoWidth / videoHeight);
        }}
        onPlaying={() => setPhase('playing')}
        onPause={(e) => !e.currentTarget.ended && setPhase('paused')}
        onEnded={() => setPhase('ended')}
        onTimeUpdate={(e) => {
          const video = e.currentTarget as HTMLVideoElement & {
            mozHasAudio?: boolean;
            webkitAudioDecodedByteCount?: number;
            audioTracks?: { length: number };
          };
          if (video.mozHasAudio || video.webkitAudioDecodedByteCount || video.audioTracks?.length) setHasSound(true);
        }}
        onClick={toggle}
      />
      {(phase === 'ended' || phase === 'paused' || (phase === 'waiting' && !startAlone)) && (
        <button type="button" className="room-pill room-replay" onClick={toggle}>
          {phase === 'ended' ? <RotateCcw size={14} /> : <Play size={13} fill="currentColor" strokeWidth={0} />}
          <span>{phase === 'ended' ? '再看一遍' : phase === 'paused' ? '继续' : '播放'}</span>
        </button>
      )}
      {hasSound && (
        <button type="button" className="room-pill room-sound" aria-pressed={sound} onClick={() => setSound((on) => !on)}>
          {sound ? <Volume2 size={15} /> : <VolumeX size={15} />}
          <span>{sound ? '关掉声音' : '打开声音'}</span>
        </button>
      )}
    </div>
  );
};

interface CardReaderProps {
  card: CardNode;
  /** Every card within reach of the arrow keys, in the order of the wall. */
  cards: CardNode[];
  theme: 'light' | 'dark';
  slugMap: Record<string, string>;
  /** What every note is called, by path: links on a card show it instead of a file name. */
  titles: Record<string, string>;
  /** Another dialog stands in front of the room: the keys are its own, and the film waits. */
  covered: boolean;
  onMove: (path: string) => void;
  onClose: () => void;
  /** Edit the card; with a file, that file becomes its picture. */
  onEdit: (file?: File) => void;
  onOpenMarkdown: () => void;
  onHistory: () => void;
  onShare: () => void;
  onDelete: () => void;
  onOpenDoc: (path: string) => void;
  onClickTag: (tag: string) => void;
}

function hostOf(link: string): string {
  try {
    return new URL(link).host.replace(/^www\./, '');
  } catch {
    return link;
  }
}

type View = 'film' | 'text';

// Whichever the reader chose last is what the next card opens on
const VIEW = 'mdtool-card-view';
function lastView(): View {
  try {
    return localStorage.getItem(VIEW) === 'text' ? 'text' : 'film';
  } catch {
    return 'film';
  }
}

/**
 * One card, with the whole window to itself, in two views that stand alone: its film, in a room of the
 * film's own colour, or its words, on a page of paper.
 */
export const CardReader: React.FC<CardReaderProps> = ({
  card,
  cards,
  theme,
  slugMap,
  titles,
  covered,
  onMove,
  onClose,
  onEdit,
  onOpenMarkdown,
  onHistory,
  onShare,
  onDelete,
  onOpenDoc,
  onClickTag,
}) => {
  const { media, front, back, set, by, link, sharedFrom, missing } = card.card;
  const ground = useGround(media);
  const [wanted, setWanted] = useState(lastView);
  /** The card without a picture whose empty place is being looked at; otherwise such a card shows its words. */
  const [atSlot, setAtSlot] = useState<string | null>(null);
  const view: View = media ? wanted : atSlot === card.path ? 'film' : 'text';
  /** Where the next card comes in from: 1 right, -1 left, 0 for the card the room opened with. */
  const [from, setFrom] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const roomRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const progressRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const at = cards.findIndex((c) => c.path === card.path);
  const run = set ? cards.filter((c) => c.card.set === set) : [card];
  // A line for every card of the set, or for how far the film has run; a lone picture has neither
  const lines = run.length > 1 || (media?.kind === 'video' && view === 'film') ? run : [];

  // The keys go to what is read, so that Space and the arrows scroll the page; not away from the foot,
  // where someone is stepping from card to card
  useEffect(() => {
    if (document.activeElement?.closest('.room-foot')) return;
    (textRef.current ?? roomRef.current)?.focus({ preventScroll: true });
  }, [view, card.path]);
  useEffect(() => setMenuOpen(false), [card.path]);

  const step = useCallback(
    (by: 1 | -1) => {
      const next = cards[at + by];
      if (!next) return;
      setFrom(by);
      onMove(next.path);
    },
    [at, cards, onMove],
  );
  const show = useCallback(
    (next: View) => {
      if (!media) {
        setAtSlot(next === 'film' ? card.path : null);
        return;
      }
      setWanted(next);
      try {
        localStorage.setItem(VIEW, next);
      } catch {
        // storage off: remembered while the room is open
      }
    },
    [media, card.path],
  );

  useEffect(() => {
    if (covered) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const onControl = e.target instanceof Element && e.target.closest('button, a, input, video[controls]') !== null;
      if (e.key === 'Escape') {
        if (menuOpen) setMenuOpen(false);
        else onClose();
      } else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'f' || e.key === 'F') show(view === 'film' ? 'text' : 'film');
      else if (e.key === ' ' && !onControl && view === 'film') {
        const video = videoRef.current;
        if (video?.paused) void video.play();
        else video?.pause();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [covered, menuOpen, onClose, show, step, view]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const author = link ? (
    <a href={link} target="_blank" rel="noreferrer" title={link}>
      {by || hostOf(link)}
      <ArrowUpRight size={15} />
    </a>
  ) : (
    by
  );
  const text = (markdown: string) => (
    <MarkdownRenderer
      content={markdown}
      docPath={card.path}
      theme={theme}
      slugMap={slugMap}
      titles={titles}
      bare
      receivedFrom={sharedFrom ? { from: sharedFrom } : undefined}
      onNavigateDoc={onOpenDoc}
    />
  );
  const menuItem = (icon: React.ReactNode, label: string, run: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      className={`menu-item ${danger ? 'is-danger' : ''}`}
      onClick={() => {
        setMenuOpen(false);
        run();
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div
      ref={roomRef}
      className={`room is-${view} ${ground && view === 'film' ? 'is-poster' : 'is-paper'}`}
      style={view === 'film' ? groundStyle(ground) : undefined}
      role="dialog"
      aria-modal="true"
      aria-labelledby="room-claim"
      tabIndex={-1}
    >
      <header className="room-bar">
        <span className="room-where">
          {view === 'film' && <b id="room-claim">{card.title}</b>}
          {set && (
            <span>
              {view === 'text' && `${set} `}
              {run.findIndex((c) => c.path === card.path) + 1} / {run.length}
            </span>
          )}
          {view === 'film' && (sharedFrom || author) && (
            <span className="room-source">
              {sharedFrom && (
                <span className="room-shared" title={`来自 ${sharedFrom} 的分享，署名由对方自己填写`}>
                  <Inbox size={13} />
                  <span>来自 {sharedFrom} 的分享（署名自填）</span>
                </span>
              )}
              {author && <span className="room-by">{author}</span>}
            </span>
          )}
        </span>
        <div className="room-views" role="group" aria-label="看短片还是读文字" title="切换（F）">
          <button type="button" aria-pressed={view === 'film'} onClick={() => show('film')}>
            <Play size={12} fill="currentColor" strokeWidth={0} />
            <span>{media?.kind === 'image' ? '图片' : '短片'}</span>
          </button>
          <button type="button" aria-pressed={view === 'text'} onClick={() => show('text')}>
            <AlignLeft size={14} />
            <span>文字</span>
          </button>
        </div>
        <div className="room-tools">
          <button type="button" className="room-tool" onClick={() => onEdit()} title="编辑这张卡片">
            <Pencil size={16} />
            <span>编辑</span>
          </button>
          <div className="menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="room-tool"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="更多"
              title="更多"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal size={18} />
            </button>
            {menuOpen && (
              <div className="menu-pop" role="menu">
                <CopyPrompt
                  className="menu-item"
                  text={filmPrompt(card.slug ?? card.path)}
                  label={media?.kind === 'video' ? '复制提示词：重做短片' : '复制提示词：做一段短片'}
                />
                {menuItem(<Share2 size={14} />, set ? '分享这张，或整个卡组' : '分享这张卡片', onShare)}
                {menuItem(<History size={14} />, '更新记录', onHistory)}
                {menuItem(<FileCode2 size={14} />, '打开 Markdown', onOpenMarkdown)}
                <div className="menu-sep" />
                {menuItem(<Trash2 size={14} />, '删除这张卡片', onDelete, true)}
              </div>
            )}
          </div>
          <button type="button" className="room-tool" onClick={onClose} aria-label="关闭" title="关闭（Esc）">
            <X size={19} />
          </button>
        </div>
      </header>

      <div className={`room-stage ${from ? 'is-moving' : ''}`} key={card.path} style={{ '--from': from } as React.CSSProperties}>
        <div className="room-film" hidden={view !== 'film'}>
          {media ? (
            <Screen media={media} held={covered || view !== 'film'} progress={progressRef} videoRef={videoRef} />
          ) : (
            <div className="room-plate room-slot">
              <p>{missing ? '卡片里写了画面，可是没有找到文件' : '这张卡片还没有画面'}</p>
              {missing && <code>{missing}</code>}
              <div>
                <CopyPrompt text={filmPrompt(card.slug ?? card.path)} label="复制短片提示词" />
                <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                  <ImagePlus size={14} />
                  <span>放一段视频或图片</span>
                </button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="video/*,image/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onEdit(file);
                  e.target.value = '';
                }}
              />
            </div>
          )}
        </div>

        {view === 'text' && (
          <div className="room-text" ref={textRef} tabIndex={-1}>
            {sharedFrom && (
              <p className="room-shared">
                <Inbox size={14} />
                来自 {sharedFrom} 的分享，署名由对方自己填写
              </p>
            )}
            <h1 id="room-claim" className="room-claim">
              <Claim text={card.title} />
            </h1>
            {front && <div className="room-lead">{text(front)}</div>}
            {author && <p className="room-by">{author}</p>}
            {back && <div className="room-details">{text(back)}</div>}
            <p className="room-meta">
              {(card.tags ?? [])
                .filter((tag) => tag.toLowerCase() !== 'card')
                .map((tag) => (
                  <button key={tag} type="button" title={`只看「${tag}」`} onClick={() => onClickTag(tag)}>
                    {tag}
                  </button>
                ))}
              {card.card.updated && <span>{card.card.updated}</span>}
            </p>
          </div>
        )}
      </div>

      <footer className="room-foot">
        <button type="button" className="room-tool" disabled={at <= 0} onClick={() => step(-1)} aria-label="上一张" title="上一张（←）">
          <ArrowLeft size={19} />
        </button>
        <div className="room-run">
          {lines.map((c) => {
            const here = c.path === card.path;
            return (
              <button
                key={c.path}
                type="button"
                className={`run-line ${here ? 'is-here' : ''}`}
                aria-current={here ? 'true' : undefined}
                aria-label={here && view === 'film' ? '跳到短片的这个位置' : c.title}
                title={here ? undefined : c.title}
                onClick={(e) => {
                  if (!here) {
                    setFrom(run.indexOf(c) > run.indexOf(card) ? 1 : -1);
                    onMove(c.path);
                    return;
                  }
                  const video = videoRef.current;
                  if (view !== 'film' || !video?.duration) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  video.currentTime = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * video.duration;
                  void video.play();
                }}
              >
                {/* A fresh line on arriving and on leaving: what one film filled must not stay behind */}
                <i key={here ? 'here' : 'elsewhere'} ref={here ? progressRef : undefined} />
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="room-tool"
          disabled={at < 0 || at >= cards.length - 1}
          onClick={() => step(1)}
          aria-label="下一张"
          title="下一张（→）"
        >
          <ArrowRight size={19} />
        </button>
      </footer>
    </div>
  );
};
