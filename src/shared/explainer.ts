/**
 * Animated explainers: a self-contained HTML page an agent wrote under the wiki's assets/,
 * played inside a note. It is the one kind of asset whose scripts are allowed to run, so it is
 * recognised by file name only, and it always runs sandboxed: no access to this app's origin,
 * no network.
 */

/** True for `explainer.html` and `<name>.explainer.html`, with or without a query or fragment. */
export function isExplainerPath(source: string): boolean {
  const clean = source.split(/[?#]/)[0].replace(/\\/g, '/');
  const name = clean.slice(clean.lastIndexOf('/') + 1).toLowerCase();
  return name === 'explainer.html' || name.endsWith('.explainer.html');
}

/** The scene a note asks for: `explainer.html#salience` gives `salience`; nothing when absent or odd. */
export function explainerScene(source: string): string {
  const at = source.indexOf('#');
  if (at < 0) return '';
  const id = source.slice(at + 1).split('&')[0];
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : '';
}

/** Assets are user content on the app's own origin: none may run as a page of that origin. */
export const ASSET_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'";

/**
 * An explainer may run its own inline script, in a sandbox without `allow-same-origin` (so it
 * cannot read this app's storage or call its API as the app) and with every network fetch off.
 */
export const EXPLAINER_CSP =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "img-src data:; form-action 'none'; base-uri 'none'";

/** The Content-Security-Policy for a request path under /wiki-assets (still percent-encoded). */
export function assetCsp(requestPath: string): string {
  let decoded = requestPath;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return ASSET_CSP;
  }
  // Decide on the file express.static will actually serve: the decoded path, taken whole.
  const name = decoded.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
  return name === 'explainer.html' || name.endsWith('.explainer.html') ? EXPLAINER_CSP : ASSET_CSP;
}
