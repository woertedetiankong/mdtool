/**
 * Card films: a short script (`film.js`) drawn on the stage in skills/wiki/film-stage.html, filmed
 * frame by frame in a headless Chrome and encoded with ffmpeg. Everything on the stage is a
 * function of time, so the same script always gives the same film, and one frame can be looked at
 * without making the rest.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { posterPathFor } from '../shared/media.js';
import { findSkillTemplatePath } from './skillService.js';

const WIDTH = 1920;
const HEIGHT = 1080;
/** Pages filming side by side; each one draws every Nth frame. */
const CAMERAS = Math.max(2, Math.min(6, Math.floor(os.cpus().length / 2)));

export interface FilmReport {
  ink: string;
  fps: number;
  duration: number;
  frames: number;
  lines: Array<{ at: number; big: boolean; text: string }>;
  /** What the stage found wrong with the film (too long, text off the frame…). */
  notes: string[];
}

function firstExisting(candidates: Array<string | undefined>): string | undefined {
  return candidates.find((p): p is string => Boolean(p) && fs.existsSync(p!));
}

function onPath(names: string[]): string | undefined {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  return firstExisting(dirs.flatMap((dir) => names.flatMap((n) => exts.map((ext) => path.join(dir, n + ext)))));
}

/** Any Chromium will do; `MDTOOL_CHROME` names one explicitly. */
export function findChrome(): string {
  const env = process.env;
  const mac = (app: string) => [`/Applications/${app}.app/Contents/MacOS/${app}`, path.join(os.homedir(), `Applications/${app}.app/Contents/MacOS/${app}`)];
  const win = (tail: string) => [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).map((base) => path.join(base!, tail));
  const found =
    firstExisting([
      env.MDTOOL_CHROME,
      ...['Google Chrome', 'Microsoft Edge', 'Chromium', 'Brave Browser'].flatMap(mac),
      ...['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe'].flatMap(win),
    ]) ?? onPath(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']);
  if (!found) throw new Error('做短片需要 Chrome 或 Edge，本机没有找到。装好后重试，或用环境变量 MDTOOL_CHROME 指明它的位置');
  return found;
}

export function findFfmpeg(): string {
  const found = firstExisting([process.env.MDTOOL_FFMPEG]) ?? onPath(['ffmpeg']);
  if (!found) {
    const how =
      process.platform === 'darwin' ? 'brew install ffmpeg' : process.platform === 'win32' ? 'winget install ffmpeg' : 'sudo apt install ffmpeg';
    throw new Error(`把短片存成 mp4 需要 ffmpeg，本机没有找到。安装：${how}`);
  }
  return found;
}

type Send = <T = Record<string, unknown>>(method: string, params?: object, sessionId?: string) => Promise<T>;

/** A headless Chrome spoken to over a pipe (no open port), with its own throwaway profile. */
async function withChrome<T>(work: (send: Send) => Promise<T>): Promise<T> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-film-'));
  const chrome: ChildProcess = spawn(
    findChrome(),
    ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );
  const toChrome = chrome.stdio[3] as Writable;
  const fromChrome = chrome.stdio[4] as Readable;
  const waiting = new Map<number, { resolve: (v: never) => void; reject: (e: Error) => void }>();
  let nextId = 0;
  let closed: Error | null = null;
  const failAll = (err: Error) => {
    closed ??= err;
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
  };
  chrome.on('error', failAll);
  chrome.on('exit', () => failAll(new Error('Chrome 没能启动或中途退出了（在沙箱里运行时，要先允许它启动 Chrome）')));
  toChrome.on('error', failAll);

  let chunks: Buffer[] = [];
  fromChrome.on('data', (chunk: Buffer) => {
    let rest = chunk;
    for (let end = rest.indexOf(0); end >= 0; end = rest.indexOf(0)) {
      const text = Buffer.concat([...chunks, rest.subarray(0, end)]).toString('utf8');
      chunks = [];
      rest = rest.subarray(end + 1);
      const msg = JSON.parse(text) as { id?: number; result?: never; error?: { message: string } };
      const w = msg.id === undefined ? undefined : waiting.get(msg.id);
      if (!w) continue;
      waiting.delete(msg.id!);
      if (msg.error) w.reject(new Error(msg.error.message));
      else w.resolve(msg.result!);
    }
    if (rest.length) chunks.push(rest);
  });

  const send: Send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (closed) return reject(closed);
      const id = ++nextId;
      waiting.set(id, { resolve: resolve as (v: never) => void, reject });
      toChrome.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    });

  try {
    return await work(send);
  } finally {
    const gone = new Promise((resolve) => (chrome.exitCode === null ? chrome.once('exit', resolve) : resolve(null)));
    chrome.kill();
    await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, 3000))]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** What the film's script is called in Chrome's stack traces. */
const SCRIPT = 'film-script';

interface Thrown {
  text: string;
  lineNumber: number;
  exception?: { className?: string; description?: string };
}

/** The message alone, and the line of the script it came from. A script that does not parse has no stack, only a line. */
function readable({ text, lineNumber, exception }: Thrown): string {
  const said = exception?.description || text;
  const line = said.match(new RegExp(`${SCRIPT}:(\\d+)`))?.[1] ?? (exception?.className === 'SyntaxError' ? lineNumber + 1 : undefined);
  return said.split('\n    at ')[0] + (line ? ` (line ${line} of the script)` : '');
}

interface Camera {
  run<T>(expression: string): Promise<T>;
  shoot(format: 'png' | 'jpeg', scale?: number): Promise<Buffer>;
}

async function openCamera(send: Send, pageUrl: string, width = WIDTH, height = HEIGHT): Promise<Camera> {
  const { targetId } = await send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Page.navigate', { url: pageUrl }, sessionId);
  const run = async <T>(expression: string): Promise<T> => {
    const res = await send<{ result: { value: T }; exceptionDetails?: Thrown }>(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (res.exceptionDetails) throw new Error(readable(res.exceptionDetails));
    return res.result.value;
  };
  // The blank page the tab opens with is complete too: wait for the one that was asked for
  const ready = `document.readyState === 'complete' && (location.href !== 'about:blank' || ${pageUrl === 'about:blank'})`;
  const isReady = () =>
    run<boolean>(ready).catch((err: Error) => {
      if (/context/i.test(err.message)) return false; // the blank page is just being replaced
      throw err;
    });
  for (let i = 0; i < 200 && !(await isReady()); i++) await new Promise((resolve) => setTimeout(resolve, 25));
  return {
    run,
    async shoot(format, scale = 1) {
      const { data } = await send<{ data: string }>(
        'Page.captureScreenshot',
        { format, quality: format === 'jpeg' ? 86 : undefined, optimizeForSpeed: format === 'png', clip: { x: 0, y: 0, width, height, scale } },
        sessionId,
      );
      return Buffer.from(data, 'base64');
    },
  };
}

/**
 * A camera in front of the stage, with the script on it. The script runs in a function of its own,
 * so that its names cannot collide with the stage's or the browser's (`top`, `stage`…). It starts on
 * the wrapper's own line: the line numbers in a message are the script's.
 */
async function openStage(send: Send, script: string): Promise<Camera> {
  const camera = await openCamera(send, pathToFileURL(path.join(path.dirname(findSkillTemplatePath()), 'film-stage.html')).href);
  await camera.run(`(() => {${script}\n})();\nif (!FILM) throw new Error('the script never calls film({ … })');\n//# sourceURL=${SCRIPT}`);
  return camera;
}

interface Stage {
  /** Another camera on the same script, to film beside the first one. */
  another: () => Promise<Camera>;
  /** An empty page of the given size. */
  blank: (width: number, height: number) => Promise<Camera>;
  first: Camera;
  report: FilmReport;
  /** A temporary folder, gone when the work is done. */
  dir: string;
}

/** Open the script on the stage, read what it reports about itself, and hand both on. */
async function onStage<T>(scriptPath: string, work: (stage: Stage) => Promise<T>, still = false): Promise<T> {
  if (!fs.existsSync(scriptPath)) throw new Error(`找不到短片脚本：${scriptPath}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdtool-stage-'));
  try {
    const script = fs.readFileSync(scriptPath, 'utf-8');
    return await withChrome(async (send) => {
      const first = await openStage(send, script);
      return work({
        first,
        another: () => openStage(send, script),
        blank: (width, height) => openCamera(send, 'about:blank', width, height),
        report: await first.run<FilmReport>(`report(${still})`),
        dir,
      });
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Twelve moments of the film on one picture, for looking at it before making it. `span` takes them
 * all from those seconds, to see what happens too quickly for twelve looks at the whole film.
 */
export function makeSheet(scriptPath: string, outFile: string, span?: [from: number, to: number]): Promise<FilmReport> {
  return onStage(scriptPath, async ({ blank, first, report }) => {
    if (span && span[0] >= report.duration) throw new Error(`这段短片只有 ${report.duration.toFixed(1)} 秒`);
    const cells: string[] = [];
    for (let i = 0; i < 12; i++) {
      const whole = i === 11 ? report.duration : ((i + 0.6) / 12) * report.duration;
      const t = span ? Math.min(report.duration, span[0] + ((span[1] - span[0]) * i) / 11) : whole;
      await first.run(`seek(${t})`);
      const jpg = await first.shoot('jpeg', 1 / 3);
      cells.push(`<figure><img src="data:image/jpeg;base64,${jpg.toString('base64')}"><figcaption>${t.toFixed(span ? 2 : 1)} s${t === report.duration ? ' · cover' : ''}</figcaption></figure>`);
    }
    const html = `<style>body{margin:0;padding:16px;background:#fff;display:grid;grid-template-columns:repeat(3,640px);gap:14px 16px;font:15px/1.4 sans-serif}figure{margin:0}img{display:block;width:640px;height:360px}figcaption{padding-top:3px;color:#444}</style>${cells.join('')}`;
    const table = await blank(1984, 1600);
    await table.run(`document.write(${JSON.stringify(html)}); document.close(); Promise.all([...document.images].map((i) => i.decode()))`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, await table.shoot('png'));
    return report;
  });
}

/** Only the closing picture: for a card whose idea does not move. */
export function makeStill(scriptPath: string, outFile: string): Promise<FilmReport> {
  return onStage(scriptPath, async ({ first, report }) => {
    await first.run(`seek(${report.duration})`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, await first.shoot(/\.jpe?g$/i.test(outFile) ? 'jpeg' : 'png'));
    return report;
  }, true);
}

/** The film as an mp4, with its closing picture beside it as the cover (`film.mp4` + `film.jpg`). */
export function makeFilm(scriptPath: string, outFile: string, onProgress?: (done: number, total: number) => void): Promise<FilmReport> {
  const ffmpeg = findFfmpeg();
  return onStage(scriptPath, async ({ another, first, report, dir }) => {
    // Encoded outside the wiki: the workbench watches that folder and commits what it finds there
    const reel = path.join(dir, 'film.mp4');
    // Tagged as sRGB so that a browser shows the ground in exactly the colour it was drawn in
    const encoder = spawn(
      ffmpeg,
      ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(report.fps), '-c:v', 'png', '-i', '-', '-an',
        '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1',
        '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-crf', '26', '-movflags', '+faststart', reel],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let complaint = '';
    encoder.stderr.on('data', (d: Buffer) => (complaint += d.toString()));
    encoder.stdin.on('error', () => {}); // reported through the exit code
    const encoded = new Promise<void>((resolve, reject) => {
      encoder.on('error', reject);
      encoder.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg 失败：${complaint.trim().split('\n').pop() || code}`))));
    });
    encoded.catch(() => {}); // awaited below; a failure while filming must not go unhandled

    try {
      const cameras = [first];
      while (cameras.length < CAMERAS) cameras.push(await another());
      for (let i = 0; i < report.frames; i += cameras.length) {
        const shots = await Promise.all(
          cameras.slice(0, report.frames - i).map(async (camera, c) => {
            await camera.run(`seek(${(i + c) / report.fps})`);
            return camera.shoot('png');
          }),
        );
        for (const png of shots) {
          if (!encoder.stdin.write(png)) await Promise.race([new Promise((resolve) => encoder.stdin.once('drain', resolve)), encoded]);
        }
        onProgress?.(Math.min(i + cameras.length, report.frames), report.frames);
      }
      encoder.stdin.end();
      await encoded;
      await first.run(`seek(${report.duration})`);
      const cover = await first.shoot('jpeg');
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(posterPathFor(outFile), cover);
      fs.copyFileSync(reel, `${outFile}.tmp`);
      fs.renameSync(`${outFile}.tmp`, outFile);
      return report;
    } catch (err) {
      encoder.kill();
      throw err;
    }
  });
}

/** For tests: whether this machine can film at all. */
export function canFilm(): boolean {
  try {
    return spawnSync(findFfmpeg(), ['-version'], { stdio: 'ignore' }).status === 0 && Boolean(findChrome());
  } catch {
    return false;
  }
}
