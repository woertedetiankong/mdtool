import React, { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, Clapperboard, Copy } from 'lucide-react';
import type { CardMedia } from '../../shared/card';
import { mediaUrl, reducedMotion, stillUrl } from '../utils/cards';

let ruler: CanvasRenderingContext2D | null = null;

/** How wide a phrase runs in the font of the claims, in em. */
function phraseWidth(phrase: string): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return 0;
  const family = getComputedStyle(document.documentElement).getPropertyValue('--font-serif').trim();
  ruler.font = `900 100px ${family || 'serif'}`;
  // The claims' letter-spacing of 0.01em, and a hair to spare
  return ruler.measureText(phrase).width / 100 + phrase.length * 0.01 + 0.1;
}

/** Above this many em a phrase wraps at full size: shrunk to one line, it would no longer stand large. */
const LONGEST_LINE = 12;

const segmenter = 'Segmenter' in Intl ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;

/** A phrase with a place to break between any two of its words, for when it has to wrap. */
function breakable(phrase: string): React.ReactNode {
  if (!segmenter) return phrase;
  const parts = [...segmenter.segment(phrase)];
  return parts.map((part, i) => (
    <React.Fragment key={i}>
      {part.isWordLike && parts[i - 1]?.isWordLike && <wbr />}
      {part.segment}
    </React.Fragment>
  ));
}

/**
 * A claim set in lines that break between its phrases. Where its column is a little too narrow
 * for that, the type gives way until the longest phrase fits on one line (.claim-lines), so that
 * no single character is left on a line of its own. A phrase too long for one line wraps evenly,
 * between its words.
 */
export const Claim: React.FC<{ text: string }> = ({ text }) => {
  const [phrases, longest] = useMemo(() => {
    const parts = text.split(/(?<=[，、；：。！？])\s*|(?<=[,;:.!?])\s+/).filter(Boolean);
    return [parts, Math.max(0, ...parts.map(phraseWidth))];
  }, [text]);
  const fits = longest > 0 && longest <= LONGEST_LINE;
  return (
    <span className="claim-lines" style={fits ? ({ '--longest': longest } as React.CSSProperties) : undefined}>
      {phrases.map((phrase, i) => (
        <React.Fragment key={i}>
          {i > 0 && /[,;:.!?]$/.test(phrases[i - 1]) && ' '}
          <span className="phrase">{breakable(phrase)}</span>
        </React.Fragment>
      ))}
    </span>
  );
};

/** A card's picture. While `playing`, its film runs over the cover, silent, once. */
export const Plate: React.FC<{ media: CardMedia; playing?: boolean }> = ({ media, playing = false }) => {
  const [rolling, setRolling] = useState(false);
  useEffect(() => {
    if (!playing) setRolling(false);
  }, [playing]);
  const still = stillUrl(media);
  return (
    <span className="plate">
      <span className="plate-picture" style={{ '--ratio': media.ratio ?? 16 / 9 } as React.CSSProperties}>
        {still ? (
          <img src={still} alt="" loading="lazy" draggable={false} />
        ) : (
          <video src={`${mediaUrl(media)}#t=0.1`} muted playsInline preload="metadata" />
        )}
        {playing && media.kind === 'video' && (
          <video
            className={rolling ? 'is-rolling' : 'is-waiting'}
            src={mediaUrl(media)}
            muted
            playsInline
            autoPlay
            onPlaying={() => setRolling(true)}
          />
        )}
      </span>
    </span>
  );
};

/** Copies something to paste into an AI session, and says so on the button itself. */
export const CopyPrompt: React.FC<{ text: string; label: string; className?: string; onCopied?: () => void }> = ({
  text,
  label,
  className = 'btn',
  onCopied,
}) => {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className={className}
      title={`复制这段话，粘贴到 Claude Code 或 Codex 里：\n\n${text}`}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(text);
          setState('copied');
          onCopied?.();
        } catch {
          setState('failed');
        }
      }}
    >
      {state === 'copied' ? <Check size={14} /> : text.startsWith('/wiki 短片') ? <Clapperboard size={14} /> : <Copy size={14} />}
      <span aria-live="polite">
        {state === 'copied' ? '已复制，去 AI 对话里粘贴' : state === 'failed' ? '复制失败，浏览器没有授权' : label}
      </span>
    </button>
  );
};

/**
 * Change the page as one movement: whatever carries the same view-transition-name before and after
 * (a card and the room it opens into) travels between the two. `arrive` runs once the new page
 * stands, before it is shown; `done` when the movement is over. Without support, it just changes.
 */
export function withTransition(update: () => void, arrive?: () => void, done?: () => void): void {
  if (!('startViewTransition' in document) || reducedMotion() || document.visibilityState !== 'visible') {
    flushSync(update);
    arrive?.();
    done?.();
    return;
  }
  const transition = document.startViewTransition(() => {
    flushSync(update);
    arrive?.();
  });
  transition.finished.catch(() => {}).finally(() => done?.());
}
