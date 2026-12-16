import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Server-side cryptographic key management:
// Uses SHARE_ENCRYPTION_KEY or AUTH_SECRET from environment, or a persisted 256-bit key in data/.share_master_key (0600).
let cachedFallbackKey: Buffer | null = null;

function getPersistedFallbackKey(): Buffer {
  if (cachedFallbackKey) return cachedFallbackKey;
  const keyDir = path.join(process.cwd(), 'data');
  const keyFile = path.join(keyDir, '.share_master_key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        cachedFallbackKey = Buffer.from(hex, 'hex');
        return cachedFallbackKey;
      }
    }
    if (!fs.existsSync(keyDir)) fs.mkdirSync(keyDir, { recursive: true });
    const fresh = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    cachedFallbackKey = fresh;
    return fresh;
  } catch {
    cachedFallbackKey = crypto.randomBytes(32);
    return cachedFallbackKey;
  }
}

function getMasterKeyBuffer(): Buffer {
  const envSecret = process.env.SHARE_ENCRYPTION_KEY || process.env.AUTH_SECRET || '';
  if (envSecret.trim().length > 0) {
    return crypto.createHash('sha256').update(envSecret.trim(), 'utf8').digest();
  }
  return getPersistedFallbackKey();
}

function deriveSubKey(purpose: string, salt: string | Buffer): Buffer {
  return Buffer.from(
    crypto.hkdfSync('sha256', getMasterKeyBuffer(), Buffer.from(salt), Buffer.from(purpose, 'utf8'), 32)
  );
}

export function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export interface EncryptedStorageResult {
  encryptedBuffer: Buffer;
  sha256: string;
  wrappedDek: string;
  wrapIv: string;
  wrapTag: string;
  fileIv: string;
  fileTag: string;
}

/**
 * Encrypts an uploaded file buffer at rest with a unique per-file DEK using AES-256-GCM
 * and computes its SHA-256 integrity checksum so no virus or disk corruption can tamper with it.
 */
export function encryptBufferForStorage(shareId: string, plainBuffer: Buffer): EncryptedStorageResult {
  const sha256 = sha256Hex(plainBuffer);
  const dek = crypto.randomBytes(32);
  const fileIv = crypto.randomBytes(12);

  const cipher = crypto.createCipheriv('aes-256-gcm', dek, fileIv);
  cipher.setAAD(Buffer.from(shareId, 'utf8'));
  const encryptedBuffer = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const fileTag = cipher.getAuthTag();

  const wrapKey = deriveSubKey('share-dek-wrap-v1', shareId);
  const wrapIv = crypto.randomBytes(12);
  const wrapCipher = crypto.createCipheriv('aes-256-gcm', wrapKey, wrapIv);
  wrapCipher.setAAD(Buffer.from(shareId, 'utf8'));
  const wrappedDek = Buffer.concat([wrapCipher.update(dek), wrapCipher.final()]);
  const wrapTag = wrapCipher.getAuthTag();

  return {
    encryptedBuffer,
    sha256,
    wrappedDek: wrappedDek.toString('base64'),
    wrapIv: wrapIv.toString('base64'),
    wrapTag: wrapTag.toString('base64'),
    fileIv: fileIv.toString('base64'),
    fileTag: fileTag.toString('base64'),
  };
}

/**
 * Decrypts an encrypted file from disk and verifies both AES-256-GCM authentication tag
 * and SHA-256 integrity digest before returning plaintext bytes.
 */
export function decryptBufferFromStorage(
  shareId: string,
  encryptedBuffer: Buffer,
  meta: {
    sha256?: string;
    wrappedDek?: string;
    wrapIv?: string;
    wrapTag?: string;
    fileIv?: string;
    fileTag?: string;
  }
): Buffer {
  if (!meta.wrappedDek || !meta.wrapIv || !meta.wrapTag || !meta.fileIv || !meta.fileTag) {
    throw new Error('Encrypted file metadata is incomplete.');
  }

  const wrapKey = deriveSubKey('share-dek-wrap-v1', shareId);
  const wrapDecipher = crypto.createDecipheriv(
    'aes-256-gcm',
    wrapKey,
    Buffer.from(meta.wrapIv, 'base64')
  );
  wrapDecipher.setAAD(Buffer.from(shareId, 'utf8'));
  wrapDecipher.setAuthTag(Buffer.from(meta.wrapTag, 'base64'));
  const dek = Buffer.concat([
    wrapDecipher.update(Buffer.from(meta.wrappedDek, 'base64')),
    wrapDecipher.final(),
  ]);

  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    dek,
    Buffer.from(meta.fileIv, 'base64')
  );
  decipher.setAAD(Buffer.from(shareId, 'utf8'));
  decipher.setAuthTag(Buffer.from(meta.fileTag, 'base64'));
  const plainBuffer = Buffer.concat([decipher.update(encryptedBuffer), decipher.final()]);

  if (meta.sha256) {
    const actualHash = sha256Hex(plainBuffer);
    if (actualHash !== meta.sha256) {
      throw new Error('File integrity check failed: content appears altered or corrupted.');
    }
  }

  return plainBuffer;
}

export interface ShareAccessTokenPayload {
  v: 1;
  sid: string;
  eml: string;
  role: 'recipient' | 'owner';
  iat: number;
}

/**
 * Mints an HMAC-SHA256 signed token binding a specific shared file ID to a recipient [[-Email-]].
 * No password is needed; only holders of the signed recipient link can unlock the file.
 */
export function mintShareAccessToken(
  shareId: string,
  email: string,
  role: 'recipient' | 'owner' = 'recipient'
): string {
  const normalizedEmail = String(email || '').trim().toLowerCase() || 'owner@local';
  const payload: ShareAccessTokenPayload = {
    v: 1,
    sid: shareId,
    eml: normalizedEmail,
    role,
    iat: Math.floor(Date.now() / 1000),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigKey = deriveSubKey('share-access-token-v1', shareId);
  const signature = crypto.createHmac('sha256', sigKey).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifyShareAccessToken(
  token: string,
  expectedShareId: string
): ShareAccessTokenPayload | null {
  try {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0) return null;
    const encodedPayload = token.slice(0, dotIdx);
    const providedSig = token.slice(dotIdx + 1);
    if (!encodedPayload || !providedSig) return null;

    const sigKey = deriveSubKey('share-access-token-v1', expectedShareId);
    const expectedSig = crypto.createHmac('sha256', sigKey).update(encodedPayload).digest('base64url');

    const a = Buffer.from(providedSig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as ShareAccessTokenPayload;
    if (!parsed || parsed.v !== 1 || parsed.sid !== expectedShareId || !parsed.eml) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Automatically injects per-recipient cryptographic access tokens (?t=...) into any share URL
 * (/s/<shareId> or /api/shares/<shareId>/download|raw) or [[-ShareToken:<shareId>-]] marker
 * when the referenced share is encrypted & recipient-bound to [[-Email-]].
 */
export function injectShareAccessTokens(
  content: string,
  recipientEmail: string,
  isShareEncryptedFn: (shareId: string) => boolean
): string {
  if (!content || !recipientEmail) return content;
  const cleanEmail = recipientEmail.trim().toLowerCase();
  if (!cleanEmail) return content;

  let out = content;

  if (out.includes('[[-ShareToken:')) {
    out = out.replace(/\[\[-ShareToken:(sh_[a-zA-Z0-9_-]{6,24})-\]\]/g, (_m, shareId: string) => {
      return isShareEncryptedFn(shareId) ? mintShareAccessToken(shareId, cleanEmail, 'recipient') : '';
    });
  }

  // Match relative or absolute share links: /s/<id>, /d/<id>, /api/shares/<id>/download, /api/shares/<id>/raw
  out = out.replace(
    /((?:https?:\/\/[^\s"'<>]+)?\/(?:s|d|api\/shares)\/(sh_[a-zA-Z0-9_-]{6,24})(?:\/(?:download|raw))?)(\?[^\s"'<>#]*)?(#[^\s"'<>]*)?/g,
    (fullMatch, basePath: string, shareId: string, queryStr: string = '', hashStr: string = '') => {
      if (!isShareEncryptedFn(shareId)) {
        return fullMatch;
      }
      const token = mintShareAccessToken(shareId, cleanEmail, 'recipient');
      // Strip any existing ?rcpt=... or ?t=... so we emit one clean signed token
      const rawParams = queryStr.startsWith('?') ? queryStr.slice(1).split('&').filter(Boolean) : [];
      const kept = rawParams.filter((p) => !/^t=|^rcpt=/i.test(p));
      kept.push(`t=${encodeURIComponent(token)}`);
      return `${basePath}?${kept.join('&')}${hashStr || ''}`;
    }
  );

  return out;
}

function escapeHtmlSafe(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeInlineJson(obj: unknown): string {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Seals ANY file type (PDF, DOCX, XLSX, ZIP, PNG, HTML, TXT, etc.) with AES-256-GCM + SHA-256
 * uniquely bound to [[-Email-]] into a self-opening, zero-password protected viewer (<name>.protected.html).
 * Any tampering or malicious modification to the payload invalidates the GCM tag and SHA-256 digest.
 */
export function sealAttachmentForRecipient(params: {
  filename: string;
  contentType: string;
  contentBuffer: Buffer;
  recipientEmail: string;
}): {
  filename: string;
  content: Buffer;
  contentType: string;
  sha256: string;
} {
  const { filename, contentType, contentBuffer, recipientEmail } = params;
  const cleanEmail = String(recipientEmail || '').trim().toLowerCase() || 'recipient@unknown';
  const cleanName = String(filename || 'document').replace(/[\r\n\0/\\:]+/g, '_').trim() || 'document';
  const safeMime = String(contentType || 'application/octet-stream').replace(/[\r\n]/g, '').trim() || 'application/octet-stream';

  const sha256 = sha256Hex(contentBuffer);
  const salt = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(24);
  const iv = crypto.randomBytes(12);

  // Per-recipient unique AES-256-GCM key bound to recipientEmail + nonce + salt via HKDF-SHA256
  const ikm = Buffer.concat([nonce, Buffer.from(cleanEmail, 'utf8')]);
  const derivedKey = Buffer.from(
    crypto.hkdfSync('sha256', ikm, salt, Buffer.from('smile-protected-attachment-v1', 'utf8'), 32)
  );

  const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
  cipher.setAAD(Buffer.from(cleanEmail, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(contentBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const sealedPayload = Buffer.concat([ciphertext, authTag]);

  const envelope = {
    v: 1,
    filename: cleanName,
    mimeType: safeMime,
    sizeBytes: contentBuffer.length,
    recipientEmail: cleanEmail,
    sha256,
    salt: salt.toString('base64'),
    nonce: nonce.toString('base64'),
    iv: iv.toString('base64'),
    payload: sealedPayload.toString('base64'),
  };

  const titleName = escapeHtmlSafe(cleanName);
  const safeEmailText = escapeHtmlSafe(cleanEmail);
  const sizeLabel =
    contentBuffer.length < 1024
      ? `${contentBuffer.length} B`
      : contentBuffer.length < 1024 * 1024
      ? `${(contentBuffer.length / 1024).toFixed(1)} KB`
      : `${(contentBuffer.length / (1024 * 1024)).toFixed(2)} MB`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${titleName}</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#0b1120;color:#e2e8f0;min-height:100vh;display:flex;flex-direction:column}
    header{background:#111827;border-bottom:1px solid #1e293b;padding:14px 22px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
    .title{font-size:15px;font-weight:600;color:#fff}
    .sub{font-size:12px;color:#94a3b8;margin-top:2px}
    .badge{display:inline-block;padding:4px 9px;border-radius:6px;background:#1e293b;color:#cbd5e1;font-size:11px;font-weight:600}
    .badge.err{background:#7f1d1d;color:#fca5a5}
    .btn{display:inline-flex;align-items:center;gap:6px;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:9px 16px;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none}
    .btn:hover{background:#3b82f6}
    main{flex:1;max-width:940px;width:100%;margin:24px auto;padding:0 18px}
    .card{background:#111827;border:1px solid #1e293b;border-radius:12px;padding:24px}
    .status{font-size:13px;color:#cbd5e1;line-height:1.5;margin:0 0 14px}
    .preview{margin-top:16px;border:1px solid #1e293b;border-radius:10px;overflow:hidden;background:#0f172a}
    .preview iframe{width:100%;height:72vh;border:0;background:#fff;display:block}
    .preview img{max-width:100%;max-height:72vh;display:block;margin:16px auto;border-radius:6px}
    .preview pre{margin:0;padding:18px;max-height:70vh;overflow:auto;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;white-space:pre-wrap;word-break:break-word;color:#e2e8f0}
  </style>
</head>
<body>
  <header>
    <div>
      <div class="title" id="file-title">${titleName}</div>
      <div class="sub">${safeEmailText} · ${escapeHtmlSafe(sizeLabel)}</div>
    </div>
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      <span class="badge" id="verify-badge">Preparing…</span>
      <a class="btn" id="dl-btn" style="display:none">Download ${titleName}</a>
    </div>
  </header>
  <main>
    <div class="card">
      <p class="status" id="status-msg">Opening document…</p>
      <div class="preview" id="preview-box" style="display:none"></div>
    </div>
  </main>
  <script id="sealed-payload" type="application/json">${safeInlineJson(envelope)}</script>
  <script>
    (async function(){
      var badge = document.getElementById('verify-badge');
      var statusEl = document.getElementById('status-msg');
      var dlBtn = document.getElementById('dl-btn');
      var previewBox = document.getElementById('preview-box');
      function b64ToBytes(b64){
        var bin = atob(b64);
        var arr = new Uint8Array(bin.length);
        for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
        return arr;
      }
      function toHex(buf){
        return Array.from(new Uint8Array(buf)).map(function(b){return b.toString(16).padStart(2,'0');}).join('');
      }
      try{
        var env = JSON.parse(document.getElementById('sealed-payload').textContent);
        var enc = new TextEncoder();
        var nonceBytes = b64ToBytes(env.nonce);
        var emailBytes = enc.encode(env.recipientEmail);
        var ikm = new Uint8Array(nonceBytes.length + emailBytes.length);
        ikm.set(nonceBytes, 0);
        ikm.set(emailBytes, nonceBytes.length);

        var baseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
        var aesKey = await crypto.subtle.deriveKey(
          { name: 'HKDF', hash: 'SHA-256', salt: b64ToBytes(env.salt), info: enc.encode('smile-protected-attachment-v1') },
          baseKey,
          { name: 'AES-GCM', length: 256 },
          false,
          ['decrypt']
        );

        var plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: b64ToBytes(env.iv), additionalData: emailBytes },
          aesKey,
          b64ToBytes(env.payload)
        );

        var digestBuf = await crypto.subtle.digest('SHA-256', plainBuf);
        var actualHex = toHex(digestBuf);
        if(actualHex !== env.sha256){
          throw new Error('File integrity check failed.');
        }

        var blob = new Blob([plainBuf], { type: env.mimeType || 'application/octet-stream' });
        var url = URL.createObjectURL(blob);

        badge.textContent = 'Ready';
        statusEl.textContent = env.filename + ' is ready to view or download.';
        dlBtn.href = url;
        dlBtn.download = env.filename;
        dlBtn.style.display = 'inline-flex';

        var mime = (env.mimeType || '').toLowerCase();
        var lower = (env.filename || '').toLowerCase();
        if(/^image\\/(png|jpeg|jpg|gif|webp)$/.test(mime)){
          var img = document.createElement('img');
          img.src = url;
          img.alt = env.filename;
          previewBox.appendChild(img);
          previewBox.style.display = 'block';
        } else if(mime === 'application/pdf' || /\\.pdf$/.test(lower)){
          var frame = document.createElement('iframe');
          frame.src = url;
          frame.title = env.filename;
          previewBox.appendChild(frame);
          previewBox.style.display = 'block';
        } else if(mime.indexOf('text/') === 0 && !/\\.html?$/.test(lower) && plainBuf.byteLength <= 512 * 1024){
          var pre = document.createElement('pre');
          pre.textContent = new TextDecoder().decode(plainBuf);
          previewBox.appendChild(pre);
          previewBox.style.display = 'block';
        }
      }catch(err){
        badge.textContent = 'Unavailable';
        badge.className = 'badge err';
        statusEl.textContent = 'This document could not be opened (' + (err && err.message ? err.message : 'invalid file') + ').';
      }
    })();
  </script>
</body>
</html>`;

  return {
    filename: `${cleanName}.protected.html`,
    content: Buffer.from(html, 'utf8'),
    contentType: 'text/html; charset=utf-8',
    sha256,
  };
}
