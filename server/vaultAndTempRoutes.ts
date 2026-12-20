import fs from 'fs';
import path from 'path';
import readline from 'readline';
import crypto from 'crypto';
import multer from 'multer';
import express from 'express';
import { dbSecretVault, dbTempStorage, dbCloudFiles, dbCheckpoints, dbMaintenance, TEMP_STORAGE_DIR, CLOUD_FILES_DIR } from './db';
import { extractNormalizedEmailsFromText } from '../services/emailSanitizer';
import type { AuthRequest } from './auth';

interface ChunkUploadSession {
  id: string;
  originalName: string;
  fileSize: number;
  totalChunks: number;
  chunkSize: number;
  sourceTab: string;
  clearPreviousDb: boolean;
  kind: 'cloud' | 'temp' | 'ephemeral';
  userId: string;
  partPath: string;
  receivedChunks: Set<number>;
  createdAtMs: number;
  updatedAtMs: number;
}

interface EphemeralStagedFile {
  token: string;
  filePath: string;
  originalName: string;
  createdAtMs: number;
}

const chunkUploadSessions = new Map<string, ChunkUploadSession>();
const ephemeralStagedFiles = new Map<string, EphemeralStagedFile>();

function cleanupStaleChunkState() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, sess] of chunkUploadSessions.entries()) {
    if (sess.updatedAtMs < cutoff) {
      chunkUploadSessions.delete(id);
      if (fs.existsSync(sess.partPath)) {
        try { fs.unlinkSync(sess.partPath); } catch {}
      }
    }
  }
  for (const [token, item] of ephemeralStagedFiles.entries()) {
    if (item.createdAtMs < cutoff) {
      ephemeralStagedFiles.delete(token);
      if (fs.existsSync(item.filePath)) {
        try { fs.unlinkSync(item.filePath); } catch {}
      }
    }
  }
}

export function consumeEphemeralStagedFile(token: string): { filePath: string; originalName: string } | undefined {
  const rec = ephemeralStagedFiles.get(token);
  if (!rec) return undefined;
  ephemeralStagedFiles.delete(token);
  if (!fs.existsSync(rec.filePath)) return undefined;
  return { filePath: rec.filePath, originalName: rec.originalName };
}

// Multer storage for zero-RAM cloud temporary uploads
const tempStorageEngine = multer.diskStorage({
  destination: (req: any, file: any, cb: any) => {
    if (!fs.existsSync(TEMP_STORAGE_DIR)) {
      fs.mkdirSync(TEMP_STORAGE_DIR, { recursive: true });
    }
    cb(null, TEMP_STORAGE_DIR);
  },
  filename: (req: any, file: any, cb: any) => {
    const cleanOriginalName = (file.originalname || 'upload.txt').replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `temp_${Date.now()}_${cleanOriginalName}`);
  }
});

const tempUpload = multer({
  storage: tempStorageEngine,
  limits: {
    fileSize: 1024 * 1024 * 500 // 500 MB max temp file
  }
});

// Multer storage for persistent Cloud File Hub
const cloudFileStorageEngine = multer.diskStorage({
  destination: (req: any, file: any, cb: any) => {
    if (!fs.existsSync(CLOUD_FILES_DIR)) {
      fs.mkdirSync(CLOUD_FILES_DIR, { recursive: true });
    }
    cb(null, CLOUD_FILES_DIR);
  },
  filename: (req: any, file: any, cb: any) => {
    const cleanOriginalName = (file.originalname || 'cloud_file.txt').replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `cfile_${Date.now()}_${cleanOriginalName}`);
  }
});

const cloudFileUpload = multer({
  storage: cloudFileStorageEngine,
  limits: {
    fileSize: 1024 * 1024 * 500 // 500 MB max cloud file
  }
});

export function registerVaultAndTempRoutes(app: express.Application) {
  // --- Zero-RAM Cloud Temp Storage Routes ---

  // Upload file directly to server disk
  app.post('/api/cloud-temp/upload', (req: AuthRequest, res) => {
    tempUpload.single('file')(req as any, res as any, async (uploadErr: any) => {
      if (uploadErr) {
        console.error('[Cloud Temp Storage] Multer Error:', uploadErr?.message || uploadErr);
        return res.status(400).json({ error: uploadErr?.message || 'File upload rejected by server' });
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'No file uploaded' });
        }

      const originalName = req.file.originalname || 'uploaded_data.txt';
      const diskFilePath = req.file.path;

      const record = await dbTempStorage.registerTempFile(originalName, diskFilePath);

      const sizeKb = (record.fileSizeBytes / 1024).toFixed(1);
      const sizeFormatted = record.fileSizeBytes > 1024 * 1024 
        ? `${(record.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB` 
        : `${sizeKb} KB`;

      res.json({
        success: true,
        tempId: record.id,
        filename: record.originalName,
        fileSizeBytes: record.fileSizeBytes,
        sizeFormatted,
        totalLines: record.totalLines,
        previewLines: record.previewLines
      });
      } catch (err: any) {
        console.error('[Cloud Temp Storage] Upload Error:', err?.message || err);
        res.status(500).json({ error: err?.message || 'Failed to save temporary file to cloud' });
      }
    });
  });

  // Read a chunk of lines from temp file without loading whole file into memory
  app.get('/api/cloud-temp/:tempId/lines', async (req, res) => {
    try {
      const { tempId } = req.params;
      const offset = parseInt(req.query.offset as string) || 0;
      const limit = Math.min(100000, parseInt(req.query.limit as string) || 10000);

      const chunk = await dbTempStorage.getChunk(tempId, offset, limit);
      res.json({
        success: true,
        ...chunk
      });
    } catch (err: any) {
      res.status(404).json({ error: err?.message || 'Failed to read lines from temporary storage' });
    }
  });

  // Delete temp file after sorting completes or user resets
  app.delete('/api/cloud-temp/:tempId', (req, res) => {
    try {
      const { tempId } = req.params;
      const deleted = dbTempStorage.deleteTempFile(tempId);
      res.json({ success: deleted });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete temporary file' });
    }
  });

  // --- Secret Cloud Vault Routes ---

  // Save secretly to Cloud Vault with Name & Password
  app.post('/api/vault/save', (req: AuthRequest, res) => {
    try {
      const { vaultName, password, category, data, itemCount, notes } = req.body || {};
      if (!vaultName || !vaultName.trim()) {
        return res.status(400).json({ error: 'Vault Name is required' });
      }
      if (!password || password.length < 4) {
        return res.status(400).json({ error: 'Secret password must be at least 4 characters long' });
      }
      if (!data) {
        return res.status(400).json({ error: 'No data provided to save in vault' });
      }

      const userId = req.user?.id || 'anonymous';
      const userEmail = req.user?.email || 'guest@vault.local';

      const result = dbSecretVault.saveVault({
        userId,
        userEmail,
        vaultName,
        password,
        category: category || 'general',
        data,
        itemCount: typeof itemCount === 'number' ? itemCount : (Array.isArray(data) ? data.length : 0),
        notes
      });

      res.json({
        success: true,
        vault: result,
        message: 'Successfully encrypted and stored in secret cloud vault'
      });
    } catch (err: any) {
      console.error('[Vault API] Save Error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to save to secret vault' });
    }
  });

  // Unlock and retrieve vault contents using secret password
  app.post('/api/vault/unlock', (req: AuthRequest, res) => {
    try {
      const { vaultId, password } = req.body || {};
      if (!vaultId || !password) {
        return res.status(400).json({ error: 'Vault ID and Secret Password are required' });
      }

      const unlocked = dbSecretVault.unlockVault(vaultId, password);
      res.json({
        success: true,
        vault: unlocked
      });
    } catch (err: any) {
      res.status(401).json({ error: err?.message || 'Failed to decrypt vault. Incorrect password.' });
    }
  });

  // List all secret vaults (metadata only)
  app.get('/api/vault/list', (req: AuthRequest, res) => {
    try {
      const userId = req.user?.id;
      const vaults = dbSecretVault.listVaults(userId);
      res.json({ success: true, vaults });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to list vaults' });
    }
  });

  // Delete a secret vault (requires password or admin role)
  app.delete('/api/vault/:id', (req: AuthRequest, res) => {
    try {
      const id = String(req.params.id);
      const password = typeof req.body?.password === 'string' ? req.body.password : undefined;
      const isAdmin = req.user?.role === 'admin';

      const deleted = dbSecretVault.deleteVault(id, password, isAdmin);
      res.json({ success: deleted });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || 'Failed to delete vault' });
    }
  });

  // --- Persistent Cloud File Hub Routes ---

  // Upload file to persistent Cloud File Hub
  app.post('/api/cloud-files/upload', (req: AuthRequest, res) => {
    cloudFileUpload.single('file')(req as any, res as any, async (uploadErr: any) => {
      if (uploadErr) {
        console.error('[Cloud File Hub] Multer Error:', uploadErr?.message || uploadErr);
        return res.status(400).json({ error: uploadErr?.message || 'File upload rejected by server' });
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'No file uploaded' });
        }

        const originalName = req.file.originalname || 'uploaded_leads.txt';
        const diskFilePath = req.file.path;
        const sourceTab = req.body?.sourceTab || 'global';
        const userId = req.user?.id || 'anonymous';
        const clearPreviousDb = req.body?.clearPreviousDb === true || req.body?.clearPreviousDb === 'true';

        if (clearPreviousDb) {
          dbMaintenance.clearLeadDatabase({ excludeDiskPath: diskFilePath });
        }

        const record = await dbCloudFiles.registerCloudFile(originalName, diskFilePath, sourceTab, userId);

        res.json({
          success: true,
          file: record
        });
      } catch (err: any) {
        console.error('[Cloud File Hub] Upload Error:', err?.message || err);
        res.status(500).json({ error: err?.message || 'Failed to register cloud file' });
      }
    });
  });

  // Chunked Binary Upload Pipeline (bypasses proxy 32MB request limits & handles transient drops)
  app.post('/api/cloud-files/upload-chunk/init', (req: AuthRequest, res) => {
    try {
      cleanupStaleChunkState();
      const { filename, fileSize, totalChunks, chunkSize, sourceTab, clearPreviousDb, kind } = req.body || {};
      const cleanOrig = (typeof filename === 'string' && filename.trim()) ? filename.trim() : 'uploaded_leads.txt';
      const safeFileSize = Math.max(0, Number(fileSize) || 0);
      const safeTotalChunks = Math.max(1, Math.min(4000, Math.floor(Number(totalChunks) || 1)));
      const safeChunkSize = Math.max(64 * 1024, Math.min(10 * 1024 * 1024, Math.floor(Number(chunkSize) || 2 * 1024 * 1024)));
      const normalizedKind: ChunkUploadSession['kind'] =
        kind === 'temp' ? 'temp' : kind === 'ephemeral' ? 'ephemeral' : 'cloud';

      if (safeFileSize > 1024 * 1024 * 500) {
        return res.status(413).json({ error: 'File exceeds maximum 500 MB upload limit' });
      }

      if (!fs.existsSync(TEMP_STORAGE_DIR)) {
        fs.mkdirSync(TEMP_STORAGE_DIR, { recursive: true });
      }

      const sessionId = `chk_${crypto.randomUUID().slice(0, 14)}`;
      const safeExtName = cleanOrig.replace(/[^a-zA-Z0-9.-]/g, '_');
      const partPath = path.join(TEMP_STORAGE_DIR, `${sessionId}_${safeExtName}`);
      fs.writeFileSync(partPath, Buffer.alloc(0));

      chunkUploadSessions.set(sessionId, {
        id: sessionId,
        originalName: cleanOrig,
        fileSize: safeFileSize,
        totalChunks: safeTotalChunks,
        chunkSize: safeChunkSize,
        sourceTab: typeof sourceTab === 'string' && sourceTab.trim() ? sourceTab.trim() : 'global',
        clearPreviousDb: clearPreviousDb === true || clearPreviousDb === 'true',
        kind: normalizedKind,
        userId: req.user?.id || 'anonymous',
        partPath,
        receivedChunks: new Set<number>(),
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      });

      res.json({ success: true, sessionId, totalChunks: safeTotalChunks, chunkSize: safeChunkSize });
    } catch (err: any) {
      console.error('[Chunk Upload] Init error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to initialize chunk upload' });
    }
  });

  app.post(
    '/api/cloud-files/upload-chunk/:sessionId',
    express.raw({ type: '*/*', limit: '12mb' }),
    async (req: AuthRequest, res) => {
      try {
        const sessionId = String(req.params.sessionId || '');
        const session = chunkUploadSessions.get(sessionId);
        if (!session) {
          return res.status(404).json({ error: 'Upload session not found or expired' });
        }

        const idxRaw = req.headers['x-chunk-index'] ?? req.query.index;
        const offsetRaw = req.headers['x-chunk-offset'] ?? req.query.offset;
        const chunkIndex = parseInt(String(idxRaw ?? ''), 10);
        const byteOffset = Number.isFinite(Number(offsetRaw))
          ? Math.max(0, Math.floor(Number(offsetRaw)))
          : chunkIndex * session.chunkSize;

        if (!Number.isFinite(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.totalChunks) {
          return res.status(400).json({ error: 'Invalid chunk index' });
        }

        const payload = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
        if (payload.length === 0 && session.fileSize > 0) {
          return res.status(400).json({ error: 'Empty chunk payload' });
        }

        const handle = await fs.promises.open(session.partPath, 'r+');
        try {
          await handle.write(payload, 0, payload.length, byteOffset);
        } finally {
          await handle.close();
        }

        session.receivedChunks.add(chunkIndex);
        session.updatedAtMs = Date.now();

        res.json({
          success: true,
          chunkIndex,
          receivedCount: session.receivedChunks.size,
          totalChunks: session.totalChunks,
        });
      } catch (err: any) {
        console.error('[Chunk Upload] Write chunk error:', err?.message || err);
        res.status(500).json({ error: err?.message || 'Failed to write upload chunk' });
      }
    }
  );

  app.post('/api/cloud-files/upload-chunk/:sessionId/complete', async (req: AuthRequest, res) => {
    const sessionId = String(req.params.sessionId || '');
    const session = chunkUploadSessions.get(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Upload session not found or expired' });
    }

    try {
      if (session.receivedChunks.size < session.totalChunks) {
        return res.status(400).json({
          error: `Incomplete upload: received ${session.receivedChunks.size} of ${session.totalChunks} chunks`
        });
      }

      chunkUploadSessions.delete(sessionId);

      if (session.kind === 'temp') {
        const record = await dbTempStorage.registerTempFile(session.originalName, session.partPath);
        const sizeKb = (record.fileSizeBytes / 1024).toFixed(1);
        const sizeFormatted = record.fileSizeBytes > 1024 * 1024
          ? `${(record.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB`
          : `${sizeKb} KB`;
        return res.json({
          success: true,
          tempId: record.id,
          filename: record.originalName,
          fileSizeBytes: record.fileSizeBytes,
          sizeFormatted,
          totalLines: record.totalLines,
          previewLines: record.previewLines
        });
      }

      if (session.kind === 'ephemeral') {
        const token = `ephtok_${crypto.randomUUID().slice(0, 14)}`;
        ephemeralStagedFiles.set(token, {
          token,
          filePath: session.partPath,
          originalName: session.originalName,
          createdAtMs: Date.now()
        });
        return res.json({
          success: true,
          ephemeralFileToken: token,
          filename: session.originalName
        });
      }

      if (session.clearPreviousDb) {
        dbMaintenance.clearLeadDatabase({ excludeDiskPath: session.partPath });
      }

      const record = await dbCloudFiles.registerCloudFile(
        session.originalName,
        session.partPath,
        session.sourceTab,
        session.userId
      );

      return res.json({
        success: true,
        file: record
      });
    } catch (err: any) {
      console.error('[Chunk Upload] Complete error:', err?.message || err);
      if (fs.existsSync(session.partPath)) {
        try { fs.unlinkSync(session.partPath); } catch {}
      }
      chunkUploadSessions.delete(sessionId);
      res.status(500).json({ error: err?.message || 'Failed to finalize uploaded file' });
    }
  });

  // Upload pasted text / folder-extracted list to persistent Cloud File Hub
  app.post('/api/cloud-files/upload-text', async (req: AuthRequest, res) => {
    try {
      const { content, filename, sourceTab, clearPreviousDb } = req.body || {};
      if (typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ error: 'Text content is required' });
      }

      if (clearPreviousDb === true || clearPreviousDb === 'true') {
        dbMaintenance.clearLeadDatabase();
      }

      const originalName = (typeof filename === 'string' && filename.trim())
        ? filename.trim()
        : `pasted_${sourceTab || 'leads'}_${new Date().toISOString().slice(0, 10)}.txt`;
      const tab = (typeof sourceTab === 'string' && sourceTab.trim()) ? sourceTab.trim() : 'global';
      const userId = req.user?.id || 'anonymous';

      const record = await dbCloudFiles.registerTextContent(content, originalName, tab, userId);

      res.json({
        success: true,
        file: record
      });
    } catch (err: any) {
      console.error('[Cloud File Hub] Text Upload Error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to save pasted text to cloud' });
    }
  });

  // List all uploaded cloud files
  app.get('/api/cloud-files', (_req, res) => {
    try {
      const files = dbCloudFiles.listAll();
      res.json({
        success: true,
        files
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to list cloud files' });
    }
  });

  // Get cloud file metadata
  app.get('/api/cloud-files/:id', (req, res) => {
    try {
      const file = dbCloudFiles.getById(req.params.id);
      if (!file) {
        return res.status(404).json({ error: 'Cloud file not found' });
      }
      res.json({
        success: true,
        file
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch cloud file' });
    }
  });

  // Stream a chunk of lines from cloud file with 0 browser RAM
  app.get('/api/cloud-files/:id/lines', async (req, res) => {
    try {
      const { id } = req.params;
      const offset = parseInt(req.query.offset as string) || 0;
      const limit = Math.min(100000, parseInt(req.query.limit as string) || 10000);

      const chunk = await dbCloudFiles.getChunk(id, offset, limit);
      res.json({
        success: true,
        ...chunk
      });
    } catch (err: any) {
      res.status(404).json({ error: err?.message || 'Failed to stream lines from cloud file' });
    }
  });

  // Merge multiple sorted cloud files into one deduplicated structured CSV cloud file
  app.post('/api/cloud-files/merge', async (req: AuthRequest, res) => {
    try {
      const rawIds = Array.isArray(req.body?.fileIds) ? req.body.fileIds : [];
      const fileIds: string[] = Array.from(
        new Set(rawIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0))
      );
      if (fileIds.length === 0) {
        return res.status(400).json({ error: 'Select at least one cloud file to merge.' });
      }

      const resolvedSources: { id: string; filePath: string; originalName: string }[] = [];
      for (const fid of fileIds) {
        const resolved = dbCloudFiles.getResolvedPath(fid);
        if (resolved && fs.existsSync(resolved.filePath)) {
          resolvedSources.push({ id: fid, filePath: resolved.filePath, originalName: resolved.originalName });
        }
      }
      if (resolvedSources.length === 0) {
        return res.status(404).json({ error: 'None of the selected cloud files exist on disk.' });
      }

      if (!fs.existsSync(CLOUD_FILES_DIR)) {
        fs.mkdirSync(CLOUD_FILES_DIR, { recursive: true });
      }
      const requestedName = typeof req.body?.filename === 'string' ? req.body.filename.trim() : '';
      const outName = requestedName
        ? (requestedName.toLowerCase().endsWith('.csv') ? requestedName : `${requestedName}.csv`)
        : `merged_sorted_${resolvedSources.length}_files_${new Date().toISOString().slice(0, 10)}.csv`;

      const tempMergePath = path.join(CLOUD_FILES_DIR, `tmp_merge_${crypto.randomUUID()}.csv`);
      const ws = fs.createWriteStream(tempMergePath, { encoding: 'utf-8' });
      const seenEmails = new Set<string>();
      let uniqueCount = 0;
      let duplicatesRemoved = 0;

      const csvCell = (val: string) => {
        const s = String(val || '').replace(/\r?\n/g, ' ').trim();
        if (!s) return '';
        return `"${s.replace(/"/g, '""')}"`;
      };

      const splitCsvLine = (line: string, delim: string): string[] => {
        const out: string[] = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
              cur += '"';
              i++;
            } else {
              inQuotes = !inQuotes;
            }
          } else if (ch === delim && !inQuotes) {
            out.push(cur.trim());
            cur = '';
          } else {
            cur += ch;
          }
        }
        out.push(cur.trim());
        return out;
      };

      ws.write('email,name,company,country,phone,role\n');

      try {
        for (const src of resolvedSources) {
          let headerChecked = false;
          let delimiter = ',';
          let colEmail = -1;
          let colName = -1;
          let colFirst = -1;
          let colLast = -1;
          let colCompany = -1;
          let colCountry = -1;
          let colPhone = -1;
          let colRole = -1;

          const rl = readline.createInterface({
            input: fs.createReadStream(src.filePath, { encoding: 'utf-8' }),
            crlfDelay: Infinity
          });

          for await (const rawLine of rl) {
            const line = rawLine.trim();
            if (!line) continue;

            if (!headerChecked) {
              headerChecked = true;
              const tabCount = (line.match(/\t/g) || []).length;
              const semiCount = (line.match(/;/g) || []).length;
              const commaCount = (line.match(/,/g) || []).length;
              if (tabCount >= commaCount && tabCount >= semiCount && tabCount > 0) delimiter = '\t';
              else if (semiCount > commaCount && semiCount > 0) delimiter = ';';
              else delimiter = ',';

              const cols = splitCsvLine(line, delimiter).map(c => c.toLowerCase().replace(/[^a-z0-9_]/g, ''));
              const looksLikeHeader = !line.includes('@') && cols.some(c =>
                c === 'email' || c === 'emails' || c === 'emailaddress' || c === 'mail' || c === 'country' || c === 'company'
              );
              if (looksLikeHeader) {
                cols.forEach((c, idx) => {
                  if (colEmail === -1 && (c === 'email' || c === 'emails' || c === 'emailaddress' || c === 'mail' || c === 'e_mail')) colEmail = idx;
                  else if (colRole === -1 && (c === 'role' || c === 'jobtitle' || c === 'job_title' || c === 'title' || c === 'category' || c === 'group')) colRole = idx;
                  else if (colFirst === -1 && (c === 'firstname' || c === 'first_name' || c === 'fname')) colFirst = idx;
                  else if (colLast === -1 && (c === 'lastname' || c === 'last_name' || c === 'lname')) colLast = idx;
                  else if (colName === -1 && (c === 'name' || c === 'fullname' || c === 'full_name' || c === 'contact')) colName = idx;
                  else if (colCompany === -1 && (c === 'company' || c === 'companyname' || c === 'company_name' || c === 'organization')) colCompany = idx;
                  else if (colCountry === -1 && (c === 'country' || c === 'nation' || c === 'location' || c === 'region')) colCountry = idx;
                  else if (colPhone === -1 && (c === 'phone' || c === 'tel' || c === 'telephone' || c === 'mobile')) colPhone = idx;
                });
                continue;
              }
            }

            let foundEmails: string[] = [];
            let name = '';
            let company = '';
            let country = '';
            let phone = '';
            let role = '';

            if (colEmail >= 0) {
              const cols = splitCsvLine(line, delimiter);
              const cell = cols[colEmail] || '';
              foundEmails = extractNormalizedEmailsFromText(cell.includes('@') ? cell : line).emails;
              const first = colFirst >= 0 ? (cols[colFirst] || '').trim() : '';
              const last = colLast >= 0 ? (cols[colLast] || '').trim() : '';
              const full = colName >= 0 ? (cols[colName] || '').trim() : '';
              name = full || [first, last].filter(Boolean).join(' ');
              company = colCompany >= 0 ? (cols[colCompany] || '').trim() : '';
              country = colCountry >= 0 ? (cols[colCountry] || '').trim() : '';
              phone = colPhone >= 0 ? (cols[colPhone] || '').trim() : '';
              role = colRole >= 0 ? (cols[colRole] || '').trim() : '';
            } else {
              foundEmails = extractNormalizedEmailsFromText(line).emails;
            }

            for (const em of foundEmails) {
              const lower = em.toLowerCase().trim();
              if (!lower || !lower.includes('@')) continue;
              if (seenEmails.has(lower)) {
                duplicatesRemoved++;
                continue;
              }
              seenEmails.add(lower);
              uniqueCount++;
              const effectiveRole = role || src.originalName.replace(/\.[^.]+$/, '');
              const row = [
                csvCell(lower),
                csvCell(name),
                csvCell(company),
                csvCell(country),
                csvCell(phone),
                csvCell(effectiveRole)
              ].join(',') + '\n';
              if (!ws.write(row)) {
                await new Promise<void>(resolve => ws.once('drain', resolve));
              }
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          ws.once('error', reject);
          ws.end(() => resolve());
        });

        const record = await dbCloudFiles.registerCloudFile(
          outName,
          tempMergePath,
          'email-sender',
          req.user?.id || 'anonymous'
        );

        res.json({
          success: true,
          file: record,
          uniqueCount,
          duplicatesRemoved,
          mergedFileCount: resolvedSources.length
        });
      } catch (innerErr) {
        ws.destroy();
        if (fs.existsSync(tempMergePath)) {
          try { fs.unlinkSync(tempMergePath); } catch {}
        }
        throw innerErr;
      }
    } catch (err: any) {
      console.error('[Cloud File Hub] Merge Error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to merge selected cloud files' });
    }
  });

  // Delete all uploaded cloud email files to free disk space
  app.delete('/api/cloud-files', (req, res) => {
    try {
      const keepFileId = typeof req.query.keepFileId === 'string' ? req.query.keepFileId.trim() : undefined;
      const result = dbCloudFiles.deleteAll(keepFileId || undefined);
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete cloud files' });
    }
  });

  // Delete single cloud file
  app.delete('/api/cloud-files/:id', (req, res) => {
    try {
      const deleted = dbCloudFiles.delete(req.params.id);
      res.json({ success: deleted });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete cloud file' });
    }
  });

  // --- Session Checkpoint & Recovery Routes ---

  // Save auto-checkpoint as operation runs
  app.post('/api/checkpoints/save', (req, res) => {
    try {
      const { tab, title, sourceName, totalItems, processedCount, percent, remainingItems, processedResults, auditEvidence, filterSummary, tempFileId, tempFileOffset, status } = req.body || {};
      if (!tab) {
        return res.status(400).json({ error: 'Tab is required for checkpoint' });
      }

      const checkpoint = dbCheckpoints.saveCheckpoint({
        tab,
        title,
        sourceName,
        totalItems,
        processedCount,
        percent,
        remainingItems,
        processedResults,
        auditEvidence,
        filterSummary,
        tempFileId,
        tempFileOffset,
        status: status || 'running'
      });

      res.json({
        success: true,
        checkpoint
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to save checkpoint' });
    }
  });

  // Get active/unfinished checkpoint for a tab
  app.get('/api/checkpoints/active', (req, res) => {
    try {
      const tab = req.query.tab as string | undefined;
      const checkpoint = dbCheckpoints.getActive(tab);
      res.json({
        success: true,
        checkpoint: checkpoint || null
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to get active checkpoint' });
    }
  });

  // List all checkpoints
  app.get('/api/checkpoints/list', (_req, res) => {
    try {
      const checkpoints = dbCheckpoints.listAll();
      res.json({
        success: true,
        checkpoints
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to list checkpoints' });
    }
  });

  // Delete/Clear checkpoint
  app.delete('/api/checkpoints/:id', (req, res) => {
    try {
      const deleted = dbCheckpoints.delete(req.params.id);
      res.json({ success: deleted });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to clear checkpoint' });
    }
  });

  // --- Server Storage & Database Cleanup Routes (Save Space) ---

  app.get('/api/storage/stats', (_req, res) => {
    try {
      const stats = dbMaintenance.getStorageStats();
      res.json({ success: true, stats });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to read storage stats' });
    }
  });

  app.post('/api/storage/clear', (req, res) => {
    try {
      const keepFileId = typeof req.body?.keepFileId === 'string' ? req.body.keepFileId : undefined;
      const result = dbMaintenance.clearLeadDatabase({ keepFileId });
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to clear lead database' });
    }
  });
}
