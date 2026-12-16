import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

export interface LyricLine {
  time: number; // seconds (>= 0 for synced, -1 for unsynced)
  text: string;
  isBackground?: boolean;
}

export interface TrackMetadata {
  filePath: string;
  fileName: string;
  format: string;
  title: string;
  artist: string;
  album: string;
  coverDataUrl: string | null;
  lyrics: LyricLine[];
  lyricsSynced: boolean;
  lyricsSource: 'lrc-file' | 'embedded-synced' | 'embedded-plain' | 'none';
}

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.wav',
  '.ogg',
  '.m4a',
  '.aac',
  '.opus',
]);

export function isSupportedAudioFile(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false;
  const ext = path.extname(filePath).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(ext)) return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function scanFolderQueue(selectedPath: string): {
  queue: string[];
  currentIndex: number;
} {
  const resolved = path.resolve(selectedPath);
  const dir = path.dirname(resolved);
  const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  const files: string[] = [];

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (AUDIO_EXTENSIONS.has(ext)) {
        files.push(path.join(dir, entry.name));
      }
    }
  } catch {
    return { queue: [resolved], currentIndex: 0 };
  }

  files.sort((a, b) => collator.compare(path.basename(a), path.basename(b)));
  const targetLower = resolved.toLowerCase();
  let idx = files.findIndex((f) => f.toLowerCase() === targetLower);
  if (idx === -1) {
    files.unshift(resolved);
    idx = 0;
  }
  return { queue: files, currentIndex: idx };
}

function decodeSmartText(buf: Buffer): string {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) {
    return utf8;
  }
  return buf.toString('latin1');
}

function decodeId3String(buf: Buffer, encoding: number): string {
  if (buf.length === 0) return '';
  let raw = '';
  if (encoding === 0) {
    raw = buf.toString('latin1');
  } else if (encoding === 1) {
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
      raw = buf.subarray(2).toString('utf16le');
    } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      const swapped = Buffer.allocUnsafe(buf.length - 2);
      for (let i = 2; i + 1 < buf.length; i += 2) {
        swapped[i - 2] = buf[i + 1];
        swapped[i - 1] = buf[i];
      }
      raw = swapped.toString('utf16le');
    } else {
      raw = buf.toString('utf16le');
    }
  } else if (encoding === 2) {
    const swapped = Buffer.allocUnsafe(buf.length - (buf.length % 2));
    for (let i = 0; i + 1 < buf.length; i += 2) {
      swapped[i] = buf[i + 1];
      swapped[i + 1] = buf[i];
    }
    raw = swapped.toString('utf16le');
  } else {
    raw = buf.toString('utf8');
  }
  return raw.replace(/\0+$/g, '').trim();
}

function findNullTerminator(buf: Buffer, offset: number, encoding: number): { end: number; next: number } {
  const isWide = encoding === 1 || encoding === 2;
  if (!isWide) {
    const idx = buf.indexOf(0x00, offset);
    if (idx === -1) return { end: buf.length, next: buf.length };
    return { end: idx, next: idx + 1 };
  }
  for (let i = offset; i + 1 < buf.length; i += 2) {
    if (buf[i] === 0x00 && buf[i + 1] === 0x00) {
      return { end: i, next: i + 2 };
    }
  }
  return { end: buf.length, next: buf.length };
}

function removeUnsynchronisation(buf: Buffer): Buffer {
  let count = 0;
  for (let i = 0; i + 1 < buf.length; i++) {
    if (buf[i] === 0xff && buf[i + 1] === 0x00) count++;
  }
  if (count === 0) return buf;
  const out = Buffer.allocUnsafe(buf.length - count);
  let w = 0;
  for (let i = 0; i < buf.length; i++) {
    out[w++] = buf[i];
    if (buf[i] === 0xff && i + 1 < buf.length && buf[i + 1] === 0x00) {
      i++;
    }
  }
  return out.subarray(0, w);
}

export function parseLrcContent(rawText: string): {
  lines: LyricLine[];
  synced: boolean;
} {
  const clean = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = clean.split('\n');
  let offsetMs = 0;

  const offsetMatch = clean.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
  if (offsetMatch) {
    offsetMs = parseInt(offsetMatch[1], 10) || 0;
  }

  const syncedLines: LyricLine[] = [];
  const timeTagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^\[(ti|ar|al|au|length|by|offset|re|ve|tool):/i.test(trimmed)) {
      continue;
    }

    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    timeTagRegex.lastIndex = 0;
    while ((match = timeTagRegex.exec(trimmed)) !== null) {
      const mins = parseInt(match[1], 10);
      const secs = parseInt(match[2], 10);
      let frac = 0;
      if (match[3]) {
        const fStr = match[3];
        const val = parseInt(fStr, 10);
        frac = fStr.length === 1 ? val / 10 : fStr.length === 2 ? val / 100 : val / 1000;
      }
      const totalSec = Math.max(0, mins * 60 + secs + frac - offsetMs / 1000);
      timestamps.push(totalSec);
    }

    if (timestamps.length > 0) {
      const textOnly = trimmed
        .replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '')
        .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      const isBg = /^\([^)]+\)$/.test(textOnly);
      for (const t of timestamps) {
        syncedLines.push({
          time: t,
          text: textOnly || '♪',
          isBackground: isBg,
        });
      }
    }
  }

  if (syncedLines.length > 0) {
    syncedLines.sort((a, b) => a.time - b.time);
    return { lines: syncedLines, synced: true };
  }

  const plainLines: LyricLine[] = rawLines
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\[(ti|ar|al|by|offset):/i.test(l))
    .map((text) => ({ time: -1, text }));

  return { lines: plainLines, synced: false };
}

function detectImageMime(data: Buffer, fallbackMime = 'image/jpeg'): string {
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) {
    return 'image/png';
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg';
  }
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (data.length >= 2 && data[0] === 0x42 && data[1] === 0x4d) {
    return 'image/bmp';
  }
  return fallbackMime;
}

interface ParsedTagResult {
  title?: string;
  artist?: string;
  album?: string;
  coverDataUrl?: string;
  syltLines?: LyricLine[];
  textLyrics?: string;
}

function parseSyltFrame(frame: Buffer): LyricLine[] {
  if (frame.length < 7) return [];
  const encoding = frame[0];
  // 3 bytes language, 1 byte timestamp format (1 = MPEG frames, 2 = milliseconds), 1 byte content type
  const timeFormat = frame[4];
  if (timeFormat !== 2) return []; // 2 = milliseconds (standard ID3v2 SYLT)
  const descTerm = findNullTerminator(frame, 6, encoding);
  let pos = descTerm.next;
  const lines: LyricLine[] = [];

  while (pos < frame.length) {
    const textTerm = findNullTerminator(frame, pos, encoding);
    const piece = decodeId3String(frame.subarray(pos, textTerm.end), encoding);
    pos = textTerm.next;
    if (pos + 4 > frame.length) break;
    const ms = frame.readUInt32BE(pos);
    pos += 4;
    const cleaned = piece.replace(/^\n+|\n+$/g, '').trim();
    if (cleaned) {
      lines.push({
        time: ms / 1000,
        text: cleaned,
        isBackground: /^\([^)]+\)$/.test(cleaned),
      });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function parseId3v2Buffer(buf: Buffer): ParsedTagResult {
  const res: ParsedTagResult = {};
  if (buf.length < 10 || buf.subarray(0, 3).toString('ascii') !== 'ID3') {
    return res;
  }
  const version = buf[3];
  const flags = buf[5];
  const tagSize =
    ((buf[6] & 0x7f) << 21) |
    ((buf[7] & 0x7f) << 14) |
    ((buf[8] & 0x7f) << 7) |
    (buf[9] & 0x7f);

  let tagBody = buf.subarray(10, Math.min(buf.length, 10 + tagSize));
  if ((flags & 0x80) !== 0 && version <= 3) {
    tagBody = removeUnsynchronisation(tagBody);
  }

  let offset = 0;
  if ((flags & 0x40) !== 0 && tagBody.length >= 4) {
    const extSize =
      version === 4
        ? ((tagBody[0] & 0x7f) << 21) |
          ((tagBody[1] & 0x7f) << 14) |
          ((tagBody[2] & 0x7f) << 7) |
          (tagBody[3] & 0x7f)
        : tagBody.readUInt32BE(0) + 4;
    offset += extSize;
  }

  let bestPicPriority = -1;

  while (offset < tagBody.length) {
    let frameId = '';
    let frameSize = 0;
    let frameFlags2 = 0;

    if (version === 2) {
      if (offset + 6 > tagBody.length) break;
      frameId = tagBody.subarray(offset, offset + 3).toString('ascii');
      if (!/^[A-Z0-9]{3}$/.test(frameId)) break;
      frameSize = (tagBody[offset + 3] << 16) | (tagBody[offset + 4] << 8) | tagBody[offset + 5];
      offset += 6;
    } else {
      if (offset + 10 > tagBody.length) break;
      frameId = tagBody.subarray(offset, offset + 4).toString('ascii');
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      frameSize =
        version === 4
          ? ((tagBody[offset + 4] & 0x7f) << 21) |
            ((tagBody[offset + 5] & 0x7f) << 14) |
            ((tagBody[offset + 6] & 0x7f) << 7) |
            (tagBody[offset + 7] & 0x7f)
          : tagBody.readUInt32BE(offset + 4);
      frameFlags2 = tagBody[offset + 9];
      offset += 10;
    }

    if (frameSize <= 0 || offset + frameSize > tagBody.length) break;
    let frameData = tagBody.subarray(offset, offset + frameSize);
    offset += frameSize;

    if (version === 4 && (frameFlags2 & 0x02) !== 0) {
      frameData = removeUnsynchronisation(frameData);
    }
    if (version === 4 && (frameFlags2 & 0x01) !== 0 && frameData.length > 4) {
      frameData = frameData.subarray(4);
    }
    if ((version === 4 && (frameFlags2 & 0x08) !== 0) || (version === 3 && (frameFlags2 & 0x80) !== 0)) {
      try {
        frameData = zlib.inflateSync(frameData);
      } catch {
        continue;
      }
    }

    if (frameId === 'TIT2' || frameId === 'TT2') {
      res.title = decodeId3String(frameData.subarray(1), frameData[0]);
    } else if (frameId === 'TPE1' || frameId === 'TP1') {
      res.artist = decodeId3String(frameData.subarray(1), frameData[0]);
    } else if (frameId === 'TALB' || frameId === 'TAL') {
      res.album = decodeId3String(frameData.subarray(1), frameData[0]);
    } else if (frameId === 'USLT' || frameId === 'ULT') {
      if (frameData.length > 4) {
        const enc = frameData[0];
        const descTerm = findNullTerminator(frameData, 4, enc);
        const lyricStr = decodeId3String(frameData.subarray(descTerm.next), enc);
        if (lyricStr && (!res.textLyrics || lyricStr.includes('['))) {
          res.textLyrics = lyricStr;
        }
      }
    } else if (frameId === 'SYLT' || frameId === 'SLT') {
      const parsed = parseSyltFrame(frameData);
      if (parsed.length > 0) {
        res.syltLines = parsed;
      }
    } else if (frameId === 'TXXX') {
      if (frameData.length > 2) {
        const enc = frameData[0];
        const descTerm = findNullTerminator(frameData, 1, enc);
        const key = decodeId3String(frameData.subarray(1, descTerm.end), enc).toUpperCase();
        if (key.includes('LYRIC')) {
          const val = decodeId3String(frameData.subarray(descTerm.next), enc);
          if (val) res.textLyrics = val;
        }
      }
    } else if (frameId === 'APIC' || frameId === 'PIC') {
      if (version === 2 && frameData.length > 6) {
        const enc = frameData[0];
        const picType = frameData[4];
        const descTerm = findNullTerminator(frameData, 5, enc);
        const imgBytes = frameData.subarray(descTerm.next);
        const prio = picType === 3 ? 2 : 1;
        if (imgBytes.length > 32 && prio > bestPicPriority) {
          bestPicPriority = prio;
          const mime = detectImageMime(imgBytes);
          res.coverDataUrl = `data:${mime};base64,${imgBytes.toString('base64')}`;
        }
      } else if (version >= 3 && frameData.length > 4) {
        const enc = frameData[0];
        const mimeTerm = findNullTerminator(frameData, 1, 0);
        const rawMime = frameData.subarray(1, mimeTerm.end).toString('ascii').trim();
        let pos = mimeTerm.next;
        if (pos >= frameData.length) continue;
        const picType = frameData[pos++];
        const descTerm = findNullTerminator(frameData, pos, enc);
        const imgBytes = frameData.subarray(descTerm.next);
        const prio = picType === 3 ? 2 : 1;
        if (imgBytes.length > 32 && prio > bestPicPriority) {
          bestPicPriority = prio;
          const mime = detectImageMime(imgBytes, rawMime || 'image/jpeg');
          res.coverDataUrl = `data:${mime};base64,${imgBytes.toString('base64')}`;
        }
      }
    }
  }

  return res;
}

function parseFlacFile(fd: number, fileSize: number): ParsedTagResult {
  const res: ParsedTagResult = {};
  let pos = 4; // after 'fLaC'
  const hdr = Buffer.allocUnsafe(4);
  let bestPicPrio = -1;

  while (pos + 4 <= fileSize) {
    if (fs.readSync(fd, hdr, 0, 4, pos) !== 4) break;
    const isLast = (hdr[0] & 0x80) !== 0;
    const blockType = hdr[0] & 0x7f;
    const blockLen = (hdr[1] << 16) | (hdr[2] << 8) | hdr[3];
    pos += 4;
    if (blockLen < 0 || pos + blockLen > fileSize) break;

    if (blockType === 4 && blockLen <= 4 * 1024 * 1024) {
      // VORBIS_COMMENT
      const block = Buffer.allocUnsafe(blockLen);
      fs.readSync(fd, block, 0, blockLen, pos);
      let p = 0;
      if (p + 4 <= block.length) {
        const vendorLen = block.readUInt32LE(p);
        p += 4 + vendorLen;
        if (p + 4 <= block.length) {
          const count = block.readUInt32LE(p);
          p += 4;
          for (let i = 0; i < count && p + 4 <= block.length; i++) {
            const cLen = block.readUInt32LE(p);
            p += 4;
            if (p + cLen > block.length) break;
            const entry = block.subarray(p, p + cLen).toString('utf8');
            p += cLen;
            const eq = entry.indexOf('=');
            if (eq > 0) {
              const k = entry.slice(0, eq).trim().toUpperCase();
              const v = entry.slice(eq + 1).trim();
              if (k === 'TITLE' && v) res.title = v;
              else if (k === 'ARTIST' && v) res.artist = v;
              else if (k === 'ALBUM' && v) res.album = v;
              else if ((k === 'LYRICS' || k === 'SYNCEDLYRICS' || k === 'UNSYNCEDLYRICS') && v) {
                if (!res.textLyrics || v.includes('[')) res.textLyrics = v;
              }
            }
          }
        }
      }
    } else if (blockType === 6 && blockLen <= 16 * 1024 * 1024) {
      // PICTURE
      const block = Buffer.allocUnsafe(blockLen);
      fs.readSync(fd, block, 0, blockLen, pos);
      if (block.length > 32) {
        let p = 0;
        const picType = block.readUInt32BE(p);
        p += 4;
        const mimeLen = block.readUInt32BE(p);
        p += 4;
        if (p + mimeLen + 4 <= block.length) {
          const rawMime = block.subarray(p, p + mimeLen).toString('ascii');
          p += mimeLen;
          const descLen = block.readUInt32BE(p);
          p += 4 + descLen + 16; // skip width, height, depth, colors
          if (p + 4 <= block.length) {
            const dataLen = block.readUInt32BE(p);
            p += 4;
            if (dataLen > 32 && p + dataLen <= block.length) {
              const imgBytes = block.subarray(p, p + dataLen);
              const prio = picType === 3 ? 2 : 1;
              if (prio > bestPicPrio) {
                bestPicPrio = prio;
                const mime = detectImageMime(imgBytes, rawMime || 'image/jpeg');
                res.coverDataUrl = `data:${mime};base64,${imgBytes.toString('base64')}`;
              }
            }
          }
        }
      }
    }

    pos += blockLen;
    if (isLast) break;
  }

  return res;
}

function findFolderArtwork(audioPath: string): string | null {
  const dir = path.dirname(audioPath);
  const base = path.basename(audioPath, path.extname(audioPath)).toLowerCase();
  const candidates = [
    `${base}.jpg`,
    `${base}.jpeg`,
    `${base}.png`,
    `${base}.webp`,
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'cover.bmp',
    'folder.jpg',
    'folder.png',
    'front.jpg',
    'front.png',
  ];

  try {
    const entries = fs.readdirSync(dir);
    const map = new Map<string, string>();
    for (const e of entries) map.set(e.toLowerCase(), path.join(dir, e));

    for (const cand of candidates) {
      const hit = map.get(cand);
      if (hit) {
        const stat = fs.statSync(hit);
        if (stat.isFile() && stat.size > 32 && stat.size <= 20 * 1024 * 1024) {
          const bytes = fs.readFileSync(hit);
          const mime = detectImageMime(bytes);
          return `data:${mime};base64,${bytes.toString('base64')}`;
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

function findSidecarLrc(audioPath: string): string | null {
  const dir = path.dirname(audioPath);
  const targetLrc = `${path.basename(audioPath, path.extname(audioPath)).toLowerCase()}.lrc`;

  try {
    const entries = fs.readdirSync(dir);
    for (const entry of entries) {
      if (entry.toLowerCase() === targetLrc) {
        const full = path.join(dir, entry);
        const stat = fs.statSync(full);
        if (stat.isFile() && stat.size > 0 && stat.size <= 2 * 1024 * 1024) {
          const buf = fs.readFileSync(full);
          return decodeSmartText(buf);
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function extractTrackMetadata(rawPath: string): TrackMetadata {
  const resolved = path.resolve(rawPath);
  const ext = path.extname(resolved);
  const baseName = path.basename(resolved, ext);
  const format = ext.replace('.', '').toUpperCase() || 'AUDIO';

  let parsed: ParsedTagResult = {};

  try {
    const stat = fs.statSync(resolved);
    const fd = fs.openSync(resolved, 'r');
    try {
      const magic = Buffer.allocUnsafe(12);
      const readBytes = fs.readSync(fd, magic, 0, 12, 0);
      if (readBytes >= 10 && magic.subarray(0, 3).toString('ascii') === 'ID3') {
        const tagSize =
          ((magic[6] & 0x7f) << 21) |
          ((magic[7] & 0x7f) << 14) |
          ((magic[8] & 0x7f) << 7) |
          (magic[9] & 0x7f);
        const totalRead = Math.min(stat.size, Math.min(tagSize + 10, 24 * 1024 * 1024));
        const tagBuf = Buffer.allocUnsafe(totalRead);
        fs.readSync(fd, tagBuf, 0, totalRead, 0);
        parsed = parseId3v2Buffer(tagBuf);
      } else if (readBytes >= 4 && magic.subarray(0, 4).toString('ascii') === 'fLaC') {
        parsed = parseFlacFile(fd, stat.size);
      } else if (
        readBytes >= 12 &&
        magic.subarray(0, 4).toString('ascii') === 'RIFF' &&
        magic.subarray(8, 12).toString('ascii') === 'WAVE'
      ) {
        // Scan RIFF chunks for 'ID3 ' or 'id3 ' tags inside WAV files
        let pos = 12;
        const chHdr = Buffer.allocUnsafe(8);
        while (pos + 8 <= stat.size) {
          if (fs.readSync(fd, chHdr, 0, 8, pos) !== 8) break;
          const cid = chHdr.subarray(0, 4).toString('ascii');
          const csz = chHdr.readUInt32LE(4);
          pos += 8;
          if ((cid === 'ID3 ' || cid === 'id3 ') && csz > 10 && csz <= 16 * 1024 * 1024 && pos + csz <= stat.size) {
            const id3Buf = Buffer.allocUnsafe(csz);
            fs.readSync(fd, id3Buf, 0, csz, pos);
            parsed = parseId3v2Buffer(id3Buf);
            break;
          }
          pos += csz + (csz % 2);
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Graceful fallback to filename if file tags cannot be parsed
  }

  const coverDataUrl = parsed.coverDataUrl || findFolderArtwork(resolved);

  let lyrics: LyricLine[] = [];
  let lyricsSynced = false;
  let lyricsSource: TrackMetadata['lyricsSource'] = 'none';

  // 1. Check sidecar .lrc file with exact matching song basename in the same folder
  const sidecarRaw = findSidecarLrc(resolved);
  if (sidecarRaw) {
    const lrcParsed = parseLrcContent(sidecarRaw);
    if (lrcParsed.lines.length > 0 && lrcParsed.synced) {
      lyrics = lrcParsed.lines;
      lyricsSynced = true;
      lyricsSource = 'lrc-file';
    } else if (lrcParsed.lines.length > 0 && !parsed.syltLines?.length) {
      lyrics = lrcParsed.lines;
      lyricsSynced = false;
      lyricsSource = 'lrc-file';
    }
  }

  // 2. Check embedded SYLT or LRC-formatted USLT / Vorbis LYRICS
  if (!lyricsSynced) {
    if (parsed.syltLines && parsed.syltLines.length > 0) {
      lyrics = parsed.syltLines;
      lyricsSynced = true;
      lyricsSource = 'embedded-synced';
    } else if (parsed.textLyrics) {
      const embParsed = parseLrcContent(parsed.textLyrics);
      if (embParsed.lines.length > 0 && embParsed.synced) {
        lyrics = embParsed.lines;
        lyricsSynced = true;
        lyricsSource = 'embedded-synced';
      } else if (lyrics.length === 0 && embParsed.lines.length > 0) {
        lyrics = embParsed.lines;
        lyricsSynced = false;
        lyricsSource = 'embedded-plain';
      }
    }
  }

  return {
    filePath: resolved,
    fileName: path.basename(resolved),
    format,
    title: parsed.title || baseName,
    artist: parsed.artist || 'Artista desconocido',
    album: parsed.album || '',
    coverDataUrl,
    lyrics,
    lyricsSynced,
    lyricsSource,
  };
}
