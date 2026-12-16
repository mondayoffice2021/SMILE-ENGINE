import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import type express from 'express';
import type { AuthRequest } from './auth';
import {
  decryptBufferFromStorage,
  encryptBufferForStorage,
  mintShareAccessToken,
  verifyShareAccessToken,
} from './recipientCrypto';
import { packageSingleFileAsZip, isZipFilenameOrMime } from './streamingZip';

const DATA_DIR = path.join(process.cwd(), 'data');
const SHARES_DIR = path.resolve(DATA_DIR, 'file_shares');
const SHARES_META_FILE = path.join(SHARES_DIR, 'index.json');

if (!fs.existsSync(SHARES_DIR)) {
  fs.mkdirSync(SHARES_DIR, { recursive: true });
}

export interface SharedFileRecord {
  id: string;
  ownerId: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  title: string;
  description?: string;
  views: number;
  downloads: number;
  createdAt: string;
  expiresAt?: string;
  lastAccessedAt?: string;
  encrypted?: boolean;
  recipientBound?: boolean;
  sha256?: string;
  wrappedDek?: string;
  wrapIv?: string;
  wrapTag?: string;
  fileIv?: string;
  fileTag?: string;
}

const SHARE_ID_RE = /^sh_[a-zA-Z0-9_-]{6,24}$/;
const sharesMap = new Map<string, SharedFileRecord>();
let sharesLoaded = false;

function ensureSharesLoaded(): void {
  if (sharesLoaded) return;
  sharesLoaded = true;
  try {
    if (!fs.existsSync(SHARES_DIR)) fs.mkdirSync(SHARES_DIR, { recursive: true });
    if (!fs.existsSync(SHARES_META_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(SHARES_META_FILE, 'utf-8'));
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (item && typeof item.id === 'string' && SHARE_ID_RE.test(item.id)) {
          sharesMap.set(item.id, item as SharedFileRecord);
        }
      }
    }
  } catch {
    // Ignore corrupt index
  }
}

export function isEncryptedShare(shareId: string): boolean {
  ensureSharesLoaded();
  const rec = SHARE_ID_RE.test(shareId) ? sharesMap.get(shareId) : undefined;
  return Boolean(rec && rec.encrypted);
}

function persistShares(): void {
  try {
    if (!fs.existsSync(SHARES_DIR)) fs.mkdirSync(SHARES_DIR, { recursive: true });
    const tmp = `${SHARES_META_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(sharesMap.values())), 'utf-8');
    fs.renameSync(tmp, SHARES_META_FILE);
  } catch {
    // Non-fatal
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatContentDisposition(disposition: 'inline' | 'attachment', rawFilename: string): string {
  const clean = String(rawFilename || 'download').replace(/[\r\n\0/\\]+/g, '_').trim() || 'download';
  const asciiFallback = clean.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'") || 'download';
  const encoded = encodeURIComponent(clean).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function decodeMultipartFilename(raw: string): string {
  const s = String(raw || 'shared_document');
  if (/[\u0080-\u00ff]/.test(s)) {
    try {
      const converted = Buffer.from(s, 'latin1').toString('utf8');
      if (!converted.includes('\uFFFD') && converted.length > 0) {
        return converted;
      }
    } catch {}
  }
  return s;
}

function getSafeDiskPath(storedName: string): string | null {
  const base = path.basename(storedName);
  const full = path.resolve(SHARES_DIR, base);
  if (!full.startsWith(SHARES_DIR + path.sep)) return null;
  return full;
}

function resolveRequestOrigin(req: express.Request): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' ? protoHeader.split(',')[0].trim() : req.protocol || 'http';
  const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const host = typeof hostHeader === 'string' ? hostHeader.split(',')[0].trim() : 'localhost:3000';
  return `${proto}://${host}`;
}

function isExpired(rec: SharedFileRecord): boolean {
  if (!rec.expiresAt) return false;
  const ts = Date.parse(rec.expiresAt);
  return Number.isFinite(ts) && Date.now() > ts;
}

function sanitizeShareForClient(item: SharedFileRecord, origin: string, ownerEmail?: string) {
  const {
    wrappedDek: _wd,
    wrapIv: _wi,
    wrapTag: _wt,
    fileIv: _fi,
    fileTag: _ft,
    storedName: _sn,
    ...publicFields
  } = item;
  const ownerToken = item.encrypted
    ? `?t=${encodeURIComponent(mintShareAccessToken(item.id, ownerEmail || 'sender@owner', 'owner'))}`
    : '';
  const ownerPreviewUrl = `${origin}/s/${item.id}${ownerToken}`;
  const ownerDirectUrl = `${origin}/d/${item.id}${ownerToken}`;
  return {
    ...publicFields,
    sizeFormatted: formatFileSize(item.sizeBytes),
    sharePath: `/s/${item.id}`,
    directPath: `/d/${item.id}`,
    shareUrl: `${origin}/s/${item.id}`,
    directUrl: `${origin}/d/${item.id}`,
    ownerPreviewUrl,
    ownerDirectUrl,
    downloadUrl: `${origin}/api/shares/${item.id}/download`,
    expired: isExpired(item),
  };
}

const EXECUTABLE_EXT_RE = /\.(?:exe|msi|bat|cmd|com|pif|scr|vbs|vbe|js|jse|wsf|wsh|ps1|hta|jar|dll|sh)$/i;

function authorizeAndReadShare(
  req: express.Request,
  rec: SharedFileRecord
):
  | { ok: true; buffer?: Buffer; diskPath: string; token: string; verifiedEmail?: string; role?: 'recipient' | 'owner' }
  | { ok: false; status: number; title: string; message: string } {
  const diskPath = getSafeDiskPath(rec.storedName);
  if (!diskPath || !fs.existsSync(diskPath)) {
    return {
      ok: false,
      status: 404,
      title: 'File unavailable',
      message: 'This file no longer exists on the server.',
    };
  }

  if (!rec.encrypted) {
    return { ok: true, diskPath, token: '' };
  }

  const token = typeof req.query.t === 'string' ? req.query.t.trim() : '';
  const verified = verifyShareAccessToken(token, rec.id);
  if (!verified) {
    return {
      ok: false,
      status: 403,
      title: 'Access restricted',
      message: 'Please open the personal link delivered to your email to access this document.',
    };
  }

  try {
    const encryptedBuf = fs.readFileSync(diskPath);
    const plainBuf = decryptBufferFromStorage(rec.id, encryptedBuf, rec);
    return {
      ok: true,
      buffer: plainBuf,
      diskPath,
      token,
      verifiedEmail: verified.eml,
      role: verified.role,
    };
  } catch {
    return {
      ok: false,
      status: 500,
      title: 'File unavailable',
      message: 'This document could not be loaded cleanly. Please contact the sender.',
    };
  }
}

const shareDiskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(SHARES_DIR)) fs.mkdirSync(SHARES_DIR, { recursive: true });
    cb(null, SHARES_DIR);
  },
  filename: (_req, file, cb) => {
    const clean = (file.originalname || 'file.bin').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    cb(null, `file_${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${clean}`);
  },
});

const shareUpload = multer({
  storage: shareDiskStorage,
  limits: { fileSize: 250 * 1024 * 1024 }, // 250 MB per shared file
});

export function registerFileShareRoutes(app: express.Application): void {
  ensureSharesLoaded();

  // Upload a file to Online File Share (supports optional AES-256-GCM encryption bound to [[-Email-]])
  app.post('/api/shares/upload', (req: AuthRequest, res) => {
    shareUpload.single('file')(req as any, res as any, async (uploadErr: any) => {
      if (uploadErr) {
        return res.status(400).json({ success: false, error: uploadErr?.message || 'Upload rejected by server.' });
      }
      if (!req.file) {
        return res.status(400).json({ success: false, error: 'Please select a file to share.' });
      }

      const ownerId = req.user?.id || 'anonymous';
      const id = `sh_${crypto.randomBytes(6).toString('hex')}`;
      let originalName = path.basename(decodeMultipartFilename(req.file.originalname || 'shared_document'));
      let mimeType = req.file.mimetype || 'application/octet-stream';
      let sizeBytes = req.file.size || 0;
      const customTitleRaw = typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 160)
        : '';
      let customTitle = customTitleRaw || originalName;
      const description = typeof req.body?.description === 'string' && req.body.description.trim()
        ? req.body.description.trim().slice(0, 500)
        : undefined;
      const expiresDays = parseInt(String(req.body?.expiresDays || '0'), 10);
      const expiresAt = Number.isFinite(expiresDays) && expiresDays > 0
        ? new Date(Date.now() + Math.min(3650, expiresDays) * 24 * 60 * 60 * 1000).toISOString()
        : undefined;
      const encryptFlag =
        req.body?.encryptForRecipient === 'true' ||
        req.body?.encryptForRecipient === '1' ||
        req.body?.encryptForRecipient === true;
      const zipFlag =
        req.body?.zipIfNotZipped === 'true' ||
        req.body?.zipIfNotZipped === '1' ||
        req.body?.zipIfNotZipped === true;

      let storedName = path.basename(req.file.filename);
      let uploadedPath = getSafeDiskPath(storedName);

      if (zipFlag && uploadedPath && fs.existsSync(uploadedPath) && !isZipFilenameOrMime(originalName, mimeType)) {
        try {
          const rawBuf = fs.readFileSync(uploadedPath);
          const packaged = await packageSingleFileAsZip(originalName, rawBuf, mimeType);
          if (packaged.zipped) {
            const zipStoredName = `${storedName}.zip`;
            const zipPath = getSafeDiskPath(zipStoredName);
            if (!zipPath) {
              throw new Error('Invalid archive storage path.');
            }
            const tmpZip = `${zipPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
            fs.writeFileSync(tmpZip, packaged.content);
            fs.renameSync(tmpZip, zipPath);
            try {
              fs.unlinkSync(uploadedPath);
            } catch {}
            storedName = zipStoredName;
            uploadedPath = zipPath;
            originalName = packaged.filename;
            mimeType = packaged.contentType;
            sizeBytes = packaged.content.length;
            if (!customTitleRaw) {
              customTitle = packaged.filename;
            }
          }
        } catch (zipErr: any) {
          try {
            fs.unlinkSync(uploadedPath);
          } catch {}
          return res.status(500).json({
            success: false,
            error: zipErr?.message || 'Failed to package file into ZIP archive.',
          });
        }
      }

      let cryptoMeta: Partial<SharedFileRecord> = {};

      if (encryptFlag && uploadedPath && fs.existsSync(uploadedPath)) {
        try {
          const rawBuf = fs.readFileSync(uploadedPath);
          const enc = encryptBufferForStorage(id, rawBuf);
          const encFilename = `${storedName}.enc`;
          const encPath = getSafeDiskPath(encFilename);
          if (!encPath) {
            throw new Error('Invalid storage path.');
          }
          const tmpEnc = `${encPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
          fs.writeFileSync(tmpEnc, enc.encryptedBuffer);
          fs.renameSync(tmpEnc, encPath);
          try {
            fs.unlinkSync(uploadedPath);
          } catch {}
          storedName = encFilename;
          cryptoMeta = {
            encrypted: true,
            recipientBound: true,
            sha256: enc.sha256,
            wrappedDek: enc.wrappedDek,
            wrapIv: enc.wrapIv,
            wrapTag: enc.wrapTag,
            fileIv: enc.fileIv,
            fileTag: enc.fileTag,
          };
        } catch (encErr: any) {
          try {
            fs.unlinkSync(uploadedPath);
          } catch {}
          return res.status(500).json({
            success: false,
            error: encErr?.message || 'Failed to encrypt uploaded file.',
          });
        }
      }

      const record: SharedFileRecord = {
        id,
        ownerId,
        originalName,
        storedName,
        mimeType,
        sizeBytes,
        title: customTitle,
        description,
        views: 0,
        downloads: 0,
        createdAt: new Date().toISOString(),
        expiresAt,
        ...cryptoMeta,
      };

      sharesMap.set(id, record);
      persistShares();

      const origin = resolveRequestOrigin(req);
      res.json({
        success: true,
        share: sanitizeShareForClient(record, origin, req.user?.email),
      });
    });
  });

  // List shared files
  app.get('/api/shares', (req: AuthRequest, res) => {
    ensureSharesLoaded();
    const origin = resolveRequestOrigin(req);
    const list = Array.from(sharesMap.values())
      .filter((item) => {
        if (req.user?.role === 'admin') return true;
        if (req.user) return item.ownerId === req.user.id || item.ownerId === 'anonymous';
        return item.ownerId === 'anonymous';
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((item) => sanitizeShareForClient(item, origin, req.user?.email));

    res.json({ success: true, shares: list });
  });

  // Delete shared file to free disk space
  app.delete('/api/shares/:id', (req: AuthRequest, res) => {
    ensureSharesLoaded();
    const id = String(req.params.id || '');
    if (!SHARE_ID_RE.test(id)) return res.status(400).json({ success: false, error: 'Invalid share ID' });
    const rec = sharesMap.get(id);
    if (!rec) return res.status(404).json({ success: false, error: 'Shared file not found' });

    if (req.user && req.user.role !== 'admin' && rec.ownerId !== req.user.id && rec.ownerId !== 'anonymous') {
      return res.status(403).json({ success: false, error: 'Access denied' });
    }

    const diskPath = getSafeDiskPath(rec.storedName);
    if (diskPath && fs.existsSync(diskPath)) {
      try { fs.unlinkSync(diskPath); } catch {}
    }
    sharesMap.delete(id);
    persistShares();
    res.json({ success: true });
  });

  // Download shared file (tracked + decrypted & verified on the fly for encrypted shares)
  app.get('/api/shares/:id/download', (req, res) => {
    ensureSharesLoaded();
    const id = String(req.params.id || '');
    if (!SHARE_ID_RE.test(id)) return res.status(404).send('File link not found.');
    const rec = sharesMap.get(id);
    if (!rec || isExpired(rec)) return res.status(410).send('This shared file link has expired or been removed.');

    const authRes = authorizeAndReadShare(req, rec);
    if ('status' in authRes) {
      return res.status(authRes.status).send(authRes.message);
    }

    rec.downloads += 1;
    rec.lastAccessedAt = new Date().toISOString();
    persistShares();

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    if (authRes.buffer) {
      res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', formatContentDisposition('attachment', rec.originalName));
      return res.send(authRes.buffer);
    }
    return res.download(authRes.diskPath, rec.originalName);
  });

  // Inline safe preview stream (images, PDFs, plain text — never executes uploaded HTML/SVG on app origin)
  app.get('/api/shares/:id/raw', (req, res) => {
    ensureSharesLoaded();
    const id = String(req.params.id || '');
    if (!SHARE_ID_RE.test(id)) return res.status(404).send('Not found');
    const rec = sharesMap.get(id);
    if (!rec || isExpired(rec)) return res.status(410).send('Expired');

    const authRes = authorizeAndReadShare(req, rec);
    if ('status' in authRes) {
      return res.status(authRes.status).send(authRes.message);
    }

    const mime = (rec.mimeType || '').toLowerCase();
    const ext = path.extname(rec.originalName).toLowerCase();
    const isPdf = mime === 'application/pdf' || ext === '.pdf';
    const isSafeRasterImage = /^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime);
    const isPlainText = mime === 'text/plain' || ext === '.txt' || ext === '.csv';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    if (isPdf) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', formatContentDisposition('inline', rec.originalName));
      return authRes.buffer ? res.send(authRes.buffer) : fs.createReadStream(authRes.diskPath).pipe(res);
    }
    if (isSafeRasterImage) {
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', formatContentDisposition('inline', rec.originalName));
      return authRes.buffer ? res.send(authRes.buffer) : fs.createReadStream(authRes.diskPath).pipe(res);
    }
    if (isPlainText) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', formatContentDisposition('inline', rec.originalName));
      return authRes.buffer ? res.send(authRes.buffer) : fs.createReadStream(authRes.diskPath).pipe(res);
    }

    if (authRes.buffer) {
      res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', formatContentDisposition('attachment', rec.originalName));
      return res.send(authRes.buffer);
    }
    return res.download(authRes.diskPath, rec.originalName);
  });

  // Direct backend open/download link (/d/:id) for in-house documents (PDFs/images open directly; docs/ZIPs download directly; executables go to /s/:id confirmation page)
  app.get('/d/:id', (req, res) => {
    ensureSharesLoaded();
    const id = String(req.params.id || '');
    const rec = SHARE_ID_RE.test(id) ? sharesMap.get(id) : undefined;
    if (!rec || isExpired(rec)) {
      return res.status(404).send('This shared file link has expired or been removed.');
    }

    const authRes = authorizeAndReadShare(req, rec);
    if ('status' in authRes) {
      return res.status(authRes.status).send(authRes.message);
    }

    // Executables always show the explicit viewer page rather than direct unprompted download
    if (EXECUTABLE_EXT_RE.test(rec.originalName)) {
      const tokenQs = authRes.token ? `?t=${encodeURIComponent(authRes.token)}` : '';
      return res.redirect(302, `/s/${encodeURIComponent(rec.id)}${tokenQs}`);
    }

    const mime = (rec.mimeType || '').toLowerCase();
    const ext = path.extname(rec.originalName).toLowerCase();
    const forceDownload = req.query.dl === '1' || req.query.download === '1';
    const isInlineViewable =
      !forceDownload &&
      (mime === 'application/pdf' ||
        ext === '.pdf' ||
        /^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime) ||
        mime === 'text/plain' ||
        ext === '.txt' ||
        ext === '.csv');

    if (isInlineViewable) {
      rec.views += 1;
    } else {
      rec.downloads += 1;
    }
    rec.lastAccessedAt = new Date().toISOString();
    persistShares();

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');

    if (isInlineViewable) {
      const outMime =
        ext === '.pdf'
          ? 'application/pdf'
          : ext === '.txt' || ext === '.csv'
          ? 'text/plain; charset=utf-8'
          : mime || 'application/octet-stream';
      res.setHeader('Content-Type', outMime);
      res.setHeader('Content-Disposition', formatContentDisposition('inline', rec.originalName));
      return authRes.buffer ? res.send(authRes.buffer) : fs.createReadStream(authRes.diskPath).pipe(res);
    }

    if (authRes.buffer) {
      res.setHeader('Content-Type', rec.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', formatContentDisposition('attachment', rec.originalName));
      return res.send(authRes.buffer);
    }
    return res.download(authRes.diskPath, rec.originalName);
  });

  // Public Google Drive / OneDrive-style Document Share Viewer Page
  app.get('/s/:id', (req, res) => {
    ensureSharesLoaded();
    const id = String(req.params.id || '');
    const rec = SHARE_ID_RE.test(id) ? sharesMap.get(id) : undefined;

    if (!rec || isExpired(rec)) {
      return res.status(404).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Shared File Unavailable</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#0f172a; color:#e2e8f0; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
    .card { max-width:440px; width:100%; background:#1e293b; border:1px solid #334155; border-radius:14px; padding:32px; text-align:center; }
    h1 { margin:0 0 8px; font-size:20px; color:#fff; }
    p { margin:0; font-size:14px; color:#94a3b8; line-height:1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Link unavailable or expired</h1>
    <p>This shared file link has expired or been removed by the sender.</p>
  </div>
</body>
</html>`);
    }

    const authRes = authorizeAndReadShare(req, rec);
    if ('status' in authRes) {
      return res.status(authRes.status).send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(authRes.title)}</title>
  <style>
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#0b1120; color:#e2e8f0; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
    .card { max-width:480px; width:100%; background:#111827; border:1px solid #1e293b; border-radius:14px; padding:32px; text-align:center; }
    h1 { margin:0 0 10px; font-size:20px; color:#fff; }
    p { margin:0; font-size:14px; color:#94a3b8; line-height:1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(authRes.title)}</h1>
    <p>${escapeHtml(authRes.message)}</p>
  </div>
</body>
</html>`);
    }

    rec.views += 1;
    rec.lastAccessedAt = new Date().toISOString();
    persistShares();

    const ext = path.extname(rec.originalName).toLowerCase();
    const mime = (rec.mimeType || '').toLowerCase();
    const isPdf = mime === 'application/pdf' || ext === '.pdf';
    const isImage = /^image\/(png|jpeg|jpg|gif|webp)$/i.test(mime);
    const isText = mime === 'text/plain' || ext === '.txt' || ext === '.csv';

    const safeTitle = escapeHtml(rec.title || rec.originalName);
    const safeName = escapeHtml(rec.originalName);
    const safeDesc = rec.description ? `<p class="desc">${escapeHtml(rec.description)}</p>` : '';
    const sizeStr = formatFileSize(rec.sizeBytes);
    const dateStr = new Date(rec.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    const tokenQs = authRes.token ? `?t=${encodeURIComponent(authRes.token)}` : '';
    const rawUrl = `/api/shares/${encodeURIComponent(rec.id)}/raw${tokenQs}`;
    const dlUrl = `/api/shares/${encodeURIComponent(rec.id)}/download${tokenQs}`;
    const extLabel = (ext.replace('.', '') || 'FILE').toUpperCase();

    let previewHtml = '';
    if (isImage) {
      previewHtml = `<div class="preview preview-img"><img src="${rawUrl}" alt="${safeName}" /></div>`;
    } else if (isPdf) {
      previewHtml = `<div class="preview preview-pdf"><iframe src="${rawUrl}" title="${safeName}"></iframe></div>`;
    } else if (isText && rec.sizeBytes <= 256 * 1024) {
      let snippet = '';
      if (authRes.buffer) {
        snippet = escapeHtml(authRes.buffer.toString('utf-8').slice(0, 12000));
      } else if (authRes.diskPath && fs.existsSync(authRes.diskPath)) {
        try {
          snippet = escapeHtml(fs.readFileSync(authRes.diskPath, 'utf-8').slice(0, 12000));
        } catch {}
      }
      if (snippet) {
        previewHtml = `<div class="preview preview-text"><pre>${snippet}</pre></div>`;
      }
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, private');
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} — Shared Document</title>
  <style>
    * { box-sizing: border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif; background:#0b1120; color:#e2e8f0; min-height:100vh; display:flex; flex-direction:column; }
    header { background:#111827; border-bottom:1px solid #1e293b; padding:14px 24px; display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; }
    .file-head { display:flex; align-items:center; gap:12px; min-width:0; }
    .badge { background:#1d4ed8; color:#fff; font-weight:700; font-size:11px; padding:6px 10px; border-radius:8px; letter-spacing:0.04em; flex-shrink:0; }
    .titles { min-width:0; }
    .title { font-size:16px; font-weight:600; color:#fff; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .meta { font-size:12px; color:#94a3b8; margin-top:2px; }
    .dl-btn { display:inline-flex; align-items:center; gap:8px; background:#2563eb; color:#fff; text-decoration:none; font-weight:600; font-size:14px; padding:10px 18px; border-radius:9px; transition:background 0.15s; white-space:nowrap; }
    .dl-btn:hover { background:#3b82f6; }
    main { flex:1; max-width:980px; width:100%; margin:28px auto; padding:0 20px; }
    .desc { background:#111827; border:1px solid #1e293b; border-radius:10px; padding:14px 16px; font-size:14px; color:#cbd5e1; margin:0 0 18px; line-height:1.6; }
    .preview { background:#111827; border:1px solid #1e293b; border-radius:12px; overflow:hidden; }
    .preview-img { padding:24px; text-align:center; background:#0f172a; }
    .preview-img img { max-width:100%; max-height:72vh; border-radius:8px; }
    .preview-pdf iframe { width:100%; height:76vh; border:0; background:#fff; display:block; }
    .preview-text { padding:20px; max-height:72vh; overflow:auto; }
    .preview-text pre { margin:0; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:13px; color:#e2e8f0; white-space:pre-wrap; word-break:break-word; line-height:1.55; }
    .empty-card { background:#111827; border:1px solid #1e293b; border-radius:14px; padding:48px 24px; text-align:center; }
    .empty-card h2 { margin:0 0 8px; font-size:18px; color:#fff; }
    .empty-card p { margin:0 0 22px; font-size:14px; color:#94a3b8; }
  </style>
</head>
<body>
  <header>
    <div class="file-head">
      <div class="badge">${escapeHtml(extLabel)}</div>
      <div class="titles">
        <div class="title">${safeTitle}</div>
        <div class="meta">${safeName} · ${sizeStr} · Shared ${dateStr}</div>
      </div>
    </div>
    <a class="dl-btn" href="${dlUrl}">Download File (${sizeStr})</a>
  </header>
  <main>
    ${safeDesc}
    ${previewHtml || `<div class="empty-card">
      <h2>Ready to download</h2>
      <p>${safeName} (${sizeStr}) is ready for download.</p>
      <a class="dl-btn" href="${dlUrl}">Download ${safeName}</a>
    </div>`}
  </main>
</body>
</html>`);
  });
}
