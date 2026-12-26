/** Pixel sizes read from file headers, so the card wall can lay pictures out before they load. */
import fs from 'node:fs';

export interface ImageSize {
  width: number;
  height: number;
}

/** Enough for any header, including the EXIF and colour profiles cameras put in front. */
const HEAD_BYTES = 512 * 1024;

function jpegSize(buf: Buffer): ImageSize | undefined {
  let turned = false;
  for (let at = 2; at + 9 < buf.length; ) {
    if (buf[at] !== 0xff) return undefined;
    const marker = buf[at + 1];
    if (marker === 0xff) {
      at += 1; // padding
      continue;
    }
    const length = buf.readUInt16BE(at + 2);
    if (marker === 0xe1 && buf.toString('latin1', at + 4, at + 10) === 'Exif\0\0') turned = isTurned(buf.subarray(at + 10, at + 2 + length));
    // Every start-of-frame marker except the ones that mean something else (DHT, JPG, DAC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = buf.readUInt16BE(at + 5);
      const width = buf.readUInt16BE(at + 7);
      return turned ? { width: height, height: width } : { width, height };
    }
    at += 2 + length;
  }
  return undefined;
}

/** True when the EXIF orientation puts the picture on its side (phones store portraits that way). */
function isTurned(tiff: Buffer): boolean {
  if (tiff.length < 14) return false;
  const le = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number) => (le ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = le ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return false;
  for (let i = 0, n = u16(ifd); i < n; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 10 > tiff.length) return false;
    if (u16(entry) === 0x0112) return u16(entry + 8) >= 5;
  }
  return false;
}

function webpSize(buf: Buffer): ImageSize | undefined {
  const kind = buf.toString('latin1', 12, 16);
  if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
  return undefined;
}

function svgSize(buf: Buffer): ImageSize | undefined {
  const tag = buf.toString('utf8', 0, 8192).match(/<svg\b[^>]*>/i)?.[0];
  if (!tag) return undefined;
  const box = tag.match(/viewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i);
  const attr = (name: string) => Number(tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)(?:px)?["']`, 'i'))?.[1]);
  const width = attr('width') || Number(box?.[1]);
  const height = attr('height') || Number(box?.[2]);
  return width > 0 && height > 0 ? { width, height } : undefined;
}

/** Width and height of an image file as it is shown; undefined when they cannot be told. */
export function imageSize(file: string): ImageSize | undefined {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const head = buf.subarray(0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0));
    const size =
      head.readUInt32BE(0) === 0x89504e47
        ? { width: head.readUInt32BE(16), height: head.readUInt32BE(20) }
        : head.readUInt16BE(0) === 0xffd8
          ? jpegSize(head)
          : head.toString('latin1', 0, 3) === 'GIF'
            ? { width: head.readUInt16LE(6), height: head.readUInt16LE(8) }
            : head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP'
              ? webpSize(head)
              : head.toString('latin1', 0, 2) === 'BM'
                ? { width: head.readInt32LE(18), height: Math.abs(head.readInt32LE(22)) }
                : svgSize(head);
    return size && size.width > 0 && size.height > 0 ? size : undefined;
  } catch {
    return undefined; // unreadable or cut short
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
