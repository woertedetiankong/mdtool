import { useEffect, useState } from 'react';
import type { CardMedia } from '../../shared/card';
import { mediaUrl, stillUrl } from './cards';

/**
 * A card is printed on the ground of its own picture: the colour is read off the picture's edge, so
 * card and picture become one sheet. A picture without one even edge (a photo, a busy screenshot)
 * has no ground, and its card stays paper.
 */
export interface Ground {
  color: string;
  /** Ink that reads best on it. */
  on: string;
}

const CREAM = '#fffaf1';
const INK = '#1e1c19';
const W = 48;
const H = 27;

type Rgb = [number, number, number];
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
const channel = (v: number) => (v <= 10 ? v / 3295 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const alike = (a: Rgb, b: Rgb) => a.every((v, c) => Math.abs(v - b[c]) <= 9);

/** The colour most of these share: one that is really there, never a blend of two different ones. */
function commonest(colors: Rgb[]): Rgb {
  let most: Rgb[] = [];
  for (const color of colors) {
    const same = colors.filter((other) => alike(other, color));
    if (same.length > most.length) most = same;
  }
  return [0, 1, 2].map((c) => median(most.map((rgb) => rgb[c]))) as Rgb;
}

/** The ground of whatever is drawn, or null when its edge is not one colour. */
export function readGround(source: CanvasImageSource): Ground | null {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, W, H);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, W, H).data;
  } catch {
    return null; // a picture from another site cannot be read
  }
  const edge: Array<{ rgb: Rgb; top: boolean }> = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (y > 0 && y < H - 1 && x > 0 && x < W - 1) continue;
      const at = (y * W + x) * 4;
      if (data[at + 3] < 200) return null; // see-through: it belongs on paper
      edge.push({ rgb: [data[at], data[at + 1], data[at + 2]], top: y === 0 });
    }
  }
  const color = commonest(edge.map((p) => p.rgb));
  const share = (part: typeof edge) => part.filter((p) => alike(p.rgb, color)).length / part.length;
  // The words stand above the picture, so its top edge has to match best
  if (share(edge) < 0.6 || share(edge.filter((p) => p.top)) < 0.85) return null;
  const light = luminance(color);
  const on = contrast(light, luminance([255, 250, 241])) >= contrast(light, luminance([30, 28, 25])) * 0.8 ? CREAM : INK;
  return { color: `rgb(${color.join(', ')})`, on };
}

// Grounds read before, kept between visits so that a wall opens in its colours at once
const STORE = 'mdtool-grounds';
const known = new Map<string, Ground | null>();
try {
  for (const [key, ground] of JSON.parse(localStorage.getItem(STORE) ?? '[]') as Array<[string, Ground | null]>) {
    known.set(key, ground);
  }
} catch {
  // read them again
}
let saving = 0;
function remember(key: string, ground: Ground | null): void {
  known.set(key, ground);
  window.clearTimeout(saving);
  saving = window.setTimeout(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify([...known].slice(-600)));
    } catch {
      // storage full or off: they are read again next time
    }
  }, 400);
}

async function loadStill(media: CardMedia): Promise<CanvasImageSource> {
  const still = stillUrl(media);
  if (still) {
    const img = new Image();
    img.src = still;
    await img.decode();
    return img;
  }
  // A film without a cover: its first moment will do
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.src = `${mediaUrl(media)}#t=0.1`;
  await new Promise((resolve, reject) => {
    video.onseeked = resolve;
    video.onerror = reject;
  });
  return video;
}

/** The ground of a card's picture; undefined until it is known, null for a card that stays paper. */
export function useGround(media: CardMedia | undefined): Ground | null | undefined {
  const key = media && `${media.path}@${media.version ?? ''}`;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!media || !key || known.has(key)) return;
    let gone = false;
    loadStill(media)
      .then((still) => readGround(still), () => null)
      .then((ground) => {
        remember(key, ground);
        if (!gone) redraw((n) => n + 1);
      });
    return () => {
      gone = true;
    };
  }, [key]);
  return key ? known.get(key) : null;
}

/** Inline style that puts a card (or the room it opens into) on its ground. */
export function groundStyle(ground: Ground | null | undefined): React.CSSProperties | undefined {
  return ground ? ({ '--ground': ground.color, '--on': ground.on } as React.CSSProperties) : undefined;
}
