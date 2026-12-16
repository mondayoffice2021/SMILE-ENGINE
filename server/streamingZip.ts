import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import JSZip from 'jszip';
import type { Response } from 'express';

export interface ZipEntrySource {
  name: string;
  filePath: string;
}

interface PreparedZipEntry {
  filePath: string;
  nameBuf: Buffer;
  size: number;
  localHeaderOffset: bigint;
  needLocalSize64: boolean;
  needCdOffset64: boolean;
  localExtraLen: number;
  cdExtraLen: number;
}

interface CentralDirRecord {
  nameBuf: Buffer;
  crc: number;
  size: number;
  localHeaderOffset: bigint;
  needSize64: boolean;
  needOffset64: boolean;
}

// Pure-JS CRC32 fallback table if runtime Node lacks zlib.crc32
let crcTable: Uint32Array | null = null;
function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  crcTable = tbl;
  return tbl;
}

function updateCrc32(chunk: Buffer, prev: number): number {
  if (typeof (zlib as any).crc32 === 'function') {
    return (zlib as any).crc32(chunk, prev) >>> 0;
  }
  const tbl = getCrcTable();
  let c = (prev ^ 0xffffffff) >>> 0;
  for (let i = 0; i < chunk.length; i++) {
    c = tbl[(c ^ chunk[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function getDosDateTime(date: Date = new Date()): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  return {
    time: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f)
  };
}

/**
 * Sanitizes an entry path inside a ZIP archive so Windows Explorer, macOS Archive Utility,
 * 7-Zip, WinRAR, and Linux unzip all open it without path errors.
 */
function sanitizeZipEntryName(rawName: string): string {
  const normalized = rawName
    .replace(/\\/g, '/')
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .split('/')
    .map(seg => seg.trim().replace(/^\.+$/, '').replace(/[. ]+$/, ''))
    .filter(seg => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/');
  return normalized || 'file.txt';
}

function deduplicateZipName(baseName: string, usedLower: Set<string>): string {
  let candidate = baseName;
  if (!usedLower.has(candidate.toLowerCase())) {
    usedLower.add(candidate.toLowerCase());
    return candidate;
  }
  const slashIdx = baseName.lastIndexOf('/');
  const dir = slashIdx >= 0 ? baseName.slice(0, slashIdx + 1) : '';
  const file = slashIdx >= 0 ? baseName.slice(slashIdx + 1) : baseName;
  const dotIdx = file.lastIndexOf('.');
  const stem = dotIdx > 0 ? file.slice(0, dotIdx) : file;
  const ext = dotIdx > 0 ? file.slice(dotIdx) : '';

  let counter = 2;
  while (true) {
    candidate = `${dir}${stem}_${counter}${ext}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    counter++;
  }
}

/**
 * Backpressure-safe & disconnect-safe HTTP Response write.
 * Always cleans up listeners on drain, close, or error so promises never hang.
 */
function writeSafe(res: Response, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    if (res.writableEnded || res.destroyed || res.closed) {
      return reject(new Error('Client disconnected during ZIP download'));
    }

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      if (!res.writableFinished) {
        reject(new Error('Response stream closed before ZIP completed'));
      } else {
        resolve();
      }
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      res.removeListener('error', onError);
      res.removeListener('close', onClose);
      res.removeListener('drain', onDrain);
    };

    res.once('error', onError);
    res.once('close', onClose);

    const ok = res.write(chunk);
    if (ok) {
      cleanup();
      resolve();
    } else {
      res.once('drain', onDrain);
    }
  });
}

function endSafe(res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    if (res.destroyed) {
      return reject(new Error('Response stream destroyed before ZIP finished'));
    }
    if (res.writableFinished) {
      return resolve();
    }
    const onFinish = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      if (res.writableFinished) resolve();
      else reject(new Error('Response closed before finish flush'));
    };
    const cleanup = () => {
      res.removeListener('finish', onFinish);
      res.removeListener('error', onError);
      res.removeListener('close', onClose);
    };
    res.once('finish', onFinish);
    res.once('error', onError);
    res.once('close', onClose);
    res.end();
  });
}

async function computeFileCrc32(filePath: string, expectedSize: number): Promise<{ crc: number; size: number }> {
  let crc = 0;
  let size = 0;
  const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    crc = updateCrc32(buf, crc);
  }
  if (size !== expectedSize) {
    throw new Error(`Source file size changed while zipping (${size} vs ${expectedSize})`);
  }
  return { crc: crc >>> 0, size };
}

/**
 * Streams a strictly standards-compliant PKZIP (Store / method 0) archive directly
 * to an HTTP Response with O(1) memory, deterministic exact Content-Length, proper
 * sequential backpressure (`for await`), sanitized & deduplicated entry paths,
 * and compliant ZIP64 extensions when archive/entries exceed 4 GB or 65,535 files.
 */
export async function streamFilesAsZip(
  res: Response,
  zipFilename: string,
  entries: ZipEntrySource[]
): Promise<void> {
  // 1. Pre-plan layout from disk stats so we can emit exact Content-Length (prevents silent truncation!)
  const usedLower = new Set<string>();
  const prepared: PreparedZipEntry[] = [];
  let plannedOffset = 0n;
  let plannedCdSize = 0n;

  for (const entry of entries) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(entry.filePath);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    const cleanName = deduplicateZipName(sanitizeZipEntryName(entry.name), usedLower);
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const size = stat.size;

    const needLocalSize64 = size >= 0xffffffff;
    const needCdOffset64 = plannedOffset >= 0xffffffffn;
    const localExtraLen = needLocalSize64 ? 20 : 0; // 4-byte header + 8 uncomp + 8 comp
    const cdExtraDataLen = (needLocalSize64 ? 16 : 0) + (needCdOffset64 ? 8 : 0);
    const cdExtraLen = cdExtraDataLen > 0 ? 4 + cdExtraDataLen : 0;

    prepared.push({
      filePath: entry.filePath,
      nameBuf,
      size,
      localHeaderOffset: plannedOffset,
      needLocalSize64,
      needCdOffset64,
      localExtraLen,
      cdExtraLen
    });

    plannedOffset += BigInt(30 + nameBuf.length + localExtraLen) + BigInt(size);
    plannedCdSize += BigInt(46 + nameBuf.length + cdExtraLen);
  }

  if (prepared.length === 0) {
    throw new Error('No batch files found on server disk to archive');
  }

  const totalEntries = prepared.length;
  const needZip64End =
    totalEntries >= 0xffff ||
    plannedCdSize >= 0xffffffffn ||
    plannedOffset >= 0xffffffffn;

  const totalZipBytes =
    plannedOffset +
    plannedCdSize +
    (needZip64End ? 56n + 20n : 0n) +
    22n;

  // 2. Set strict binary download headers with exact Content-Length
  const safeZipName = (zipFilename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_') || 'archive.zip');
  const finalZipName = safeZipName.toLowerCase().endsWith('.zip') ? safeZipName : `${safeZipName}.zip`;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${finalZipName}"`);
  res.setHeader('Content-Length', totalZipBytes.toString());
  res.setHeader('Content-Encoding', 'identity');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Cache-Control', 'no-store, no-transform');

  const { time: dosTime, date: dosDate } = getDosDateTime();
  const centralRecords: CentralDirRecord[] = [];
  let offset = 0n;

  try {
    // 3. Stream Local File Headers + File Contents strictly sequentially
    for (const item of prepared) {
      const { crc, size } = await computeFileCrc32(item.filePath, item.size);

      // PKZIP AppNote 4.5.3: Local ZIP64 extra field is only used when local sizes are 0xffffffff
      let extraLocal = Buffer.alloc(0);
      if (item.needLocalSize64) {
        extraLocal = Buffer.alloc(20);
        extraLocal.writeUInt16LE(0x0001, 0); // ZIP64 tag
        extraLocal.writeUInt16LE(16, 2); // data size: uncomp(8) + comp(8)
        extraLocal.writeBigUInt64LE(BigInt(size), 4);
        extraLocal.writeBigUInt64LE(BigInt(size), 12);
      }

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
      localHeader.writeUInt16LE(item.needLocalSize64 ? 45 : 20, 4); // Version needed
      localHeader.writeUInt16LE(0x0800, 6); // Bit 11: UTF-8 filename encoding
      localHeader.writeUInt16LE(0, 8); // Compression method: 0 = Store
      localHeader.writeUInt16LE(dosTime, 10);
      localHeader.writeUInt16LE(dosDate, 12);
      localHeader.writeUInt32LE(crc >>> 0, 14);
      localHeader.writeUInt32LE(item.needLocalSize64 ? 0xffffffff : size, 18); // Compressed size
      localHeader.writeUInt32LE(item.needLocalSize64 ? 0xffffffff : size, 22); // Uncompressed size
      localHeader.writeUInt16LE(item.nameBuf.length, 26);
      localHeader.writeUInt16LE(extraLocal.length, 28);

      const localOffset = offset;
      await writeSafe(res, localHeader);
      await writeSafe(res, item.nameBuf);
      if (extraLocal.length > 0) await writeSafe(res, extraLocal);

      // Strictly sequential streaming via `for await` — zero race between `data` drain & `end`!
      let writtenFileBytes = 0;
      const readStream = fs.createReadStream(item.filePath, { highWaterMark: 256 * 1024 });
      for await (const chunk of readStream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        await writeSafe(res, buf);
        writtenFileBytes += buf.length;
      }

      if (writtenFileBytes !== size) {
        throw new Error(`Truncated read for ${item.filePath} (${writtenFileBytes}/${size} bytes)`);
      }

      offset += BigInt(localHeader.length + item.nameBuf.length + extraLocal.length) + BigInt(size);
      centralRecords.push({
        nameBuf: item.nameBuf,
        crc: crc >>> 0,
        size,
        localHeaderOffset: localOffset,
        needSize64: item.needLocalSize64,
        needOffset64: item.needCdOffset64
      });
    }

    // 4. Write Central Directory headers
    const centralDirOffset = offset;
    let centralDirSize = 0n;

    for (const rec of centralRecords) {
      let extraCD = Buffer.alloc(0);
      if (rec.needSize64 || rec.needOffset64) {
        const dataLen = (rec.needSize64 ? 16 : 0) + (rec.needOffset64 ? 8 : 0);
        extraCD = Buffer.alloc(4 + dataLen);
        extraCD.writeUInt16LE(0x0001, 0);
        extraCD.writeUInt16LE(dataLen, 2);
        let p = 4;
        if (rec.needSize64) {
          extraCD.writeBigUInt64LE(BigInt(rec.size), p);
          extraCD.writeBigUInt64LE(BigInt(rec.size), p + 8);
          p += 16;
        }
        if (rec.needOffset64) {
          extraCD.writeBigUInt64LE(rec.localHeaderOffset, p);
        }
      }

      const ver = rec.needSize64 || rec.needOffset64 ? 45 : 20;
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0); // Central directory signature
      cd.writeUInt16LE(ver, 4); // Version made by (MS-DOS FAT, universally compatible)
      cd.writeUInt16LE(ver, 6); // Version needed to extract
      cd.writeUInt16LE(0x0800, 8); // Bit 11: UTF-8 filename encoding
      cd.writeUInt16LE(0, 10); // Compression method: 0 = Store
      cd.writeUInt16LE(dosTime, 12);
      cd.writeUInt16LE(dosDate, 14);
      cd.writeUInt32LE(rec.crc >>> 0, 16);
      cd.writeUInt32LE(rec.needSize64 ? 0xffffffff : rec.size, 20);
      cd.writeUInt32LE(rec.needSize64 ? 0xffffffff : rec.size, 24);
      cd.writeUInt16LE(rec.nameBuf.length, 28);
      cd.writeUInt16LE(extraCD.length, 30);
      cd.writeUInt16LE(0, 32); // File comment length
      cd.writeUInt16LE(0, 34); // Disk number start
      cd.writeUInt16LE(0, 36); // Internal file attributes
      cd.writeUInt32LE(0x20, 38); // External file attributes: DOS archive bit (readable on all OSes)
      cd.writeUInt32LE(rec.needOffset64 ? 0xffffffff : Number(rec.localHeaderOffset), 42);

      await writeSafe(res, cd);
      await writeSafe(res, rec.nameBuf);
      if (extraCD.length > 0) await writeSafe(res, extraCD);
      centralDirSize += BigInt(cd.length + rec.nameBuf.length + extraCD.length);
    }

    // 5. Write ZIP64 EOCD + Locator when needed
    if (needZip64End) {
      const zip64EndOffset = centralDirOffset + centralDirSize;
      const z64Eocd = Buffer.alloc(56);
      z64Eocd.writeUInt32LE(0x06064b50, 0);
      z64Eocd.writeBigUInt64LE(44n, 4);
      z64Eocd.writeUInt16LE(45, 12);
      z64Eocd.writeUInt16LE(45, 14);
      z64Eocd.writeUInt32LE(0, 16);
      z64Eocd.writeUInt32LE(0, 20);
      z64Eocd.writeBigUInt64LE(BigInt(totalEntries), 24);
      z64Eocd.writeBigUInt64LE(BigInt(totalEntries), 32);
      z64Eocd.writeBigUInt64LE(centralDirSize, 40);
      z64Eocd.writeBigUInt64LE(centralDirOffset, 48);

      const z64Loc = Buffer.alloc(20);
      z64Loc.writeUInt32LE(0x07064b50, 0);
      z64Loc.writeUInt32LE(0, 4);
      z64Loc.writeBigUInt64LE(zip64EndOffset, 8);
      z64Loc.writeUInt32LE(1, 16);

      await writeSafe(res, z64Eocd);
      await writeSafe(res, z64Loc);
    }

    // 6. Write standard End of Central Directory (EOCD)
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(totalEntries >= 0xffff ? 0xffff : totalEntries, 8);
    eocd.writeUInt16LE(totalEntries >= 0xffff ? 0xffff : totalEntries, 10);
    eocd.writeUInt32LE(centralDirSize >= 0xffffffffn ? 0xffffffff : Number(centralDirSize), 12);
    eocd.writeUInt32LE(centralDirOffset >= 0xffffffffn ? 0xffffffff : Number(centralDirOffset), 16);
    eocd.writeUInt16LE(0, 20);

    await writeSafe(res, eocd);

    // Wait for kernel/socket finish flush before resolving so post-download cleanup never races
    await endSafe(res);
  } catch (err) {
    if (res.headersSent && !res.destroyed) {
      try {
        res.destroy(err instanceof Error ? err : new Error(String(err)));
      } catch {}
    }
    throw err;
  }
}

export function isZipFilenameOrMime(filename: string, contentType?: string): boolean {
  const ext = path.extname(filename || '').toLowerCase();
  const mime = (contentType || '').toLowerCase();
  return (
    ext === '.zip' ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'multipart/x-zip'
  );
}

/**
 * Packages a single attachment or file into a standard, transparent PKZIP (.zip) archive
 * if it is not already zipped. Preserves the original sanitized filename inside the archive.
 */
export async function packageSingleFileAsZip(
  filename: string,
  content: Buffer | string,
  contentType?: string
): Promise<{ filename: string; content: Buffer; contentType: string; zipped: boolean }> {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content ?? ''), 'utf8');
  const baseName = path.basename(String(filename || 'attachment').trim()).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_') || 'attachment';

  if (isZipFilenameOrMime(baseName, contentType)) {
    return {
      filename: baseName,
      content: buf,
      contentType: contentType || 'application/zip',
      zipped: false,
    };
  }

  const zip = new JSZip();
  zip.file(baseName, buf, { compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const zipBuf = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const ext = path.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  const outName = `${stem || 'attachment'}.zip`;

  return {
    filename: outName,
    content: zipBuf,
    contentType: 'application/zip',
    zipped: true,
  };
}
