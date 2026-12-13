/**
 * Note packs: one or more notes plus the assets they show, in a single JSON text file
 * (`.mdpack`) that one MDTool user sends another by chat or mail. Shared by the server, the CLI
 * and the web client, so all three agree on the format, the limits and what a preview shows.
 */

export const PACK_FORMAT = 'mdtool-note-pack';
export const PACK_VERSION = 1;
export const PACK_EXTENSION = '.mdpack';

/** What the receiving side accepts; the sending side refuses to build anything larger. */
export const PACK_LIMITS = {
  /** The whole file as text (base64 included). Also the JSON body limit of the import route. */
  maxPackBytes: 32 * 1024 * 1024,
  maxNotes: 20,
  maxNoteBytes: 512 * 1024,
  maxAssets: 100,
  /** One asset, decoded. */
  maxAssetBytes: 10 * 1024 * 1024,
  /** All assets together, decoded. */
  maxAssetTotalBytes: 20 * 1024 * 1024,
  maxPathLength: 200,
  maxSignatureLength: 40,
  maxLinkRefs: 500,
  maxLinkRefLength: 200,
} as const;

/** Frontmatter value written for a sender who left the signature empty. */
export const UNSIGNED = '未署名';

/** The file as written to disk. Every path is relative to the wiki root, with `/` separators. */
export interface NotePackFile {
  format: typeof PACK_FORMAT;
  version: number;
  /** When the file was made (ISO 8601, UTC, whole seconds). */
  exportedAt: string;
  /** Signature the sender typed; may be empty. */
  from: string;
  notes: Array<{ path: string; content: string }>;
  /** Files under assets/ that the notes reference, base64-encoded. */
  assets: Array<{ path: string; data: string }>;
  /** `[[slug]]` targets the notes link to that are not in the pack. */
  linksNotIncluded: string[];
}

/**
 * Remove control and invisible formatting characters (including bidi overrides), fold to one
 * line and cut to a short length. Used for the signature on both sides.
 */
export function cleanSignature(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const oneLine = raw
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[\p{Cf}\p{Cs}\p{Co}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(oneLine).slice(0, PACK_LIMITS.maxSignatureLength).join('').trim();
}

export interface ExportPlanNote {
  path: string;
  title: string;
  size: number;
}

/** What the share dialog shows before the file is made. */
export interface ExportPlan {
  /** The note the sender picked. */
  note: ExportPlanNote & { slug: string };
  /** Notes the picked note links to with [[slug]] that exist in this wiki; each may be included. */
  linkedNotes: Array<ExportPlanNote & { ref: string; included: boolean }>;
  /** Every note that would go into the file (the picked one first). */
  notes: ExportPlanNote[];
  assets: Array<{ path: string; size: number }>;
  /**
   * Asset references the pack cannot carry (they will show broken on the other side), with why:
   * no such file here, or a file name a pack may not hold.
   */
  missingAssets: Array<{ note: string; ref: string; reason: string }>;
  /** [[slug]] targets that stay out of the file. */
  linksNotIncluded: string[];
  /** Size of the file that would be written. */
  totalBytes: number;
  fileName: string;
  /** Signature remembered from last time. */
  signature: string;
  /** Things the sender may not want to send, e.g. their home folder written in a note. */
  warnings: string[];
  /** Set when the file cannot be made as chosen (too many notes, too large…). */
  problem?: string;
}

export type IncomingAssetStatus = 'new' | 'same' | 'renamed';

/** What the receiver sees before deciding; the CLI prints the same. */
export interface PackSummary {
  /** Staging id (web only; the CLI does not stage). */
  id?: string;
  version: number;
  exportedAt: string;
  /** Signature as the sender wrote it, cleaned; empty when unsigned. */
  from: string;
  /** Today's date, written to `shared_received` on save. */
  received: string;
  notes: Array<{
    path: string;
    title: string;
    size: number;
    /** Where it is saved: `path`, or a new free name when it clashes and both are kept. */
    savePath: string;
    /** An existing note blocks `path`: the same path, or another note answering to the same [[name]]. */
    clash?: { path: string; reason: 'same_path' | 'same_name' };
    /** The note exactly as it would be saved (provenance written), asset links as in the pack. */
    content: string;
  }>;
  assets: Array<{
    path: string;
    size: number;
    /** new: written; same: identical file already there, reused; renamed: a different file is there. */
    status: IncomingAssetStatus;
    savePath: string;
  }>;
  linksNotIncluded: Array<{ ref: string; /** A note of this wiki that the link would reach. */ localPath?: string }>;
  /** Asset references in the notes that the pack does not carry. */
  missingAssets: string[];
  totalBytes: number;
}

export interface PackSaveResult {
  notes: Array<{ path: string; savePath: string }>;
  assets: Array<{ path: string; savePath: string; status: IncomingAssetStatus }>;
  indexUpdated: boolean;
  committed: boolean;
  hash?: string;
}

/** Bytes as a short human string (B / KB / MB). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
