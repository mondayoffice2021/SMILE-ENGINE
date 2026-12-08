import fs from 'fs';
import path from 'path';
import readline from 'readline';
import crypto from 'crypto';
import multer from 'multer';
import * as XLSX from 'xlsx';
import type express from 'express';
import { dbCloudFiles, dbMaintenance, TEMP_STORAGE_DIR } from './db';
import { classifyBusinessEmail } from '../services/businessEmailFilter';
import { extractNormalizedEmailsFromText } from '../services/emailSanitizer';
import { streamFilesAsZip, type ZipEntrySource } from './streamingZip';

export type BatchSortMode =
  | 'alphabetical_asc'
  | 'alphabetical_desc'
  | 'domain_asc'
  | 'country_tld'
  | 'provider_grouped'
  | 'preserve_order';

export interface BatchMeta {
  index: number;
  filename: string;
  groupLabel: string;
  count: number;
  sizeBytes: number;
  sizeFormatted: string;
  firstEmail: string;
  lastEmail: string;
}

export interface BatchSortJob {
  id: string;
  workDir: string;
  outDir: string;
  status: 'queued' | 'running' | 'completed' | 'stopped' | 'failed';
  shouldStop: boolean;
  phase: string;
  progress: number;
  sourceName: string;
  delimiterDisplay: string;
  fileExtension: 'txt' | 'csv';
  filePrefix: string;
  groupSize: number;
  sortMode: BatchSortMode;
  deduplicate: boolean;
  cleanBusinessOnly: boolean;
  saveToCloud: boolean;
  autoClearAfterProcess: boolean;
  autoClearAfterDownload: boolean;
  totalScanned: number;
  repairedCount: number;
  duplicatesRemoved: number;
  filteredOut: number;
  uniqueCount: number;
  totalBatches: number;
  totalOutputBytes: number;
  totalOutputFormatted: string;
  batches: BatchMeta[];
  createdAt: string;
  updatedAt: string;
  error?: string;
}

const batchJobs = new Map<string, BatchSortJob>();

const BATCH_UPLOAD_DIR = path.join(TEMP_STORAGE_DIR, 'batch_uploads');

const batchUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(BATCH_UPLOAD_DIR)) {
      fs.mkdirSync(BATCH_UPLOAD_DIR, { recursive: true });
    }
    cb(null, BATCH_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const clean = (file.originalname || 'emails.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `bs_in_${Date.now()}_${crypto.randomUUID().slice(0, 6)}_${clean}`);
  }
});

const batchUpload = multer({
  storage: batchUploadStorage,
  limits: {
    fileSize: 1024 * 1024 * 2048 // Up to 2 GB streaming disk upload
  }
});

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${sizes[i]}`;
}

function sanitizeFilePrefix(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = s
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 64) || 'sorted_batch';
}

function isExcelDiskFile(filePath: string, originalName?: string): boolean {
  const name = (originalName || filePath).toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls') || name.endsWith('.xlsm') || name.endsWith('.ods')) {
    return true;
  }
  try {
    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    if (bytesRead >= 4) {
      if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return true;
      if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return true;
    }
  } catch {}
  return false;
}

async function extractExcelToTextFile(excelPath: string, outTxtPath: string, sourceName: string): Promise<void> {
  const xlsxLib = typeof (XLSX as any).read === 'function' ? XLSX : (XLSX as any).default;
  const fileBuf = await fs.promises.readFile(excelPath);
  const workbook = xlsxLib.read(fileBuf, { type: 'buffer', raw: false });
  const ws = fs.createWriteStream(outTxtPath, { encoding: 'utf-8' });
  try {
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const rows = xlsxLib.utils.sheet_to_json(sheet, { header: 1, blankrows: false }) as any[][];
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row)) continue;
        const line = row
          .filter(c => c !== null && c !== undefined)
          .map(c => String(c).trim())
          .filter(Boolean)
          .join(' ');
        if (line && !ws.write(line + '\n')) {
          await new Promise<void>(resolve => ws.once('drain', resolve));
        }
      }
    }
  } catch (err: any) {
    ws.destroy();
    throw new Error(`Unable to parse spreadsheet "${sourceName}": ${err?.message || 'corrupted workbook'}`);
  }
  await new Promise<void>((resolve, reject) => {
    ws.once('error', reject);
    ws.end(() => resolve());
  });
}

function yieldTick(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

/** Supports typed escapes like \n, \r\n, \t, 'newline', ',', ';', '|', or custom symbol */
export function resolveDelimiterSymbol(rawSymbol: string | undefined): { delimiter: string; label: string } {
  if (rawSymbol === undefined || rawSymbol === null || rawSymbol === '') {
    return { delimiter: '\n', label: 'New Line (\\n)' };
  }
  const trimmedLower = rawSymbol.trim().toLowerCase();
  if (trimmedLower === 'newline' || rawSymbol === '\\n') {
    return { delimiter: '\n', label: 'New Line (\\n)' };
  }
  if (rawSymbol === '\\r\\n') {
    return { delimiter: '\r\n', label: 'CRLF (\\r\\n)' };
  }
  if (rawSymbol === '\\t' || trimmedLower === 'tab') {
    return { delimiter: '\t', label: 'Tab (\\t)' };
  }
  // Support embedded \n or \t inside custom delimiter strings (e.g. ",\n")
  const unescaped = rawSymbol
    .replace(/\\r\\n/g, '\r\n')
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t');

  if (unescaped === '\n') return { delimiter: '\n', label: 'New Line (\\n)' };
  if (unescaped === ',') return { delimiter: ',', label: 'Comma (,)' };
  if (unescaped === ', ') return { delimiter: ', ', label: 'Comma + Space (, )' };
  if (unescaped === ';') return { delimiter: ';', label: 'Semicolon (;)' };
  if (unescaped === '|') return { delimiter: '|', label: 'Pipe (|)' };
  return { delimiter: unescaped, label: `Custom ("${rawSymbol}")` };
}

function fnv1a32(str: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Sharded Set avoids V8's single-Set 16.7M entry ceiling while keeping O(1) lookup */
class ShardedStringSet {
  private shards: Set<string>[];
  private mask: number;
  private count = 0;

  constructor(shardCountPowerOf2 = 32) {
    this.shards = Array.from({ length: shardCountPowerOf2 }, () => new Set<string>());
    this.mask = shardCountPowerOf2 - 1;
  }

  has(val: string): boolean {
    const idx = fnv1a32(val) & this.mask;
    return this.shards[idx].has(val);
  }

  add(val: string): boolean {
    const idx = fnv1a32(val) & this.mask;
    const shard = this.shards[idx];
    if (shard.has(val)) return false;
    shard.add(val);
    this.count++;
    return true;
  }

  get size(): number {
    return this.count;
  }

  clear(): void {
    for (const s of this.shards) s.clear();
    this.count = 0;
  }
}

const PUBLIC_WEBMAIL_SET = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'yahoo.co.uk', 'hotmail.com',
  'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me',
  'protonmail.com', 'yandex.com', 'yandex.ru', 'qq.com', '163.com', '126.com', 'gmx.com', 'mail.com'
]);

function getLexBucket64(key: string): number {
  if (!key) return 63;
  const c0 = key.charCodeAt(0);
  if (c0 >= 48 && c0 <= 57) {
    // 0-9 -> buckets 0..3
    return Math.min(3, Math.floor(((c0 - 48) / 10) * 4));
  }
  if (c0 >= 97 && c0 <= 122) {
    // a-z (26 letters) + second char refinement across buckets 4..61 (58 slots)
    const c1 = key.length > 1 ? key.charCodeAt(1) : 97;
    const c1Norm = c1 >= 97 && c1 <= 122 ? (c1 - 97) / 26 : 0;
    const pos = ((c0 - 97) + c1Norm) / 26;
    return 4 + Math.min(57, Math.floor(pos * 58));
  }
  return 62;
}

function getCategoryLabel(email: string, sortMode: BatchSortMode): string {
  const atIdx = email.indexOf('@');
  const domain = atIdx !== -1 ? email.slice(atIdx + 1) : '';
  if (sortMode === 'country_tld') {
    const parts = domain.split('.');
    const tld = parts.length > 1 ? parts[parts.length - 1].toUpperCase() : 'OTHER';
    if (['COM', 'NET', 'ORG', 'IO', 'CO', 'BIZ', 'INFO'].includes(tld)) {
      return `Global_${tld}`;
    }
    return `TLD_${tld}`;
  }
  if (sortMode === 'provider_grouped') {
    if (PUBLIC_WEBMAIL_SET.has(domain)) return 'Public_Webmail';
    if (domain.endsWith('.gov') || domain.includes('.gov.')) return 'Government';
    if (domain.endsWith('.edu') || domain.includes('.edu.') || domain.endsWith('.ac.uk')) return 'Education';
    return 'Corporate_Business';
  }
  return 'All';
}

// Email extraction delegates to unified emailSanitizer (strips U003 & unwraps <> / symbol-separated emails)

const B2B_FILTER_OPTS = {
  filterBank: true,
  filterGovernment: true,
  filterEducation: true,
  filterNews: true,
  filterWebmasterBot: true,
  filterComputerGenerated: true,
  filterPublicWebmail: true,
  filterBadSyntax: true,
  filterDisposable: true
};

/**
 * Buffered Disk Batch Writer that emits chunked output files of exact `groupSize`
 * formatted with the exact user-chosen `delimiter`.
 */
class BatchFileEmitter {
  private currentBatchEmails: string[] = [];
  private currentLabel = 'Batch';
  private batchCounter = 0;

  constructor(
    private job: BatchSortJob,
    private delimiter: string
  ) {}

  push(email: string, groupLabel = 'Batch') {
    // If grouping by category/country/provider, flush before switching label so categories never mix inside one batch file
    if (
      (this.job.sortMode === 'country_tld' || this.job.sortMode === 'provider_grouped') &&
      this.currentBatchEmails.length > 0 &&
      groupLabel !== this.currentLabel
    ) {
      this.flush();
    }
    this.currentLabel = groupLabel;
    this.currentBatchEmails.push(email);
    if (this.currentBatchEmails.length >= this.job.groupSize) {
      this.flush();
    }
  }

  flush() {
    if (this.currentBatchEmails.length === 0) return;
    this.batchCounter++;
    const idx = this.batchCounter;
    const padded = String(idx).padStart(4, '0');
    const safePrefix = sanitizeFilePrefix(this.job.filePrefix);
    const labelPart =
      this.job.sortMode === 'country_tld' || this.job.sortMode === 'provider_grouped'
        ? `_${this.currentLabel.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        : '';
    const filename = `${safePrefix}${labelPart}_${padded}.${this.job.fileExtension}`;
    const filePath = path.join(this.job.outDir, filename);

    // If CSV extension and comma delimiter isn't newline, write cleanly with delimiter
    const content = this.currentBatchEmails.join(this.delimiter);
    fs.writeFileSync(filePath, content, 'utf-8');
    const stat = fs.statSync(filePath);

    const meta: BatchMeta = {
      index: idx,
      filename,
      groupLabel: this.currentLabel === 'Batch' ? `Group ${idx}` : this.currentLabel,
      count: this.currentBatchEmails.length,
      sizeBytes: stat.size,
      sizeFormatted: formatBytes(stat.size),
      firstEmail: this.currentBatchEmails[0],
      lastEmail: this.currentBatchEmails[this.currentBatchEmails.length - 1]
    };

    this.job.batches.push(meta);
    this.job.totalBatches = this.batchCounter;
    this.job.totalOutputBytes += stat.size;
    this.job.totalOutputFormatted = formatBytes(this.job.totalOutputBytes);
    this.currentBatchEmails = [];
  }
}

async function runBatchSortPipeline(
  job: BatchSortJob,
  inputPath: string,
  delimiter: string,
  deleteInputAfterRead: boolean
) {
  const bucketDir = path.join(job.workDir, 'buckets');
  fs.mkdirSync(bucketDir, { recursive: true });
  fs.mkdirSync(job.outDir, { recursive: true });

  let effectiveInputPath = inputPath;
  let tempExcelTxtPath: string | null = null;

  try {
    if (isExcelDiskFile(inputPath, job.sourceName)) {
      job.status = 'running';
      job.phase = `Extracting spreadsheet rows from ${job.sourceName}...`;
      job.progress = 5;
      job.updatedAt = new Date().toISOString();
      tempExcelTxtPath = path.join(job.workDir, 'excel_extracted.txt');
      await extractExcelToTextFile(inputPath, tempExcelTxtPath, job.sourceName);
      effectiveInputPath = tempExcelTxtPath;
    }

    const stat = fs.statSync(effectiveInputPath);
    const totalInputBytes = stat.size;
    const isSmallFastPath = totalInputBytes <= 25 * 1024 * 1024; // <= 25 MB fast path

    job.status = 'running';
    job.phase = isSmallFastPath ? 'Streaming, repairing (U003 / <>) & deduplicating emails...' : 'Pass 1/2: Partitioning massive dataset to disk buckets...';
    job.updatedAt = new Date().toISOString();

    const emitter = new BatchFileEmitter(job, delimiter);

    if (isSmallFastPath) {
      // Fast Single-Pass + ShardedSet (zero V8 Set cap, instant for <=25MB)
      const seen = job.deduplicate ? new ShardedStringSet(32) : null;
      const allValid: { email: string; domain: string; label: string }[] = [];

      let bytesRead = 0;
      let lineCounter = 0;
      const rawStream = fs.createReadStream(effectiveInputPath, { encoding: 'utf-8', highWaterMark: 256 * 1024 });
      rawStream.on('data', (chunk: string | Buffer) => {
        bytesRead += Buffer.byteLength(chunk);
        if (totalInputBytes > 0) {
          job.progress = Math.min(55, Math.max(5, Math.round((bytesRead / totalInputBytes) * 55)));
        }
      });

      const rl = readline.createInterface({
        input: rawStream,
        crlfDelay: Infinity
      });

      for await (const line of rl) {
        if (job.shouldStop) break;
        lineCounter++;
        if (lineCounter % 4000 === 0) await yieldTick();
        if (!line || (!line.includes('@') && !/\b(?:at)\b|&#0*64;|&#x0*40;|&commat;|%40|\\u0040|\uFF20/i.test(line))) {
          continue;
        }
        const { emails: lineEmails, repairedCount } = extractNormalizedEmailsFromText(line);
        if (lineEmails.length === 0) continue;
        if (repairedCount > 0) job.repairedCount += repairedCount;

        for (let i = 0; i < lineEmails.length; i++) {
          const email = lineEmails[i];
          if (!email) continue;
          job.totalScanned++;

          if (job.cleanBusinessOnly) {
            const chk = classifyBusinessEmail(email, B2B_FILTER_OPTS);
            if (!chk.isBusiness) {
              job.filteredOut++;
              continue;
            }
          }

          if (seen && !seen.add(email)) {
            job.duplicatesRemoved++;
            continue;
          }

          const atIdx = email.indexOf('@');
          const domain = atIdx !== -1 ? email.slice(atIdx + 1) : '';
          allValid.push({
            email,
            domain,
            label: getCategoryLabel(email, job.sortMode)
          });
        }
      }

      if (deleteInputAfterRead && fs.existsSync(inputPath)) {
        try { fs.unlinkSync(inputPath); } catch {}
      }

      if (!job.shouldStop) {
        job.uniqueCount = allValid.length;
        job.phase = 'Sorting & writing sized output batches...';
        job.progress = 60;
        job.updatedAt = new Date().toISOString();
        await yieldTick();

        if (job.sortMode === 'alphabetical_asc') {
          allValid.sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
        } else if (job.sortMode === 'alphabetical_desc') {
          allValid.sort((a, b) => (a.email > b.email ? -1 : a.email < b.email ? 1 : 0));
        } else if (job.sortMode === 'domain_asc') {
          allValid.sort((a, b) => {
            if (a.domain !== b.domain) return a.domain < b.domain ? -1 : 1;
            return a.email < b.email ? -1 : a.email > b.email ? 1 : 0;
          });
        } else if (job.sortMode === 'country_tld' || job.sortMode === 'provider_grouped') {
          allValid.sort((a, b) => {
            if (a.label !== b.label) return a.label < b.label ? -1 : 1;
            return a.email < b.email ? -1 : a.email > b.email ? 1 : 0;
          });
        }

        for (let i = 0; i < allValid.length; i++) {
          if (job.shouldStop) break;
          emitter.push(allValid[i].email, allValid[i].label);
          if (i > 0 && i % 10000 === 0) {
            job.progress = Math.min(99, 65 + Math.round((i / allValid.length) * 34));
            await yieldTick();
          }
        }
        emitter.flush();
      }
    } else {
      // Massive Out-of-Core External Disk Partitioning Path (Handles multi-GB / 100M+ - 1B scale with O(1) RAM)
      const NUM_BUCKETS = 64;
      const bucketBuffers: string[][] = Array.from({ length: NUM_BUCKETS }, () => []);
      const bucketByteCounts = new Array<number>(NUM_BUCKETS).fill(0);
      const FLUSH_THRESHOLD_BYTES = 128 * 1024; // 128 KB per bucket buffer (~8 MB total RAM across 64 buffers)

      const flushBucket = (bIdx: number) => {
        if (bucketBuffers[bIdx].length === 0) return;
        const bPath = path.join(bucketDir, `b_${String(bIdx).padStart(2, '0')}.tmp`);
        fs.appendFileSync(bPath, bucketBuffers[bIdx].join('\n') + '\n', 'utf-8');
        bucketBuffers[bIdx] = [];
        bucketByteCounts[bIdx] = 0;
      };

      const pushToBucket = (bIdx: number, line: string) => {
        bucketBuffers[bIdx].push(line);
        bucketByteCounts[bIdx] += line.length + 1;
        if (bucketByteCounts[bIdx] >= FLUSH_THRESHOLD_BYTES) {
          flushBucket(bIdx);
        }
      };

      let seqIndex = 0;
      let bytesRead = 0;
      const rawStream = fs.createReadStream(effectiveInputPath, { encoding: 'utf-8', highWaterMark: 512 * 1024 });
      rawStream.on('data', (chunk: string | Buffer) => {
        bytesRead += Buffer.byteLength(chunk);
        if (totalInputBytes > 0) {
          job.progress = Math.min(48, Math.round((bytesRead / totalInputBytes) * 48));
        }
      });

      const rl = readline.createInterface({ input: rawStream, crlfDelay: Infinity });
      for await (const line of rl) {
        if (job.shouldStop) break;
        if (!line || (!line.includes('@') && !/\b(?:at)\b|&#0*64;|&#x0*40;|&commat;|%40|\\u0040|\uFF20/i.test(line))) {
          continue;
        }
        const { emails: lineEmails, repairedCount } = extractNormalizedEmailsFromText(line);
        if (lineEmails.length === 0) continue;
        if (repairedCount > 0) job.repairedCount += repairedCount;

        for (let i = 0; i < lineEmails.length; i++) {
          const email = lineEmails[i];
          if (!email) continue;
          job.totalScanned++;

          if (job.cleanBusinessOnly) {
            const chk = classifyBusinessEmail(email, B2B_FILTER_OPTS);
            if (!chk.isBusiness) {
              job.filteredOut++;
              continue;
            }
          }

          let bucketIdx = 0;
          if (job.sortMode === 'alphabetical_asc' || job.sortMode === 'alphabetical_desc') {
            bucketIdx = getLexBucket64(email);
          } else if (job.sortMode === 'domain_asc') {
            const atIdx = email.indexOf('@');
            const domain = atIdx !== -1 ? email.slice(atIdx + 1) : '';
            bucketIdx = getLexBucket64(domain);
          } else if (job.sortMode === 'country_tld' || job.sortMode === 'provider_grouped') {
            const label = getCategoryLabel(email, job.sortMode);
            bucketIdx = fnv1a32(label) % NUM_BUCKETS;
          } else {
            // preserve_order: hash bucket by email for global exact deduplication
            bucketIdx = fnv1a32(email) % NUM_BUCKETS;
          }

          if (job.sortMode === 'preserve_order') {
            pushToBucket(bucketIdx, `${seqIndex++}\t${email}`);
          } else {
            pushToBucket(bucketIdx, email);
          }
        }
      }

      for (let b = 0; b < NUM_BUCKETS; b++) flushBucket(b);
      if (deleteInputAfterRead && fs.existsSync(inputPath)) {
        try { fs.unlinkSync(inputPath); } catch {}
      }

      if (!job.shouldStop) {
        if (job.sortMode === 'preserve_order') {
          // Deduplicate each hash bucket keeping earliest seqIndex, then re-partition into 64 ordered sequence buckets
          const seqDir = path.join(job.workDir, 'seq_buckets');
          fs.mkdirSync(seqDir, { recursive: true });
          const maxSeq = Math.max(1, seqIndex);
          const seqBuffers: string[][] = Array.from({ length: NUM_BUCKETS }, () => []);
          const seqByteCounts = new Array<number>(NUM_BUCKETS).fill(0);

          const flushSeq = (sIdx: number) => {
            if (seqBuffers[sIdx].length === 0) return;
            fs.appendFileSync(path.join(seqDir, `s_${String(sIdx).padStart(2, '0')}.tmp`), seqBuffers[sIdx].join('\n') + '\n', 'utf-8');
            seqBuffers[sIdx] = [];
            seqByteCounts[sIdx] = 0;
          };

          for (let b = 0; b < NUM_BUCKETS; b++) {
            if (job.shouldStop) break;
            job.phase = `Pass 2/3: Deduplicating bucket ${b + 1}/${NUM_BUCKETS}...`;
            job.progress = 50 + Math.round((b / NUM_BUCKETS) * 25);

            const bPath = path.join(bucketDir, `b_${String(b).padStart(2, '0')}.tmp`);
            if (!fs.existsSync(bPath)) continue;

            const bucketSeen = job.deduplicate ? new ShardedStringSet(16) : null;
            const entries: { seq: number; email: string }[] = [];
            const bRl = readline.createInterface({ input: fs.createReadStream(bPath, 'utf-8'), crlfDelay: Infinity });
            for await (const rawLine of bRl) {
              const tabIdx = rawLine.indexOf('\t');
              if (tabIdx === -1) continue;
              const sNum = parseInt(rawLine.slice(0, tabIdx), 10);
              const em = rawLine.slice(tabIdx + 1);
              if (bucketSeen && !bucketSeen.add(em)) {
                job.duplicatesRemoved++;
                continue;
              }
              entries.push({ seq: sNum, email: em });
            }
            try { fs.unlinkSync(bPath); } catch {}

            for (const item of entries) {
              const sBucket = Math.min(NUM_BUCKETS - 1, Math.floor((item.seq / maxSeq) * NUM_BUCKETS));
              const row = `${item.seq}\t${item.email}`;
              seqBuffers[sBucket].push(row);
              seqByteCounts[sBucket] += row.length + 1;
              if (seqByteCounts[sBucket] >= FLUSH_THRESHOLD_BYTES) flushSeq(sBucket);
            }
          }
          for (let s = 0; s < NUM_BUCKETS; s++) flushSeq(s);

          for (let s = 0; s < NUM_BUCKETS; s++) {
            if (job.shouldStop) break;
            job.phase = `Pass 3/3: Emitting ordered batches (${s + 1}/${NUM_BUCKETS})...`;
            job.progress = 75 + Math.round(((s + 1) / NUM_BUCKETS) * 24);
            const sPath = path.join(seqDir, `s_${String(s).padStart(2, '0')}.tmp`);
            if (!fs.existsSync(sPath)) continue;
            const lines = fs.readFileSync(sPath, 'utf-8').split('\n').filter(Boolean);
            try { fs.unlinkSync(sPath); } catch {}
            const parsed = lines.map(l => {
              const t = l.indexOf('\t');
              return { seq: parseInt(l.slice(0, t), 10), email: l.slice(t + 1) };
            });
            parsed.sort((a, b) => a.seq - b.seq);
            for (const p of parsed) {
              job.uniqueCount++;
              emitter.push(p.email, 'Batch');
            }
          }
          emitter.flush();
          try { fs.rmSync(seqDir, { recursive: true, force: true }); } catch {}
        } else {
          const order =
            job.sortMode === 'alphabetical_desc'
              ? Array.from({ length: NUM_BUCKETS }, (_, i) => NUM_BUCKETS - 1 - i)
              : Array.from({ length: NUM_BUCKETS }, (_, i) => i);

          for (let step = 0; step < order.length; step++) {
            if (job.shouldStop) break;
            const b = order[step];
            job.phase = `Pass 2/2: Sorting & deduplicating partition ${step + 1}/${NUM_BUCKETS}...`;
            job.progress = 50 + Math.round(((step + 1) / NUM_BUCKETS) * 49);
            job.updatedAt = new Date().toISOString();

            const bPath = path.join(bucketDir, `b_${String(b).padStart(2, '0')}.tmp`);
            if (!fs.existsSync(bPath)) continue;

            const bucketSeen = job.deduplicate ? new ShardedStringSet(16) : null;
            const list: { email: string; domain: string; label: string }[] = [];

            const bRl = readline.createInterface({ input: fs.createReadStream(bPath, 'utf-8'), crlfDelay: Infinity });
            for await (const rawLine of bRl) {
              const em = rawLine.trim();
              if (!em) continue;
              if (bucketSeen && !bucketSeen.add(em)) {
                job.duplicatesRemoved++;
                continue;
              }
              const atIdx = em.indexOf('@');
              const domain = atIdx !== -1 ? em.slice(atIdx + 1) : '';
              list.push({
                email: em,
                domain,
                label: getCategoryLabel(em, job.sortMode)
              });
            }
            try { fs.unlinkSync(bPath); } catch {}

            if (job.sortMode === 'alphabetical_asc') {
              list.sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
            } else if (job.sortMode === 'alphabetical_desc') {
              list.sort((a, b) => (a.email > b.email ? -1 : a.email < b.email ? 1 : 0));
            } else if (job.sortMode === 'domain_asc') {
              list.sort((a, b) => {
                if (a.domain !== b.domain) return a.domain < b.domain ? -1 : 1;
                return a.email < b.email ? -1 : a.email > b.email ? 1 : 0;
              });
            } else if (job.sortMode === 'country_tld' || job.sortMode === 'provider_grouped') {
              list.sort((a, b) => {
                if (a.label !== b.label) return a.label < b.label ? -1 : 1;
                return a.email < b.email ? -1 : a.email > b.email ? 1 : 0;
              });
            }

            for (let i = 0; i < list.length; i++) {
              job.uniqueCount++;
              emitter.push(list[i].email, list[i].label);
            }
            // Flush between category buckets
            if (job.sortMode === 'country_tld' || job.sortMode === 'provider_grouped') {
              emitter.flush();
            }
          }
          emitter.flush();
        }
      }
    }

    job.progress = 100;
    job.status = job.shouldStop ? 'stopped' : 'completed';
    job.phase = job.shouldStop
      ? 'Stopped by user'
      : `Ready: ${job.uniqueCount.toLocaleString()} unique emails in ${job.totalBatches.toLocaleString()} sized groups (${job.totalOutputFormatted})`;
    job.updatedAt = new Date().toISOString();

    // Auto-clear any saved cloud DB data after processing ends if requested
    if (job.autoClearAfterProcess) {
      dbMaintenance.clearLeadDatabase();
    }
  } catch (err: any) {
    job.status = 'failed';
    job.error = err?.message || 'Batch sorting failed';
    job.phase = `Error: ${job.error}`;
    job.updatedAt = new Date().toISOString();
  } finally {
    try { fs.rmSync(bucketDir, { recursive: true, force: true }); } catch {}
    if (tempExcelTxtPath && fs.existsSync(tempExcelTxtPath)) {
      try { fs.unlinkSync(tempExcelTxtPath); } catch {}
    }
    if (deleteInputAfterRead && fs.existsSync(inputPath)) {
      try { fs.unlinkSync(inputPath); } catch {}
    }
  }
}

function serializeJobSummary(job: BatchSortJob) {
  return {
    id: job.id,
    status: job.status,
    phase: job.phase,
    progress: job.progress,
    sourceName: job.sourceName,
    delimiterDisplay: job.delimiterDisplay,
    fileExtension: job.fileExtension,
    filePrefix: job.filePrefix,
    groupSize: job.groupSize,
    sortMode: job.sortMode,
    deduplicate: job.deduplicate,
    cleanBusinessOnly: job.cleanBusinessOnly,
    saveToCloud: job.saveToCloud,
    autoClearAfterProcess: job.autoClearAfterProcess,
    autoClearAfterDownload: job.autoClearAfterDownload,
    totalScanned: job.totalScanned,
    repairedCount: job.repairedCount,
    duplicatesRemoved: job.duplicatesRemoved,
    filteredOut: job.filteredOut,
    uniqueCount: job.uniqueCount,
    totalBatches: job.totalBatches,
    totalOutputBytes: job.totalOutputBytes,
    totalOutputFormatted: job.totalOutputFormatted,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    error: job.error
  };
}

export function cleanupBatchSortJob(jobId: string) {
  const job = batchJobs.get(jobId);
  if (job) {
    try { fs.rmSync(job.workDir, { recursive: true, force: true }); } catch {}
    batchJobs.delete(jobId);
  }
}

export function registerBatchSortRoutes(app: express.Application) {
  // Periodic sweep of stale ephemeral batch_sort folders older than 2 hours
  setInterval(() => {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [id, job] of batchJobs.entries()) {
      if (job.status !== 'running' && new Date(job.updatedAt).getTime() < cutoff) {
        cleanupBatchSortJob(id);
      }
    }
  }, 15 * 60 * 1000).unref();

  // Start batch sort & delimiter formatting job (supports multipart file upload OR rawText OR cloudFileId)
  app.post('/api/batch-sort/start', batchUpload.single('file'), async (req: any, res) => {
    try {
      const body = req.body || {};
      const groupSizeRaw = parseInt(String(body.groupSize || '1000'), 10);
      const groupSize = Math.max(1, Math.min(5000000, Number.isFinite(groupSizeRaw) ? groupSizeRaw : 1000));
      const { delimiter, label: delimiterDisplay } = resolveDelimiterSymbol(body.delimiterSymbol);
      const sortMode: BatchSortMode = ['alphabetical_asc', 'alphabetical_desc', 'domain_asc', 'country_tld', 'provider_grouped', 'preserve_order'].includes(body.sortMode)
        ? body.sortMode
        : 'alphabetical_asc';
      const deduplicate = body.deduplicate !== false && body.deduplicate !== 'false';
      const cleanBusinessOnly = body.cleanBusinessOnly === true || body.cleanBusinessOnly === 'true';
      const fileExtension: 'txt' | 'csv' = body.fileExtension === 'csv' ? 'csv' : 'txt';
      const filePrefix = sanitizeFilePrefix(body.filePrefix);
      const saveToCloud = body.saveToCloud === true || body.saveToCloud === 'true';
      const autoClearAfterProcess = body.autoClearAfterProcess === true || body.autoClearAfterProcess === 'true';
      const autoClearAfterDownload = body.autoClearAfterDownload !== false && body.autoClearAfterDownload !== 'false';

      const jobId = `bs_${crypto.randomUUID().slice(0, 12)}`;
      const workDir = path.join(TEMP_STORAGE_DIR, jobId);
      const outDir = path.join(workDir, 'out');
      fs.mkdirSync(workDir, { recursive: true });
      fs.mkdirSync(outDir, { recursive: true });

      let inputPath = '';
      let sourceName = 'pasted_emails.txt';
      let deleteInputAfterRead = true;

      if (req.file) {
        inputPath = req.file.path;
        sourceName = req.file.originalname || 'uploaded_emails.txt';
        deleteInputAfterRead = !saveToCloud;
        if (saveToCloud) {
          // Only save to Cloud Repository if user explicitly checked Save to Cloud
          const cloudRec = await dbCloudFiles.registerCloudFile(sourceName, inputPath, 'batch-sorter', req.user?.id || 'anonymous');
          inputPath = cloudRec.filePath;
          deleteInputAfterRead = false;
        }
      } else if (typeof body.cloudFileId === 'string' && body.cloudFileId.trim()) {
        const resolved = dbCloudFiles.getResolvedPath(body.cloudFileId.trim());
        if (!resolved) {
          fs.rmSync(workDir, { recursive: true, force: true });
          return res.status(404).json({ error: 'Selected cloud file not found' });
        }
        inputPath = resolved.filePath;
        sourceName = resolved.originalName;
        deleteInputAfterRead = false;
      } else if (typeof body.rawText === 'string' && body.rawText.trim()) {
        inputPath = path.join(workDir, 'input.raw');
        fs.writeFileSync(inputPath, body.rawText, 'utf-8');
        sourceName = (typeof body.filename === 'string' && body.filename.trim()) || 'pasted_emails.txt';
        deleteInputAfterRead = true;
        if (saveToCloud) {
          await dbCloudFiles.registerTextContent(body.rawText, sourceName, 'batch-sorter', req.user?.id || 'anonymous');
        }
      } else {
        fs.rmSync(workDir, { recursive: true, force: true });
        return res.status(400).json({ error: 'Please paste emails or upload a file to sort and group.' });
      }

      const job: BatchSortJob = {
        id: jobId,
        workDir,
        outDir,
        status: 'queued',
        shouldStop: false,
        phase: 'Initializing streaming sorter...',
        progress: 0,
        sourceName,
        delimiterDisplay,
        fileExtension,
        filePrefix,
        groupSize,
        sortMode,
        deduplicate,
        cleanBusinessOnly,
        saveToCloud,
        autoClearAfterProcess,
        autoClearAfterDownload,
        totalScanned: 0,
        repairedCount: 0,
        duplicatesRemoved: 0,
        filteredOut: 0,
        uniqueCount: 0,
        totalBatches: 0,
        totalOutputBytes: 0,
        totalOutputFormatted: '0 B',
        batches: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      batchJobs.set(jobId, job);

      const runner = runBatchSortPipeline(job, inputPath, delimiter, deleteInputAfterRead);
      await Promise.race([runner, new Promise<void>(r => setTimeout(r, 200))]);

      return res.json({
        success: true,
        job: serializeJobSummary(job)
      });
    } catch (err: any) {
      console.error('[Batch Sort] Start Error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to start batch sort job' });
    }
  });

  app.get('/api/batch-sort/:jobId/status', (req, res) => {
    const job = batchJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Batch sort job not found or already cleared' });
    res.json({ success: true, job: serializeJobSummary(job) });
  });

  app.post('/api/batch-sort/:jobId/stop', (req, res) => {
    const job = batchJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    job.shouldStop = true;
    job.phase = 'Stopping...';
    res.json({ success: true });
  });

  // Paginated list of generated sized groups
  app.get('/api/batch-sort/:jobId/batches', (req, res) => {
    const job = batchJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Batch sort job not found' });

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
    const limit = Math.max(1, Math.min(200, parseInt(String(req.query.limit || '50'), 10)));
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    let items = job.batches;
    if (search) {
      items = items.filter(
        b =>
          b.filename.toLowerCase().includes(search) ||
          b.groupLabel.toLowerCase().includes(search) ||
          b.firstEmail.toLowerCase().includes(search) ||
          b.lastEmail.toLowerCase().includes(search)
      );
    }

    const total = items.length;
    const start = (page - 1) * limit;
    const slice = items.slice(start, start + limit);

    res.json({
      success: true,
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      batches: slice
    });
  });

  // Read preview text of a single batch
  app.get('/api/batch-sort/:jobId/preview/:batchIndex', (req, res) => {
    const job = batchJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Batch sort job not found' });
    const idx = parseInt(req.params.batchIndex, 10);
    const meta = job.batches.find(b => b.index === idx);
    if (!meta) return res.status(404).json({ error: 'Batch not found' });
    const filePath = path.join(job.outDir, meta.filename);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Batch file missing' });

    // Read up to 64 KB for safe browser preview
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(Math.min(65536, meta.sizeBytes));
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    res.json({
      success: true,
      meta,
      previewText: buf.subarray(0, bytesRead).toString('utf-8'),
      truncated: meta.sizeBytes > 65536
    });
  });

  // Download a single sized batch file
  app.get('/api/batch-sort/:jobId/file/:batchIndex', (req, res) => {
    const job = batchJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Batch sort job not found' });
    const idx = parseInt(req.params.batchIndex, 10);
    const meta = job.batches.find(b => b.index === idx);
    if (!meta) return res.status(404).json({ error: 'Batch not found' });
    const filePath = path.join(job.outDir, meta.filename);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Batch file missing' });

    const safeName = meta.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const stat = fs.statSync(filePath);
    res.setHeader('Content-Type', job.fileExtension === 'csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    const stream = fs.createReadStream(filePath);
    stream.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: 'Failed to read batch file' });
      else res.destroy(err);
    });
    stream.pipe(res);
  });

  // Stream ALL (or a range of) sized batches as a verified PKZIP archive, and optionally clear cloud data after finish flush
  app.get('/api/batch-sort/:jobId/download-zip', async (req, res) => {
    const job = batchJobs.get(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Batch sort job not found or already cleared' });

    if (job.status === 'running' || job.status === 'queued') {
      return res.status(409).json({ error: 'Batch sort is still running. Please wait until sorting completes before downloading the ZIP archive.' });
    }
    if (job.batches.length === 0) {
      return res.status(404).json({ error: 'No batch files available to download' });
    }

    const rawStart = parseInt(String(req.query.start || '1'), 10);
    const rawEnd = parseInt(String(req.query.end || String(job.batches.length)), 10);
    const clampedA = Math.max(1, Math.min(job.batches.length, Number.isFinite(rawStart) ? rawStart : 1));
    const clampedB = Math.max(1, Math.min(job.batches.length, Number.isFinite(rawEnd) ? rawEnd : job.batches.length));
    const startBatch = Math.min(clampedA, clampedB);
    const endBatch = Math.max(clampedA, clampedB);
    const clearAfter = req.query.clearAfter === 'true' || req.query.clearAfter === '1';

    const selected = job.batches.filter(b => b.index >= startBatch && b.index <= endBatch);
    if (selected.length === 0) {
      return res.status(404).json({ error: 'No batch files available in requested range' });
    }

    const safePrefix = sanitizeFilePrefix(job.filePrefix);
    const entries: ZipEntrySource[] = selected
      .map(b => ({
        name: `${safePrefix}/${b.filename}`,
        filePath: path.join(job.outDir, b.filename)
      }))
      .filter(e => fs.existsSync(e.filePath));

    if (entries.length === 0) {
      return res.status(404).json({ error: 'Batch output files are missing or were already cleared. Please re-run the sort.' });
    }

    const rangeSuffix = startBatch === 1 && endBatch === job.batches.length ? 'ALL' : `${startBatch}_to_${endBatch}`;
    const zipFilename = `${safePrefix}_${job.totalBatches}_Groups_${rangeSuffix}.zip`;

    try {
      await streamFilesAsZip(res, zipFilename, entries);
      if (clearAfter && res.writableFinished && !res.destroyed) {
        dbMaintenance.clearLeadDatabase();
        cleanupBatchSortJob(job.id);
      }
    } catch (err: any) {
      console.error('[Batch Sort] ZIP Stream Error:', err?.message || err);
      if (!res.headersSent) {
        res.status(500).json({ error: err?.message || 'Failed to stream ZIP archive' });
      } else if (!res.destroyed) {
        res.destroy(err instanceof Error ? err : new Error('ZIP stream error'));
      }
    }
  });

  app.delete('/api/batch-sort/:jobId', (req, res) => {
    cleanupBatchSortJob(req.params.jobId);
    res.json({ success: true });
  });
}
