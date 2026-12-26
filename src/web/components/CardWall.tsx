import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertTriangle, Film, ImagePlus, Play, Sparkles } from 'lucide-react';
import { filmPrompt, splitPrompt } from '../../shared/card';
import type { TreeNode } from '../types';
import { cardHash, reducedMotion, type CardNode, type WallItem } from '../utils/cards';
import { groundStyle, useGround } from '../utils/ground';
import { Claim, CopyPrompt, Plate } from './CardPieces';

const GAP = 20;
const MIN_CARD = 300;
/** Height of a card above and around its 16:9 picture: room for a claim of three lines. */
const WORDS = 132;
const SPINE = 52;
const MIN_SPINE = 26;

interface Grid {
  width: number;
  columns: number;
  column: number;
  row: number;
}

function gridFor(width: number): Grid {
  const columns = Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)));
  const column = (width - GAP * (columns - 1)) / columns;
  return { width, columns, column, row: Math.round((column * 9) / 16 + WORDS) };
}

/** Opening a card by its link keeps new-tab clicks working. */
function openOnClick(open: () => void) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    open();
  };
}

/** True while the pointer rests on something long enough to mean it (and motion is welcome). */
function usePlayOnHover(): [playing: boolean, handlers: Pick<React.HTMLAttributes<HTMLElement>, 'onPointerEnter' | 'onPointerLeave'>] {
  const [playing, setPlaying] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [
    playing,
    {
      onPointerEnter: (e) => {
        if (e.pointerType !== 'mouse' || reducedMotion()) return;
        timer.current = window.setTimeout(() => setPlaying(true), 140);
      },
      onPointerLeave: () => {
        window.clearTimeout(timer.current);
        setPlaying(false);
      },
    },
  ];
}

const Conflict = () => (
  <span className="card-conflict" title="有一处待裁决的冲突">
    <AlertTriangle size={14} />
  </span>
);

const MissingFilm: React.FC<{ card: CardNode }> = ({ card }) => (
  <div className="card-slot">
    <span>还缺一段短片</span>
    <CopyPrompt className="btn btn-sm" text={filmPrompt(card.slug ?? card.path)} label="复制短片提示词" />
  </div>
);

const SingleCard: React.FC<{ card: CardNode; onOpen: (path: string) => void }> = ({ card, onOpen }) => {
  const { media } = card.card;
  const ground = useGround(media);
  const [playing, hover] = usePlayOnHover();
  const tall = media?.ratio !== undefined && media.ratio < 0.85;
  return (
    <article
      className={`card ${ground ? 'is-poster' : 'is-paper'} ${tall ? 'is-tall' : ''} ${ground === undefined ? 'is-blank' : ''}`}
      style={groundStyle(ground)}
      data-card={card.path}
      {...hover}
    >
      {card.hasConflict && <Conflict />}
      <a className="card-link" href={cardHash(card.path)} onClick={openOnClick(() => onOpen(card.path))}>
        <h2 className="card-claim">
          <Claim text={card.title} />
        </h2>
      </a>
      {media ? (
        <div className="card-plate">
          <Plate media={media} playing={playing} />
          {media.kind === 'video' && (
            <span className={`card-play ${playing ? 'is-hidden' : ''}`} aria-hidden="true">
              <Play size={13} fill="currentColor" strokeWidth={0} />
            </span>
          )}
        </div>
      ) : (
        <MissingFilm card={card} />
      )}
    </article>
  );
};

/** One card of a set: a spine in its own colour, or opened to show its claim and film. */
const Leaf: React.FC<{
  card: CardNode;
  index: number;
  count: number;
  set: string;
  open: boolean;
  playing: boolean;
  onOpen: (path: string) => void;
  onUnfold: () => void;
}> = ({ card, index, count, set, open, playing, onOpen, onUnfold }) => {
  const { media } = card.card;
  const ground = useGround(media);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <a
      className={`leaf ${open ? 'is-open' : ''} ${ground ? 'is-poster' : 'is-paper'}`}
      style={groundStyle(ground)}
      href={cardHash(card.path)}
      data-card={open ? card.path : undefined}
      aria-label={`${set}，第 ${index + 1} 张，共 ${count} 张：${card.title}`}
      onPointerEnter={(e) => {
        // A short rest, so that crossing the set does not flip through all of it
        if (e.pointerType === 'mouse') timer.current = window.setTimeout(onUnfold, 70);
      }}
      onPointerLeave={() => window.clearTimeout(timer.current)}
      onFocus={(e) => {
        if (e.currentTarget.matches(':focus-visible')) onUnfold();
      }}
      onClick={openOnClick(() => (open ? onOpen(card.path) : onUnfold()))}
    >
      <span className="leaf-spine" aria-hidden="true">
        <span className="leaf-number">{index + 1}</span>
        <span className="leaf-title">{card.title}</span>
        {card.hasConflict && <AlertTriangle size={13} />}
      </span>
      <span className="leaf-page" aria-hidden="true">
        <span className="leaf-set">
          {set}
          <span>
            {index + 1} / {count}
          </span>
        </span>
        <span className="card-claim">
          <Claim text={card.title} />
        </span>
        {media ? <Plate media={media} playing={open && playing} /> : <span className="leaf-empty">还缺一段短片</span>}
      </span>
    </a>
  );
};

const SetCard: React.FC<{
  item: WallItem;
  grid: Grid;
  /** The card open in the reader: the set stays unfolded at it. */
  current: string | null;
  onOpen: (path: string) => void;
}> = ({ item, grid, current, onOpen }) => {
  const { cards } = item;
  const [open, setOpen] = useState(0);
  const [playing, hover] = usePlayOnHover();
  const followed = cards.findIndex((c) => c.path === current);
  useEffect(() => {
    if (followed >= 0) setOpen(followed);
  }, [followed]);

  const span = Math.min(grid.columns, cards.length > 6 ? 3 : 2);
  const width = span * grid.column + (span - 1) * GAP;
  // On one column there is no width to share: the set folds downwards instead
  const upright = span === 1;
  // A long run keeps its first cards here; the rest are read by going through it
  const room = upright ? 12 : Math.floor((width * 0.54) / MIN_SPINE);
  const shown = cards.length > room + 1 ? cards.slice(0, room) : cards;
  const more = cards.length - shown.length;
  const folded = shown.length - 1 + (more > 0 ? 1 : 0);
  const spine = upright ? 46 : Math.max(MIN_SPINE, Math.min(SPINE, (width * 0.54) / folded));
  const page = upright ? grid.row : width - spine * folded;
  return (
    <section
      className={`set ${upright ? 'is-upright' : ''}`}
      aria-label={`卡组：${item.set}`}
      style={
        {
          gridColumn: `span ${span}`,
          '--spine': `${spine}px`,
          '--page': `${page}px`,
          ...(upright ? { height: page + spine * folded } : {}),
        } as React.CSSProperties
      }
      {...hover}
    >
      {shown.map((card, i) => (
        <Leaf
          key={card.path}
          card={card}
          index={i}
          count={cards.length}
          set={item.set!}
          open={i === Math.min(open, shown.length - 1)}
          playing={playing}
          onOpen={onOpen}
          onUnfold={() => setOpen(i)}
        />
      ))}
      {more > 0 && (
        <a
          className="leaf is-paper"
          href={cardHash(cards[shown.length].path)}
          onClick={openOnClick(() => onOpen(cards[shown.length].path))}
        >
          <span className="leaf-spine">
            <span className="leaf-title">还有 {more} 张</span>
          </span>
        </a>
      )}
    </section>
  );
};

interface CardWallProps {
  items: WallItem[];
  /** Long notes that no card was made from yet: offered below the cards. */
  toSplit: TreeNode[];
  /** The card open in the reader, if any. */
  current: string | null;
  onOpen: (path: string) => void;
  onCompose: (file?: File) => void;
  onAddExamples: () => Promise<void>;
  onOpenDoc: (path: string) => void;
}

const SPLIT_SHOWN = 8;

const LongNotes: React.FC<{ notes: TreeNode[]; onOpenDoc: (path: string) => void }> = ({ notes, onOpenDoc }) => (
  <section className="wall-notes">
    <h2>
      有 {notes.length} 篇长笔记可以拆成卡片
      <small>复制提示词，粘贴到 AI 对话里。原来的笔记会留着。</small>
    </h2>
    <ul>
      {notes.slice(0, SPLIT_SHOWN).map((note) => (
        <li key={note.path}>
          <button type="button" className="wall-note" title={note.path} onClick={() => onOpenDoc(note.path)}>
            {note.title}
          </button>
          <CopyPrompt className="btn btn-sm" text={splitPrompt(note.slug ?? note.path)} label="拆成卡片" />
        </li>
      ))}
    </ul>
    {notes.length > SPLIT_SHOWN && <p>其余 {notes.length - SPLIT_SHOWN} 篇在侧栏的「长笔记」里。</p>}
  </section>
);

/** What stands on the wall before the first card does: the places cards will take, and the ways in. */
const EmptyWall: React.FC<Pick<CardWallProps, 'onCompose' | 'onAddExamples'> & { grid: Grid }> = ({
  grid,
  onCompose,
  onAddExamples,
}) => {
  const [adding, setAdding] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <p className="wall-lead">
        <Claim text="一张卡片只说一件事，配一段短片或一张图。" />
      </p>
      <div className={grid.columns === 1 ? 'wall is-single' : 'wall'} style={wallStyle(grid)}>
        <div className="slot">
          <Sparkles size={20} aria-hidden="true" />
          <h2>聊完就存</h2>
          <p>
            在 Claude Code 或 Codex 里输入 <code>/wiki</code>，刚聊出来的东西会变成卡片，短片也由它来做。
          </p>
        </div>
        <button type="button" className="slot is-button" onClick={() => fileRef.current?.click()}>
          <ImagePlus size={20} aria-hidden="true" />
          <h2>从画面开始</h2>
          <p>把录屏、视频或截图拖进窗口，配上一句话就是一张卡片。也可以点这里选文件。</p>
        </button>
        <button
          type="button"
          className="slot is-button"
          disabled={adding}
          onClick={() => {
            setAdding(true);
            void onAddExamples().finally(() => setAdding(false));
          }}
        >
          <Film size={20} aria-hidden="true" />
          <h2>{adding ? '正在放入…' : '先看看样子'}</h2>
          <p>放入 6 张示例卡片，每张都有一段十几秒的短片。不想要了随时删掉。</p>
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="video/*,image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onCompose(file);
          e.target.value = '';
        }}
      />
    </>
  );
};

const wallStyle = (grid: Grid) =>
  ({
    gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`,
    // In one column a set is as tall as its folded cards need
    gridAutoRows: grid.columns === 1 ? 'auto' : grid.row,
    '--row': `${grid.row}px`,
    gap: GAP,
  }) as React.CSSProperties;

export const CardWall: React.FC<CardWallProps> = (props) => {
  const { items, toSplit, current, onOpen, onOpenDoc } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<Grid | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => el.clientWidth > 0 && setGrid(gridFor(el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <main className="wall-scroll">
      <div className="wall-frame" ref={ref}>
        {grid &&
          (items.length === 0 ? (
            <EmptyWall {...props} grid={grid} />
          ) : (
            <div className="wall" style={wallStyle(grid)}>
              {items.map((item) =>
                item.cards.length > 1 ? (
                  <SetCard key={item.key} item={item} grid={grid} current={current} onOpen={onOpen} />
                ) : (
                  <SingleCard key={item.key} card={item.cards[0]} onOpen={onOpen} />
                ),
              )}
            </div>
          ))}
        {toSplit.length > 0 && <LongNotes notes={toSplit} onOpenDoc={onOpenDoc} />}
      </div>
    </main>
  );
};
