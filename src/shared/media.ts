/**
 * What a card can show: a picture or a film. Shared by the server, the CLI and the web client, so
 * all three agree on which files are which and where a film keeps its cover.
 */

/** Image types the wiki stores under assets/. */
export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
/** Video types a browser can be expected to play. */
export const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
/** Everything the wiki accepts as an asset (never something a browser would open as a page). */
export const ASSET_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, ...VIDEO_EXTENSIONS]);

/** Every save is a Git commit, and hosts such as GitHub refuse files above this size. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** Lower-cased extension of a path or URL, with any query or fragment ignored. */
export function extensionOf(source: string): string {
  const name = source.split(/[?#]/)[0].replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

export function isVideoPath(source: string): boolean {
  return VIDEO_EXTENSIONS.has(extensionOf(source));
}

export function isImagePath(source: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(source));
}

/** A film's cover sits beside it under the same name: `film.mp4` → `film.jpg`. */
export function posterPathFor(videoPath: string): string {
  return videoPath.replace(/\.[^./\\]+$/, '.jpg');
}
