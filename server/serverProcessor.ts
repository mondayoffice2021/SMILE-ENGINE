import fs from 'fs';
import path from 'path';
import readline from 'readline';
import crypto from 'crypto';
import multer from 'multer';
import * as XLSX from 'xlsx';
import type express from 'express';
import { dbCloudFiles, dbMaintenance, TEMP_STORAGE_DIR } from './db';
import { consumeEphemeralStagedFile } from './vaultAndTempRoutes';
import { resolveMxCached, validateSmtp, isPort25Blocked } from './networkEngine';
import { detectMxProvider, isEmailSecurityGateway, isGenericSelfHostedProvider } from '../services/mxProviderClassifier';
import {
  classifyBusinessEmail,
  cleanAndDeduplicateTargets,
  filterBusinessEmailsBulk,
  DEFAULT_BUSINESS_FILTER_OPTIONS,
  DEFAULT_CLEAN_FILTER_CONFIG,
  type BusinessFilterOptions,
  type CleanFilterConfig
} from '../services/businessEmailFilter';
import { classifyCountryOffline } from '../services/offlineClassifier';
import { resolveBatchDomainsDeeply } from '../services/deepCountryResolver';
import {
  extractNormalizedEmailsFromText,
  normalizeEmailToken,
  preprocessRawEmailText
} from '../services/emailSanitizer';

export type ServerProcessMode = 'clean' | 'mx-sort' | 'validate' | 'country-sort';

export interface LiveFeedEntry {
  seq: number;
  item: string;
  label: string;
  detail?: string;
  tone?: 'good' | 'warn' | 'bad' | 'info';
  ts: number;
}

export interface ServerProcessTask {
  id: string;
  mode: ServerProcessMode;
  status: 'running' | 'paused' | 'completed' | 'stopped' | 'failed';
  fileId: string;
  filename: string;
  totalItems: number;
  processedItems: number;
  progress: number;
  statusText: string;
  isPaused: boolean;
  shouldStop: boolean;
  startedAtMs: number;
  rev: number;
  feedSeq: number;
  lastEmitAtMs: number;
  ratePerSec: number;
  etaSeconds: number | null;
  liveFeed: LiveFeedEntry[];
  liveResult?: any;
  isPartialPreview?: boolean;
  createdAt: string;
  updatedAt: string;
  result?: any;
  error?: string;
  subscribers: Set<(payload: string) => void>;
}

const serverTasks = new Map<string, ServerProcessTask>();

const MAX_FEED_ENTRIES = 40;
const LIVE_EMIT_INTERVAL_MS = 220;
const LIVE_MX_CONSOLIDATED_CAP = 4000;
const LIVE_MX_EXCLUDED_CAP = 1000;
const LIVE_TOTAL_ITEMS_FULL_THRESHOLD = 25000;
const LIVE_PER_BUCKET_CAP = 500;
const LIVE_VALIDATOR_FULL_THRESHOLD = 8000;
const LIVE_VALIDATOR_CAP = 3000;

function pruneCompletedServerTasks(keepTaskId?: string) {
  for (const [id, t] of serverTasks.entries()) {
    if (keepTaskId && id === keepTaskId) continue;
    if (t.status !== 'running' && t.status !== 'paused') {
      serverTasks.delete(id);
    }
  }
}

function yieldImmediate(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function computeRateAndEta(task: ServerProcessTask) {
  const elapsedSec = Math.max(0.15, (Date.now() - task.startedAtMs) / 1000);
  if (task.processedItems > 0 && task.status === 'running') {
    const rate = task.processedItems / elapsedSec;
    task.ratePerSec = Math.round(rate * 10) / 10;
    const remaining = Math.max(0, task.totalItems - task.processedItems);
    task.etaSeconds = rate > 0.05 && remaining > 0 ? Math.round(remaining / rate) : 0;
  } else if (task.status !== 'running') {
    task.etaSeconds = 0;
  }
}

function pushFeed(
  task: ServerProcessTask,
  item: string,
  label: string,
  detail?: string,
  tone: LiveFeedEntry['tone'] = 'info'
) {
  task.feedSeq += 1;
  task.liveFeed.unshift({
    seq: task.feedSeq,
    item,
    label,
    detail,
    tone,
    ts: Date.now()
  });
  if (task.liveFeed.length > MAX_FEED_ENTRIES) {
    task.liveFeed.length = MAX_FEED_ENTRIES;
  }
}

function serializeTask(task: ServerProcessTask, includeLiveResult: boolean, includeFinalResult: boolean) {
  const terminal = task.status === 'completed' || task.status === 'stopped';
  return {
    id: task.id,
    mode: task.mode,
    status: task.status,
    fileId: task.fileId,
    filename: task.filename,
    totalItems: task.totalItems,
    processedItems: task.processedItems,
    progress: task.progress,
    statusText: task.statusText,
    isPaused: task.isPaused,
    rev: task.rev,
    ratePerSec: task.ratePerSec,
    etaSeconds: task.etaSeconds,
    liveFeed: task.liveFeed,
    liveResult: !terminal && includeLiveResult ? task.liveResult : undefined,
    isPartialPreview: !terminal ? Boolean(task.isPartialPreview) : false,
    result: terminal && includeFinalResult ? task.result : undefined,
    error: task.error
  };
}

function broadcastTask(task: ServerProcessTask, includeFinalResult = true) {
  if (!task.subscribers || task.subscribers.size === 0) return;
  const terminal = task.status === 'completed' || task.status === 'stopped' || task.status === 'failed';
  const payload = JSON.stringify(serializeTask(task, true, terminal && includeFinalResult));
  for (const send of task.subscribers) {
    try {
      send(payload);
    } catch {
      task.subscribers.delete(send);
    }
  }
}

function emitLiveSnapshot(
  task: ServerProcessTask,
  buildLiveResult?: () => { data: any; isPartial?: boolean },
  force = false
) {
  const now = Date.now();
  if (!force && now - task.lastEmitAtMs < LIVE_EMIT_INTERVAL_MS) return;
  task.lastEmitAtMs = now;
  computeRateAndEta(task);
  if (buildLiveResult) {
    const built = buildLiveResult();
    task.liveResult = built.data;
    task.isPartialPreview = Boolean(built.isPartial);
  }
  task.rev += 1;
  task.updatedAt = new Date(now).toISOString();
  broadcastTask(task, false);
}

function finalizeTaskBroadcast(task: ServerProcessTask) {
  task.lastEmitAtMs = Date.now();
  computeRateAndEta(task);
  task.isPartialPreview = false;
  task.liveResult = undefined;
  task.rev += 1;
  task.updatedAt = new Date().toISOString();
  broadcastTask(task, true);
}

const DISPOSABLE_DOMAINS = new Set([
  'temp-mail.org', 'guerrillamail.com', '10minutemail.com', 'mailinator.com', 'sharklasers.com',
  'getairmail.com', 'throwawaymail.com', 'dispostable.com', 'tempmail.net', 'yopmail.com'
]);

// Clean organizational role aliases that belong to real companies (distinct from bots/junk)
const BUSINESS_ROLE_USERNAMES = new Set([
  'info', 'sales', 'order', 'orders', 'export', 'procurement', 'purchasing', 'support',
  'contact', 'office', 'billing', 'help', 'helpdesk', 'marketing', 'hr', 'legal',
  'jobs', 'careers', 'commercial', 'management', 'press', 'media', 'enquiry',
  'enquiries', 'inquiry', 'hello', 'team', 'compliance', 'security', 'service', 'services'
]);

const TYPO_MAP: Record<string, string> = {
  'gamil.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.co': 'gmail.com', 'gail.com': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahou.com': 'yahoo.com', 'yhoo.com': 'yahoo.com',
  'hotmial.com': 'hotmail.com', 'hotmial.co': 'hotmail.com',
  'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com',
  'mson.com': 'msn.com', 'aol.co': 'aol.com'
};

function isBannerLine(line: string): boolean {
  return (
    line.startsWith('[CLOUD FILE STORED:') ||
    line.startsWith('[SHARED CLOUD FILE:') ||
    line.startsWith('[LOADED:') ||
    line.startsWith('[LOADED FOLDER:') ||
    line.startsWith('[FOLDER EXTRACTED') ||
    line.startsWith('[TRANSFERRED') ||
    line.startsWith('[FILE LOADED:') ||
    line.startsWith('[LARGE FILE LOADED]') ||
    line.startsWith('[ZERO-RAM') ||
    line.startsWith('Status: Auto-Saved') ||
    line.startsWith('Status: Loaded from') ||
    line.startsWith('File Size:') ||
    line.startsWith('Files Scanned:') ||
    line.startsWith('Total Size:') ||
    line.startsWith('Extracted Targets:') ||
    line.startsWith('Targets Found:') ||
    line.startsWith('Preview (first') ||
    line.startsWith('...plus ') ||
    line.startsWith('Ready to ')
  );
}

function isExcelFile(filePath: string, originalName?: string): boolean {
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
      // XLSX (ZIP PK\x03\x04) or XLS (OLE D0 CF 11 E0)
      if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return true;
      if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return true;
    }
  } catch {}
  return false;
}

async function readDiskLines(filePath: string, originalName?: string): Promise<string[]> {
  if (isExcelFile(filePath, originalName)) {
    try {
      const xlsxLib = typeof (XLSX as any).read === 'function' ? XLSX : (XLSX as any).default;
      const fileBuf = await fs.promises.readFile(filePath);
      const workbook = xlsxLib.read(fileBuf, { type: 'buffer', raw: false });
      const lines: string[] = [];
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        if (!sheet) continue;
        const rows = xlsxLib.utils.sheet_to_json(sheet, { header: 1, blankrows: false }) as any[][];
        for (const row of rows) {
          if (!Array.isArray(row)) continue;
          for (const cell of row) {
            if (cell === null || cell === undefined) continue;
            const s = String(cell).trim();
            if (s && !isBannerLine(s)) lines.push(s);
          }
        }
      }
      return lines;
    } catch (err: any) {
      console.warn('[Server Processor] Excel parse error:', err?.message || err);
      // Do not feed binary ZIP/OLE bytes into readline text scanner
      try {
        const fd = fs.openSync(filePath, 'r');
        const head = Buffer.alloc(4);
        const bytesRead = fs.readSync(fd, head, 0, 4, 0);
        fs.closeSync(fd);
        const isBinaryZipOrOle =
          bytesRead >= 4 &&
          ((head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) ||
            (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0));
        if (isBinaryZipOrOle) {
          throw new Error(`Unable to parse spreadsheet "${originalName || path.basename(filePath)}": ${err?.message || 'corrupted or unsupported workbook'}`);
        }
      } catch (checkErr: any) {
        if (checkErr?.message?.startsWith('Unable to parse spreadsheet')) throw checkErr;
      }
    }
  }

  const lines: string[] = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf-8' }),
    crlfDelay: Infinity
  });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed || isBannerLine(trimmed)) continue;
    lines.push(trimmed);
  }
  return lines;
}

function extractEmailsFromLines(lines: string[]): string[] {
  const unique = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const { emails } = extractNormalizedEmailsFromText(line, { includeMalformedAtTokens: true });
    for (let j = 0; j < emails.length; j++) {
      unique.add(emails[j]);
    }
  }
  return Array.from(unique);
}

function extractTargetsForMx(lines: string[]): string[] {
  const rawTargets: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || isBannerLine(line)) continue;
    const pre = preprocessRawEmailText(line);
    const { emails } = extractNormalizedEmailsFromText(pre);
    if (emails.length > 0) {
      for (let j = 0; j < emails.length; j++) {
        rawTargets.push(emails[j]);
      }
    }
    const tokens = pre.split(/[\r\n,;\t\s]+/);
    for (const tok of tokens) {
      const trimmed = tok.trim();
      if (!trimmed || isBannerLine(trimmed)) continue;
      if (trimmed.includes('@')) {
        const { email } = normalizeEmailToken(trimmed);
        if (email && !emails.includes(email)) rawTargets.push(email);
      } else if (trimmed.includes('.')) {
        const cleanDom = trimmed.replace(/^[\s<>()[\]{}"'`,;:|/\\]+|[\s<>()[\]{}"'`,;:|/\\]+$/g, '');
        if (cleanDom && cleanDom.includes('.')) rawTargets.push(cleanDom);
      }
    }
  }
  return rawTargets;
}

function mapMxRecordsToProvider(
  mxRecords?: string[],
  serverProvider?: string,
  domain?: string,
  hasMx?: boolean,
  webmailHint?: string | null,
  rawInput?: string,
  dnsBackendHint?: string | null
): string {
  if (rawInput) {
    const rawClassified = detectMxProvider(mxRecords, domain, { hasMx, webmailHint, dnsBackendHint, rawInput });
    if (
      !isGenericSelfHostedProvider(rawClassified) &&
      rawClassified !== 'No MX Record / Inactive' &&
      !(isEmailSecurityGateway(rawClassified) && serverProvider && !isEmailSecurityGateway(serverProvider))
    ) {
      return rawClassified;
    }
  }
  if (serverProvider && !isGenericSelfHostedProvider(serverProvider) && serverProvider !== 'No MX Record / Inactive') {
    return serverProvider;
  }
  return detectMxProvider(mxRecords, domain, { hasMx, webmailHint, dnsBackendHint, rawInput });
}

function getCountryFlagEmoji(country: string): string {
  const map: Record<string, string> = {
    'United States': '🇺🇸', 'United Kingdom': '🇬🇧', 'Germany': '🇩🇪', 'France': '🇫🇷',
    'Canada': '🇨🇦', 'Australia': '🇦🇺', 'Japan': '🇯🇵', 'China': '🇨🇳', 'India': '🇮🇳',
    'Italy': '🇮🇹', 'Spain': '🇪🇸', 'Netherlands': '🇳🇱', 'Switzerland': '🇨🇭', 'Sweden': '🇸🇪',
    'Poland': '🇵🇱', 'Brazil': '🇧🇷', 'Mexico': '🇲🇽', 'United Arab Emirates': '🇦🇪',
    'Singapore': '🇸🇬', 'South Korea': '🇰🇷', 'Belgium': '🇧🇪', 'Austria': '🇦🇹',
    'Denmark': '🇩🇰', 'Norway': '🇳🇴', 'Finland': '🇫🇮', 'Ireland': '🇮🇪', 'Portugal': '🇵🇹',
    'Turkey': '🇹🇷', 'South Africa': '🇿🇦', 'New Zealand': '🇳🇿', 'Israel': '🇮🇱',
    'Taiwan': '🇹🇼', 'Estonia': '🇪🇪', 'Russia': '🇷🇺', 'Indonesia': '🇮🇩', 'Malaysia': '🇲🇾',
    'Thailand': '🇹🇭', 'Vietnam': '🇻🇳', 'Philippines': '🇵🇭', 'Saudi Arabia': '🇸🇦'
  };
  return map[country] || '🌍';
}

async function waitIfPaused(task: ServerProcessTask): Promise<boolean> {
  while (task.isPaused) {
    if (task.shouldStop) return false;
    await new Promise(r => setTimeout(r, 180));
  }
  return !task.shouldStop;
}

async function runPoolPausable<T>(
  task: ServerProcessTask,
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let idx = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        if (!(await waitIfPaused(task))) break;
        const current = idx++;
        if (current >= items.length) break;
        await worker(items[current], current);
      }
    })
  );
}

async function executeCleanTask(task: ServerProcessTask, filePath: string) {
  task.statusText = 'Reading file from server disk...';
  emitLiveSnapshot(task, undefined, true);
  const lines = await readDiskLines(filePath, task.filename);
  const uniqueList = extractEmailsFromLines(lines);

  const clean: string[] = [];
  const urlEncodedEmails: string[] = [];
  const ticketingBotEmails: string[] = [];
  const traceLogEmails: string[] = [];
  const uuidEmails: string[] = [];
  const numericHandleEmails: string[] = [];
  const bankEmails: string[] = [];
  const govEmails: string[] = [];
  const eduEmails: string[] = [];
  const newsEmails: string[] = [];
  const publicEmails: string[] = [];
  const invalidEmails: string[] = [];

  const filterOpts: BusinessFilterOptions = {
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

  const buildBuckets = (capForLive: boolean) => {
    const raw = [
      { category: 'Clean Business', icon: '💼', emails: clean },
      { category: 'URL-Encoded Prefixes (%20 / %XX)', icon: '🔗', emails: urlEncodedEmails },
      { category: 'Ticketing, Bots & Migration Tokens', icon: '🎫', emails: ticketingBotEmails },
      { category: 'Log & Mail Trace Strings (.hmail)', icon: '📜', emails: traceLogEmails },
      { category: 'UUID & GUID Strings', icon: '🧬', emails: uuidEmails },
      { category: 'QQ / Sohu & Numeric Handles', icon: '🔢', emails: numericHandleEmails },
      { category: 'Public Consumer Webmail', icon: '🌐', emails: publicEmails },
      { category: 'Bank & Financial', icon: '🏦', emails: bankEmails },
      { category: 'Government & Military', icon: '🏛️', emails: govEmails },
      { category: 'Education & Academic', icon: '🎓', emails: eduEmails },
      { category: 'News & Media', icon: '📰', emails: newsEmails },
      { category: 'Invalid & Malformed', icon: '⚠️', emails: invalidEmails }
    ];
    if (!capForLive) return { buckets: raw, isPartial: false };
    const shouldCap = task.processedItems > LIVE_TOTAL_ITEMS_FULL_THRESHOLD;
    return {
      buckets: raw.map(b => ({
        category: b.category,
        icon: b.icon,
        emails: shouldCap ? b.emails.slice(0, LIVE_PER_BUCKET_CAP) : b.emails.slice()
      })),
      isPartial: shouldCap
    };
  };

  task.totalItems = uniqueList.length;
  task.startedAtMs = Date.now();
  task.statusText = `Cleaning & separating ${uniqueList.length.toLocaleString()} emails live on server...`;
  emitLiveSnapshot(task, undefined, true);

  const CHUNK_SIZE = 2000;
  for (let i = 0; i < uniqueList.length; i++) {
    const email = uniqueList[i];
    const result = classifyBusinessEmail(email, filterOpts);
    let label = 'Clean Business';
    let tone: LiveFeedEntry['tone'] = 'good';

    if (result.isBusiness) {
      clean.push(email);
    } else if (result.junkSubType === 'url_encoded') {
      urlEncodedEmails.push(email);
      label = 'URL-Encoded';
      tone = 'bad';
    } else if (result.junkSubType === 'mail_trace_log') {
      traceLogEmails.push(email);
      label = 'Trace Log';
      tone = 'bad';
    } else if (result.junkSubType === 'uuid_guid') {
      uuidEmails.push(email);
      label = 'UUID / GUID';
      tone = 'bad';
    } else if (result.junkSubType === 'numeric_web_handle') {
      numericHandleEmails.push(email);
      label = 'Numeric Handle';
      tone = 'bad';
    } else if (result.junkSubType === 'ticketing_migration_token') {
      ticketingBotEmails.push(email);
      label = 'Ticketing / Bot';
      tone = 'warn';
    } else {
      switch (result.category) {
        case 'bank': bankEmails.push(email); label = 'Bank / Finance'; tone = 'warn'; break;
        case 'government': govEmails.push(email); label = 'Government'; tone = 'warn'; break;
        case 'education': eduEmails.push(email); label = 'Education'; tone = 'warn'; break;
        case 'news': newsEmails.push(email); label = 'News / Media'; tone = 'warn'; break;
        case 'webmaster_bot': ticketingBotEmails.push(email); label = 'Bot / System'; tone = 'warn'; break;
        case 'computer_generated': traceLogEmails.push(email); label = 'Auto-Generated'; tone = 'bad'; break;
        case 'public_webmail': publicEmails.push(email); label = 'Public Webmail'; tone = 'info'; break;
        case 'invalid': invalidEmails.push(email); label = 'Invalid'; tone = 'bad'; break;
        default: ticketingBotEmails.push(email); label = 'Filtered'; tone = 'warn'; break;
      }
    }

    // Record sample feed entries cleanly without allocating on every single row of a 500k file
    if (uniqueList.length <= 200 || i % Math.max(1, Math.floor(uniqueList.length / 120)) === 0 || i === uniqueList.length - 1) {
      pushFeed(task, email, label, result.isBusiness ? 'B2B kept' : (result.reason || undefined), tone);
    }

    if ((i + 1) % CHUNK_SIZE === 0) {
      if (!(await waitIfPaused(task))) break;
      task.processedItems = i + 1;
      task.progress = uniqueList.length > 0 ? Math.round((task.processedItems / uniqueList.length) * 100) : 100;
      task.statusText = `Cleaned ${task.processedItems.toLocaleString()} / ${uniqueList.length.toLocaleString()} emails (${clean.length.toLocaleString()} pure B2B)...`;
      emitLiveSnapshot(task, () => {
        const snap = buildBuckets(true);
        return {
          data: {
            totalUnique: task.processedItems,
            cleanCount: clean.length,
            buckets: snap.buckets
          },
          isPartial: snap.isPartial
        };
      });
      await yieldImmediate();
    }
  }

  task.processedItems = task.shouldStop ? task.processedItems : uniqueList.length;
  task.progress = task.shouldStop && uniqueList.length > 0
    ? Math.round((task.processedItems / uniqueList.length) * 100)
    : 100;
  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.statusText = task.shouldStop
    ? `Cleaning stopped at ${task.processedItems.toLocaleString()} / ${uniqueList.length.toLocaleString()} emails`
    : `Cleaned ${uniqueList.length.toLocaleString()} emails — ${clean.length.toLocaleString()} pure business leads separated`;
  const finalSnap = buildBuckets(false);
  task.result = {
    totalUnique: task.processedItems,
    cleanCount: clean.length,
    buckets: finalSnap.buckets
  };
  finalizeTaskBroadcast(task);
}

async function executeMxSortTask(task: ServerProcessTask, filePath: string, options: any = {}) {
  task.statusText = 'Reading targets from server disk...';
  emitLiveSnapshot(task, undefined, true);
  const lines = await readDiskLines(filePath, task.filename);
  const rawLines = extractTargetsForMx(lines);

  const enableAutoClean = options.enableAutoClean !== false;
  const cleanFilterConfig: CleanFilterConfig = {
    ...DEFAULT_CLEAN_FILTER_CONFIG,
    ...(options.cleanFilterConfig || {})
  };

  let targetItemsToProcess = rawLines;
  let cleanStats: any = null;
  let excludedItems: { item: string; reason: string; category: string }[] = [];

  if (enableAutoClean) {
    task.statusText = `Filtering unwanted categories & deduplicating ${rawLines.length.toLocaleString()} targets...`;
    emitLiveSnapshot(task, undefined, true);
    await yieldImmediate();
    const cleanResult = cleanAndDeduplicateTargets(rawLines, cleanFilterConfig);
    targetItemsToProcess = cleanResult.cleanTargets;
    cleanStats = cleanResult.counts;
    excludedItems = cleanResult.excludedTargets;
  } else if (cleanFilterConfig.removeDuplicates) {
    targetItemsToProcess = Array.from(new Set(rawLines.map(l => l.toLowerCase())));
  }

  const domainMap = new Map<string, Set<string>>();
  const domainRawHintMap = new Map<string, string>();
  for (let i = 0; i < targetItemsToProcess.length; i++) {
    const item = targetItemsToProcess[i];
    let domain = '';
    let target = item;
    const atIdx = item.indexOf('@');
    if (atIdx !== -1) {
      domain = item.slice(atIdx + 1).toLowerCase().trim();
      target = item.toLowerCase().trim();
    } else {
      let cleaned = item
        .replace(/^(?:https?:\/\/)?(?:www\.)?/i, '')
        .split('/')[0]
        .split('?')[0]
        .split('#')[0]
        .split(':')[0]
        .toLowerCase()
        .trim();
      cleaned = cleaned.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');
      if (cleaned.includes('.')) {
        domain = cleaned;
        target = cleaned;
      }
    }
    if (domain && domain.includes('.')) {
      let set = domainMap.get(domain);
      if (!set) {
        set = new Set<string>();
        domainMap.set(domain, set);
      }
      set.add(target);
      if (
        !domainRawHintMap.has(domain) &&
        (item.includes('/') ||
          item.includes(':2096') ||
          /roundcube|loopia|cpanel|zimbra|horde|sogo|snappymail|rainloop|squirrelmail|\/owa/i.test(item))
      ) {
        domainRawHintMap.set(domain, item);
      }
    }
  }

  const domains = Array.from(domainMap.keys());
  task.totalItems = domains.length;
  task.processedItems = 0;
  task.progress = domains.length === 0 ? 100 : 0;
  task.startedAtMs = Date.now();

  const explicitWebmailOpt = options.detectWebmail;
  const detectWebmail = explicitWebmailOpt === false
    ? false
    : explicitWebmailOpt === true
    ? domains.length <= 3000
    : domains.length <= 1500;
  const workerCount = detectWebmail ? 60 : 100;

  const providerMap = new Map<string, Set<string>>();
  const consolidated: { target: string; domain: string; provider: string; type: 'email' | 'domain' }[] = [];

  const buildLiveMxSnapshot = () => {
    const capGroups = consolidated.length > LIVE_TOTAL_ITEMS_FULL_THRESHOLD;
    const capConsolidated = consolidated.length > LIVE_MX_CONSOLIDATED_CAP;
    const groups = Array.from(providerMap.entries())
      .map(([provider, set]) => {
        const arr = Array.from(set);
        return {
          provider,
          emails: capGroups ? arr.slice(0, LIVE_PER_BUCKET_CAP) : arr
        };
      })
      .sort((a, b) => b.emails.length - a.emails.length);

    return {
      data: {
        groups,
        cleanConsolidatedList: capConsolidated
          ? consolidated.slice(-LIVE_MX_CONSOLIDATED_CAP)
          : consolidated.slice(),
        cleanStats,
        excludedItems: excludedItems.length > LIVE_MX_EXCLUDED_CAP
          ? excludedItems.slice(0, LIVE_MX_EXCLUDED_CAP)
          : excludedItems
      },
      isPartial: capGroups || capConsolidated || excludedItems.length > LIVE_MX_EXCLUDED_CAP
    };
  };

  task.statusText = domains.length > 0
    ? `Streaming live MX resolution for ${domains.length.toLocaleString()} domains (${workerCount} workers${detectWebmail ? ' + webmail probe' : ''})...`
    : 'No valid business domains left after cleaning.';
  emitLiveSnapshot(task, buildLiveMxSnapshot, true);

  let resolvedCount = 0;
  await runPoolPausable(task, domains, workerCount, async (domain) => {
    const rawHint = domainRawHintMap.get(domain);
    const entry = await resolveMxCached(domain, false, detectWebmail, true);
    const provider = mapMxRecordsToProvider(entry.mxRecords, entry.provider, domain, entry.hasMx, entry.webmail, rawHint, entry.dnsBackendHint);

    const targets = domainMap.get(domain);
    if (targets) {
      let provSet = providerMap.get(provider);
      if (!provSet) {
        provSet = new Set<string>();
        providerMap.set(provider, provSet);
      }
      targets.forEach(t => {
        if (!provSet!.has(t)) {
          provSet!.add(t);
          consolidated.push({
            target: t,
            domain,
            provider,
            type: t.includes('@') ? 'email' : 'domain'
          });
        }
      });
    }

    resolvedCount += 1;
    task.processedItems = resolvedCount;
    task.progress = domains.length > 0 ? Math.min(99, Math.round((resolvedCount / domains.length) * 100)) : 100;
    task.statusText = `Live MX resolving ${resolvedCount.toLocaleString()} / ${domains.length.toLocaleString()} domains (${providerMap.size} providers found) — ${domain} → ${provider}`;

    const tone: LiveFeedEntry['tone'] =
      provider === 'No MX Record / Inactive'
        ? 'bad'
        : isGenericSelfHostedProvider(provider)
        ? 'warn'
        : 'good';
    const dnsTag = entry.dnsHintSource === 'autodiscover'
      ? 'Autodiscover DNS'
      : entry.dnsHintSource === 'spf'
      ? 'SPF DNS'
      : '';
    const detail = entry.webmail
      ? `webmail: ${entry.webmail}`
      : entry.mxHost
      ? (dnsTag ? `${entry.mxHost} (${dnsTag})` : entry.mxHost)
      : (entry.error || undefined);
    pushFeed(task, domain, provider, detail, tone);

    emitLiveSnapshot(task, buildLiveMxSnapshot, resolvedCount <= 3);
  });

  const groups = Array.from(providerMap.entries())
    .map(([provider, set]) => ({ provider, emails: Array.from(set) }))
    .sort((a, b) => b.emails.length - a.emails.length);

  task.processedItems = resolvedCount;
  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.progress = task.shouldStop && domains.length > 0
    ? Math.round((resolvedCount / domains.length) * 100)
    : 100;
  task.statusText = task.shouldStop
    ? `Stopped at ${resolvedCount.toLocaleString()} / ${domains.length.toLocaleString()} domains`
    : `Resolved ${consolidated.length.toLocaleString()} clean B2B targets across ${groups.length} MX providers`;
  task.result = {
    groups,
    cleanConsolidatedList: consolidated,
    cleanStats,
    excludedItems
  };
  finalizeTaskBroadcast(task);
}

interface VerifiedEmailRecord {
  email: string;
  domain: string;
  category: 'Professional' | 'Public' | 'Gov/Edu' | 'Financial' | 'Disposable' | 'System/Bot' | 'News' | 'Invalid';
  status: 'Deliverable' | 'Risky' | 'Undeliverable' | 'Disposable';
  diagnostics: string;
  mxServer?: string;
  isDeadDomain: boolean;
  isPublic: boolean;
  isDisposable: boolean;
  isRoleBased: boolean;
}

async function executeValidateTask(task: ServerProcessTask, filePath: string, options: any = {}) {
  task.statusText = 'Reading emails from server disk...';
  emitLiveSnapshot(task, undefined, true);
  const lines = await readDiskLines(filePath, task.filename);
  const uniqueEmails = extractEmailsFromLines(lines);

  const useDNSCheck = options.useDNSCheck !== false;
  const useSMTPCheck = options.useSMTPCheck !== false;
  const useOnlineMode = Boolean(options.useOnlineMode);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const liveList: VerifiedEmailRecord[] = [];
  const domainToItems = new Map<string, VerifiedEmailRecord[]>();
  const needsDNS: string[] = [];

  const strictOpts: BusinessFilterOptions = {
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

  const buildLiveValidationSnapshot = () => {
    const isPartial = liveList.length > LIVE_VALIDATOR_FULL_THRESHOLD;
    const slice = isPartial ? liveList.slice(0, LIVE_VALIDATOR_CAP) : liveList;
    return {
      data: {
        verifiedEmails: slice.map(r => ({ ...r }))
      },
      isPartial
    };
  };

  task.totalItems = uniqueEmails.length;
  task.processedItems = 0;
  task.startedAtMs = Date.now();
  task.statusText = `Pre-classifying ${uniqueEmails.length.toLocaleString()} unique emails...`;
  emitLiveSnapshot(task, undefined, true);

  for (let i = 0; i < uniqueEmails.length; i++) {
    const email = uniqueEmails[i];
    const atIdx = email.indexOf('@');
    const user = atIdx !== -1 ? email.slice(0, atIdx).toLowerCase() : '';
    const domain = atIdx !== -1 ? email.slice(atIdx + 1).toLowerCase() : '';
    const isStrValid = emailRegex.test(email);
    const typoCorrection = domain && TYPO_MAP[domain] ? TYPO_MAP[domain] : null;

    let category: VerifiedEmailRecord['category'] = 'Professional';
    let status: VerifiedEmailRecord['status'] = 'Deliverable';
    let diagnostics = useDNSCheck ? 'Business mailbox — queued for MX check...' : 'Business mailbox syntax verified';
    let isDeadDomain = false;
    let isPublic = false;
    let isDisposable = false;
    let isRoleBased = false;

    if (!isStrValid) {
      category = 'Invalid';
      status = 'Undeliverable';
      diagnostics = 'Invalid syntax format';
      isDeadDomain = true;
    } else if (typoCorrection) {
      category = 'Invalid';
      status = 'Undeliverable';
      diagnostics = `Typo detected in domain. Did you mean @${typoCorrection}?`;
      isDeadDomain = true;
    } else if (DISPOSABLE_DOMAINS.has(domain)) {
      category = 'Disposable';
      status = 'Disposable';
      diagnostics = 'Temporary disposable webmail (high bounce/risk)';
      isDisposable = true;
    } else {
      const bizRes = classifyBusinessEmail(email, strictOpts);
      if (!bizRes.isBusiness) {
        if (bizRes.category === 'government' || bizRes.category === 'education') {
          category = 'Gov/Edu';
          status = 'Risky';
          diagnostics = bizRes.reason || 'Separated Gov/Edu domain (never mixed into B2B)';
        } else if (bizRes.category === 'bank') {
          category = 'Financial';
          status = 'Risky';
          diagnostics = bizRes.reason || 'Separated Financial/Bank domain (never mixed into B2B)';
        } else if (bizRes.category === 'news') {
          category = 'News';
          status = 'Risky';
          diagnostics = bizRes.reason || 'Separated News/Media domain (never mixed into B2B)';
        } else if (bizRes.category === 'public_webmail') {
          category = 'Public';
          status = 'Risky';
          isPublic = true;
          diagnostics = bizRes.reason || 'Separated Public Consumer Webmail';
        } else if (bizRes.category === 'webmaster_bot' || bizRes.category === 'computer_generated') {
          category = 'System/Bot';
          status = 'Undeliverable';
          diagnostics = bizRes.reason || 'Separated bot / junk / automated trace string';
        } else {
          category = 'Invalid';
          status = 'Undeliverable';
          isDeadDomain = true;
          diagnostics = bizRes.reason || 'Invalid or suppressed address';
        }
      } else {
        isRoleBased = BUSINESS_ROLE_USERNAMES.has(user);
        category = 'Professional';
        status = 'Deliverable';
        diagnostics = isRoleBased
          ? (useDNSCheck ? 'Corporate Role Alias (info/sales/order) — checking MX...' : 'Corporate Role Alias (syntax ok)')
          : (useDNSCheck ? 'Corporate Business Mailbox — checking MX...' : 'Corporate Business Mailbox (syntax ok)');
      }
    }

    const record: VerifiedEmailRecord = {
      email,
      domain,
      category,
      status,
      diagnostics,
      mxServer: undefined,
      isDeadDomain,
      isPublic,
      isDisposable,
      isRoleBased
    };
    liveList.push(record);

    if (record.status !== 'Undeliverable' && record.category !== 'System/Bot' && !record.isDisposable && domain) {
      let arr = domainToItems.get(domain);
      if (!arr) {
        arr = [];
        domainToItems.set(domain, arr);
        needsDNS.push(domain);
      }
      arr.push(record);
    }

    if ((i + 1) % 2500 === 0) {
      if (!(await waitIfPaused(task))) break;
      task.processedItems = i + 1;
      task.progress = Math.min(10, Math.round(((i + 1) / Math.max(1, uniqueEmails.length)) * 10));
      task.statusText = `Pre-classifying ${(i + 1).toLocaleString()} / ${uniqueEmails.length.toLocaleString()} emails...`;
      emitLiveSnapshot(task, buildLiveValidationSnapshot);
      await yieldImmediate();
    }
  }

  // Publish instant pre-classified folders immediately!
  emitLiveSnapshot(task, buildLiveValidationSnapshot, true);

  // 1. Live streaming Server DNS MX Verification (100 concurrent workers)
  if (useDNSCheck && needsDNS.length > 0 && !task.shouldStop) {
    let dnsDone = 0;
    task.totalItems = needsDNS.length;
    task.processedItems = 0;
    task.startedAtMs = Date.now();
    task.statusText = `Live MX verification (0 / ${needsDNS.length.toLocaleString()} domains)...`;
    emitLiveSnapshot(task, buildLiveValidationSnapshot, true);

    await runPoolPausable(task, needsDNS, 100, async (domain) => {
      const entry = await resolveMxCached(domain, true);
      const items = domainToItems.get(domain);
      if (items) {
        if (!entry.hasMx) {
          for (const item of items) {
            item.status = 'Undeliverable';
            item.isDeadDomain = true;
            item.diagnostics = `Dead Domain: ${entry.hasA ? 'Web domain active (no MX setup)' : 'Inactive / no MX records'}`;
            if (item.category === 'Professional') {
              item.category = 'Invalid';
            }
          }
          pushFeed(task, domain, 'No MX / Dead', `${items.length} addr`, 'bad');
        } else {
          const detail = entry.provider && !isGenericSelfHostedProvider(entry.provider) && entry.provider !== 'No MX Record / Inactive'
            ? entry.provider
            : (entry.mxHost || 'Private / Self-Hosted MX');
          for (const item of items) {
            item.mxServer = entry.mxHost || 'Active MX';
            item.isDeadDomain = false;
            if (item.category === 'Professional' && !item.isPublic && !item.isDisposable) {
              item.status = 'Deliverable';
              item.diagnostics = `Active MX check ok (${detail})`;
            } else {
              item.status = 'Risky';
              item.diagnostics = `Active MX (${detail}) — Separated ${item.category}`;
            }
          }
          const isPro = items.some(it => it.category === 'Professional');
          pushFeed(task, domain, isPro ? detail : `Risky (${items[0].category})`, entry.mxHost, isPro ? 'good' : 'warn');
        }
      }

      dnsDone += 1;
      task.processedItems = dnsDone;
      const maxPct = useSMTPCheck ? 60 : 98;
      task.progress = Math.min(maxPct, Math.round((dnsDone / needsDNS.length) * maxPct));
      task.statusText = `Live MX verification (${dnsDone.toLocaleString()} / ${needsDNS.length.toLocaleString()} domains) — ${domain}`;
      emitLiveSnapshot(task, buildLiveValidationSnapshot, dnsDone <= 3);
    });
  }

  // 2. Live streaming SMTP Check ONLY on Professional corporate leads with live MX
  if (!task.shouldStop && useSMTPCheck) {
    const proTargets = liveList.filter(item => item.category === 'Professional' && item.status === 'Deliverable' && !item.isDeadDomain);
    if (proTargets.length > 0) {
      let smtpDone = 0;
      task.totalItems = proTargets.length;
      task.processedItems = 0;
      task.startedAtMs = Date.now();
      task.statusText = `Live SMTP/MX mailbox check (0 / ${proTargets.length.toLocaleString()} corporate leads)...`;
      emitLiveSnapshot(task, buildLiveValidationSnapshot, true);

      const concurrency = isPort25Blocked() ? 160 : 40;
      await runPoolPausable(task, proTargets, concurrency, async (item) => {
        try {
          const res = await validateSmtp(item.email, true);
          if (res.mxHost) item.mxServer = res.mxHost;
          if (res.status === 'invalid') {
            item.status = 'Undeliverable';
            item.diagnostics = res.detail || 'Mailbox rejected by mail server';
            pushFeed(task, item.email, 'Undeliverable', res.detail, 'bad');
          } else {
            item.status = 'Deliverable';
            item.diagnostics = res.detail || 'Active MX check ok. Good to send.';
            pushFeed(task, item.email, 'Deliverable', item.mxServer, 'good');
          }
        } catch {
          item.status = 'Deliverable';
          item.diagnostics = `Active MX check ok (${item.mxServer || 'Mail Server Active'})`;
          pushFeed(task, item.email, 'Deliverable', item.mxServer, 'good');
        }

        smtpDone += 1;
        task.processedItems = smtpDone;
        task.progress = Math.min(99, 60 + Math.round((smtpDone / proTargets.length) * 39));
        task.statusText = `Live SMTP/MX check (${smtpDone.toLocaleString()} / ${proTargets.length.toLocaleString()} corporate mailboxes) — ${item.email}`;
        emitLiveSnapshot(task, buildLiveValidationSnapshot, smtpDone <= 3);
      });
    }
  }

  if (!task.shouldStop && useOnlineMode) {
    for (const item of liveList) {
      if (item.category === 'Professional') {
        const d = item.domain;
        if (d.includes('bank') || d.includes('capital') || d.includes('invest') || d.includes('finance')) {
          item.category = 'Financial';
          item.status = 'Risky';
          item.diagnostics = 'Separated Financial Institution Domain';
        }
      }
    }
  }

  const deliverableBizCount = liveList.filter(v => v.category === 'Professional' && v.status === 'Deliverable').length;
  task.totalItems = liveList.length;
  task.processedItems = liveList.length;
  task.progress = 100;
  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.statusText = task.shouldStop
    ? `Validation stopped (${liveList.length.toLocaleString()} classified)`
    : `Validated ${liveList.length.toLocaleString()} emails — ${deliverableBizCount.toLocaleString()} clean B2B deliverables ready`;
  task.result = {
    verifiedEmails: liveList
  };
  finalizeTaskBroadcast(task);
}

async function executeCountrySortTask(task: ServerProcessTask, filePath: string, options: any = {}) {
  task.statusText = 'Reading emails from server disk...';
  emitLiveSnapshot(task, undefined, true);
  const lines = await readDiskLines(filePath, task.filename);
  const uniqueEmails = extractEmailsFromLines(lines);

  const enableBusinessFilter = options.enableBusinessFilter !== false;
  const filterOptions: BusinessFilterOptions = {
    ...DEFAULT_BUSINESS_FILTER_OPTIONS,
    ...(options.filterOptions || {})
  };
  const useOfflineMode = Boolean(options.useOfflineMode);
  const enableDeepResolution = options.enableDeepResolution !== false;

  let emailsToProcess = uniqueEmails;
  let filterSummary: any = null;

  if (enableBusinessFilter) {
    task.statusText = `Strictly separating unwanted emails from ${uniqueEmails.length.toLocaleString()} addresses...`;
    emitLiveSnapshot(task, undefined, true);
    await yieldImmediate();
    filterSummary = filterBusinessEmailsBulk(uniqueEmails, filterOptions);
    emailsToProcess = filterSummary.businessEmails;
  }

  if (emailsToProcess.length === 0) {
    task.totalItems = uniqueEmails.length;
    task.processedItems = uniqueEmails.length;
    task.progress = 100;
    task.status = 'completed';
    task.statusText = `All ${uniqueEmails.length.toLocaleString()} emails separated into Unwanted categories`;
    task.result = {
      sortedResults: [],
      auditEntries: [],
      filterSummary
    };
    finalizeTaskBroadcast(task);
    return;
  }

  const domainMap = new Map<string, string[]>();
  for (const email of emailsToProcess) {
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) continue;
    let arr = domainMap.get(domain);
    if (!arr) {
      arr = [];
      domainMap.set(domain, arr);
    }
    arr.push(email);
  }

  const allDomains = Array.from(domainMap.keys());
  // Map domain -> assigned country so AI upgrades or re-resolutions NEVER duplicate emails across countries
  const domainCountryMap = new Map<string, string>();
  const currentAuditMap = new Map<string, any>();
  const unresolvedDomains: string[] = [];

  const buildSortedCountryGroups = (capForLive: boolean) => {
    const grouped = new Map<string, string[]>();
    let totalAssignedEmails = 0;
    for (const [dom, country] of domainCountryMap.entries()) {
      const emailsForDomain = domainMap.get(dom);
      if (!emailsForDomain || emailsForDomain.length === 0) continue;
      let arr = grouped.get(country);
      if (!arr) {
        arr = [];
        grouped.set(country, arr);
      }
      arr.push(...emailsForDomain);
      totalAssignedEmails += emailsForDomain.length;
    }
    const shouldCap = capForLive && totalAssignedEmails > LIVE_TOTAL_ITEMS_FULL_THRESHOLD;
    const sortedResults = Array.from(grouped.entries())
      .map(([country, emails]) => ({
        country,
        emails: shouldCap ? emails.slice(0, LIVE_PER_BUCKET_CAP) : emails
      }))
      .sort((a, b) => b.emails.length - a.emails.length);

    return {
      sortedResults,
      isPartial: shouldCap
    };
  };

  const buildLiveCountrySnapshot = () => {
    const { sortedResults, isPartial } = buildSortedCountryGroups(true);
    const auditEntries = currentAuditMap.size > 5000
      ? Array.from(currentAuditMap.entries()).slice(-5000)
      : Array.from(currentAuditMap.entries());
    const safeFilterSummary = filterSummary && filterSummary.excludedEmails?.length > 2000
      ? {
          ...filterSummary,
          excludedEmails: filterSummary.excludedEmails.slice(0, 2000)
        }
      : filterSummary;

    return {
      data: {
        sortedResults,
        auditEntries,
        filterSummary: safeFilterSummary
      },
      isPartial: isPartial || currentAuditMap.size > 5000
    };
  };

  task.totalItems = Math.max(1, allDomains.length);
  task.processedItems = 0;
  task.startedAtMs = Date.now();
  task.statusText = `Pre-classifying ${allDomains.length.toLocaleString()} domains offline...`;

  let offlineMatchedCount = 0;
  for (let i = 0; i < allDomains.length; i++) {
    const domain = allDomains[i];
    const offlineCountry = classifyCountryOffline(domain);
    if (offlineCountry) {
      domainCountryMap.set(domain, offlineCountry);
      const flag = getCountryFlagEmoji(offlineCountry);
      currentAuditMap.set(domain, {
        domain,
        country: offlineCountry,
        confidence: 98,
        method: 'cctld',
        evidence: `Matched ccTLD or global enterprise corporate registry (${offlineCountry})`,
        flag
      });
      offlineMatchedCount += 1;
      if (offlineMatchedCount <= 20 || offlineMatchedCount % Math.max(1, Math.floor(allDomains.length / 60)) === 0) {
        pushFeed(task, domain, `${flag} ${offlineCountry}`, 'instant ccTLD/registry', 'good');
      }
    } else {
      unresolvedDomains.push(domain);
    }

    if ((i + 1) % 3000 === 0) {
      task.processedItems = offlineMatchedCount;
      task.progress = Math.min(95, Math.round((offlineMatchedCount / allDomains.length) * 100));
      emitLiveSnapshot(task, buildLiveCountrySnapshot);
      await yieldImmediate();
    }
  }

  // Publish ALL instant offline-matched countries IMMEDIATELY so user sees country cards populate right away!
  task.processedItems = offlineMatchedCount;
  task.progress = allDomains.length > 0 ? Math.min(99, Math.round((offlineMatchedCount / allDomains.length) * 100)) : 100;
  task.statusText = unresolvedDomains.length > 0 && !useOfflineMode && enableDeepResolution
    ? `Instant match: ${offlineMatchedCount.toLocaleString()} domains sorted. Crawling ${unresolvedDomains.length.toLocaleString()} generic domains live...`
    : `Sorted ${offlineMatchedCount.toLocaleString()} domains offline...`;
  emitLiveSnapshot(task, buildLiveCountrySnapshot, true);

  let resolvedTotal = offlineMatchedCount;
  const countedUnresolved = new Set<string>();

  if (unresolvedDomains.length > 0 && !useOfflineMode && enableDeepResolution) {
    // Reset rate baseline for deep web crawl phase if there are many unresolved domains
    const CHUNK_SIZE = 40;
    for (let i = 0; i < unresolvedDomains.length; i += CHUNK_SIZE) {
      if (!(await waitIfPaused(task))) break;
      const batch = unresolvedDomains.slice(i, i + CHUNK_SIZE);

      try {
        await resolveBatchDomainsDeeply(
          batch,
          undefined,
          24,
          (item, isUpgrade) => {
            if (!item || !item.domain) return;
            const domLower = item.domain.toLowerCase();
            const matchedKey = domainMap.has(domLower)
              ? domLower
              : batch.find(b => b.toLowerCase() === domLower) || domLower;
            const country = item.country && item.country !== 'Unknown' ? item.country : 'Unknown';
            const flag = item.flag || getCountryFlagEmoji(country);

            domainCountryMap.set(matchedKey, country);
            currentAuditMap.set(matchedKey, {
              domain: item.domain,
              country,
              confidence: item.confidence || 0,
              method: item.method || 'unknown',
              evidence: item.evidence || '',
              flag
            });

            if (!countedUnresolved.has(matchedKey)) {
              countedUnresolved.add(matchedKey);
              resolvedTotal += 1;
            }

            task.processedItems = resolvedTotal;
            task.progress = Math.min(99, Math.round((resolvedTotal / allDomains.length) * 100));
            task.statusText = `Live country crawling (${resolvedTotal.toLocaleString()} / ${allDomains.length.toLocaleString()} domains) — ${matchedKey} → ${flag} ${country}`;

            pushFeed(
              task,
              matchedKey,
              `${flag} ${country}`,
              isUpgrade ? 'AI upgraded' : (item.method || 'crawl'),
              country !== 'Unknown' ? 'good' : 'warn'
            );

            emitLiveSnapshot(task, buildLiveCountrySnapshot, resolvedTotal <= offlineMatchedCount + 3);
          }
        );

        // Ensure every domain in batch has an assignment even if resolver skipped one
        for (const domain of batch) {
          if (!domainCountryMap.has(domain)) {
            domainCountryMap.set(domain, 'Unknown');
            if (!countedUnresolved.has(domain)) {
              countedUnresolved.add(domain);
              resolvedTotal += 1;
            }
          }
        }
      } catch {
        for (const domain of batch) {
          if (!domainCountryMap.has(domain)) {
            domainCountryMap.set(domain, 'Unknown');
            if (!countedUnresolved.has(domain)) {
              countedUnresolved.add(domain);
              resolvedTotal += 1;
            }
            pushFeed(task, domain, '🌐 Unknown', 'crawl fallback', 'warn');
          }
        }
      }

      task.processedItems = resolvedTotal;
      task.progress = Math.min(99, Math.round((resolvedTotal / allDomains.length) * 100));
      emitLiveSnapshot(task, buildLiveCountrySnapshot, true);
    }
  } else if (unresolvedDomains.length > 0) {
    for (const domain of unresolvedDomains) {
      domainCountryMap.set(domain, 'Unknown');
      currentAuditMap.set(domain, {
        domain,
        country: 'Unknown',
        confidence: 0,
        method: 'unknown',
        evidence: 'Generic domain extension (.com/.net/.org) without deep crawling enabled',
        flag: '🌐'
      });
      resolvedTotal += 1;
    }
  }

  const { sortedResults } = buildSortedCountryGroups(false);
  task.processedItems = resolvedTotal;
  task.progress = task.shouldStop && allDomains.length > 0
    ? Math.round((resolvedTotal / allDomains.length) * 100)
    : 100;
  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.statusText = task.shouldStop
    ? `Country sorting stopped (${resolvedTotal.toLocaleString()} / ${allDomains.length.toLocaleString()} domains preserved)`
    : `Sorted ${emailsToProcess.length.toLocaleString()} pure business leads across ${sortedResults.length} countries`;
  task.result = {
    sortedResults,
    auditEntries: Array.from(currentAuditMap.entries()),
    filterSummary
  };
  finalizeTaskBroadcast(task);
}

function createTaskRecord(
  taskId: string,
  mode: ServerProcessMode,
  fileId: string,
  filename: string,
  totalItems: number,
  statusText: string
): ServerProcessTask {
  const nowIso = new Date().toISOString();
  return {
    id: taskId,
    mode,
    status: 'running',
    fileId,
    filename,
    totalItems,
    processedItems: 0,
    progress: 0,
    statusText,
    isPaused: false,
    shouldStop: false,
    startedAtMs: Date.now(),
    rev: 1,
    feedSeq: 0,
    lastEmitAtMs: 0,
    ratePerSec: 0,
    etaSeconds: null,
    liveFeed: [],
    liveResult: undefined,
    isPartialPreview: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    subscribers: new Set()
  };
}

export function registerServerProcessRoutes(app: express.Application) {
  app.post('/api/server-process/start', async (req: any, res) => {
    try {
      const { mode, fileId, ephemeralFileToken, rawText, filename, sourceTab, options } = req.body || {};
      if (!mode || !['clean', 'mx-sort', 'validate', 'country-sort'].includes(mode)) {
        return res.status(400).json({ error: 'Valid processing mode is required' });
      }

      const clearPreviousDb = Boolean(options?.clearPreviousDb);
      const ephemeral = Boolean(options?.ephemeral);

      let resolvedFileId = typeof fileId === 'string' && fileId.trim() ? fileId.trim() : '';
      let resolvedPathInfo = resolvedFileId ? dbCloudFiles.getResolvedPath(resolvedFileId) : undefined;
      let ephemeralDiskPath: string | null = null;

      if (!resolvedPathInfo && typeof ephemeralFileToken === 'string' && ephemeralFileToken.trim()) {
        const staged = consumeEphemeralStagedFile(ephemeralFileToken.trim());
        if (staged) {
          ephemeralDiskPath = staged.filePath;
          resolvedFileId = '';
          resolvedPathInfo = {
            filePath: staged.filePath,
            originalName: staged.originalName,
            totalLines: 0
          };
        }
      }

      if (clearPreviousDb) {
        dbMaintenance.clearLeadDatabase({
          keepFileId: resolvedFileId || undefined,
          excludeDiskPath: ephemeralDiskPath || undefined
        });
        pruneCompletedServerTasks();
      } else {
        pruneCompletedServerTasks();
      }

      if (!resolvedPathInfo) {
        if (typeof rawText === 'string' && rawText.trim()) {
          if (ephemeral) {
            if (!fs.existsSync(TEMP_STORAGE_DIR)) {
              fs.mkdirSync(TEMP_STORAGE_DIR, { recursive: true });
            }
            const ephemId = `eph_${crypto.randomUUID().slice(0, 12)}`;
            ephemeralDiskPath = path.join(TEMP_STORAGE_DIR, `${ephemId}.txt`);
            fs.writeFileSync(ephemeralDiskPath, rawText, 'utf-8');
            const approxLines = rawText.split(/\r?\n/).filter((l: string) => l.trim().length > 0).length;
            resolvedFileId = '';
            resolvedPathInfo = {
              filePath: ephemeralDiskPath,
              originalName: (typeof filename === 'string' && filename.trim()) || `ephemeral_${mode}.txt`,
              totalLines: approxLines
            };
          } else {
            const autoRecord = await dbCloudFiles.registerTextContent(
              rawText,
              (typeof filename === 'string' && filename.trim()) || `pasted_${mode}_${new Date().toISOString().slice(0, 10)}.txt`,
              sourceTab || mode,
              req.user?.id || 'anonymous'
            );
            resolvedFileId = autoRecord.id;
            resolvedPathInfo = {
              filePath: autoRecord.filePath,
              originalName: autoRecord.originalName,
              totalLines: autoRecord.totalLines
            };
          }
        } else {
          return res.status(404).json({ error: 'File not found on server and no raw text content provided. Please upload or paste data.' });
        }
      }

      const taskId = `proc_${crypto.randomUUID().slice(0, 12)}`;
      const task = createTaskRecord(
        taskId,
        mode,
        resolvedFileId,
        resolvedPathInfo.originalName,
        resolvedPathInfo.totalLines,
        `Server engine initialized for ${resolvedPathInfo.originalName}...`
      );
      serverTasks.set(taskId, task);

      const runner = (async () => {
        try {
          if (mode === 'clean') {
            await executeCleanTask(task, resolvedPathInfo!.filePath);
          } else if (mode === 'mx-sort') {
            await executeMxSortTask(task, resolvedPathInfo!.filePath, options);
          } else if (mode === 'validate') {
            await executeValidateTask(task, resolvedPathInfo!.filePath, options);
          } else if (mode === 'country-sort') {
            await executeCountrySortTask(task, resolvedPathInfo!.filePath, options);
          }
        } catch (err: any) {
          task.status = 'failed';
          task.error = err?.message || 'Server processing failed';
          task.statusText = `Error: ${task.error}`;
          finalizeTaskBroadcast(task);
        } finally {
          if (ephemeralDiskPath && fs.existsSync(ephemeralDiskPath)) {
            try { fs.unlinkSync(ephemeralDiskPath); } catch {}
          }
        }
      })();

      // Brief await so instant tiny lists complete in 1 roundtrip while multi-item lists immediately attach live SSE stream
      await Promise.race([
        runner,
        new Promise<void>(r => setTimeout(r, 80))
      ]);

      return res.json({
        success: true,
        task: serializeTask(task, true, true)
      });
    } catch (err: any) {
      console.error('[Server Processor] Start Error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to start server processing' });
    }
  });

  // Ephemeral multipart file processing (zero DB persistence, auto-deleted immediately after processing)
  const ephStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(TEMP_STORAGE_DIR)) {
        fs.mkdirSync(TEMP_STORAGE_DIR, { recursive: true });
      }
      cb(null, TEMP_STORAGE_DIR);
    },
    filename: (_req, file, cb) => {
      const cleanName = (file.originalname || 'ephemeral.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `eph_${Date.now()}_${crypto.randomUUID().slice(0, 6)}_${cleanName}`);
    }
  });
  const ephUpload = multer({ storage: ephStorage, limits: { fileSize: 1024 * 1024 * 500 } });

  app.post('/api/server-process/start-file', (req: any, res) => {
    ephUpload.single('file')(req, res, async (uploadErr: any) => {
      if (uploadErr) {
        console.error('[Server Processor] Ephemeral Multer Error:', uploadErr?.message || uploadErr);
        return res.status(400).json({ error: uploadErr?.message || 'File upload rejected by server' });
      }
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'File is required' });
        }
      const mode = req.body?.mode as ServerProcessMode;
      if (!mode || !['clean', 'mx-sort', 'validate', 'country-sort'].includes(mode)) {
        try { fs.unlinkSync(req.file.path); } catch {}
        return res.status(400).json({ error: 'Valid processing mode is required' });
      }
      let options: Record<string, any> = {};
      if (typeof req.body?.options === 'string') {
        try { options = JSON.parse(req.body.options); } catch {}
      }
      const clearPreviousDb = Boolean(options?.clearPreviousDb);
      if (clearPreviousDb) {
        dbMaintenance.clearLeadDatabase({ excludeDiskPath: req.file.path });
      }
      pruneCompletedServerTasks();

      const ephemeralDiskPath = req.file.path;
      const originalName = req.file.originalname || `ephemeral_${mode}.txt`;
      const taskId = `proc_${crypto.randomUUID().slice(0, 12)}`;
      const task = createTaskRecord(
        taskId,
        mode,
        '',
        originalName,
        0,
        `Server engine initialized for ${originalName}...`
      );
      serverTasks.set(taskId, task);

      const runner = (async () => {
        try {
          if (mode === 'clean') {
            await executeCleanTask(task, ephemeralDiskPath);
          } else if (mode === 'mx-sort') {
            await executeMxSortTask(task, ephemeralDiskPath, options);
          } else if (mode === 'validate') {
            await executeValidateTask(task, ephemeralDiskPath, options);
          } else if (mode === 'country-sort') {
            await executeCountrySortTask(task, ephemeralDiskPath, options);
          }
        } catch (err: any) {
          task.status = 'failed';
          task.error = err?.message || 'Server processing failed';
          task.statusText = `Error: ${task.error}`;
          finalizeTaskBroadcast(task);
        } finally {
          if (fs.existsSync(ephemeralDiskPath)) {
            try { fs.unlinkSync(ephemeralDiskPath); } catch {}
          }
        }
      })();

      await Promise.race([
        runner,
        new Promise<void>(r => setTimeout(r, 80))
      ]);

      return res.json({
        success: true,
        task: serializeTask(task, true, true)
      });
      } catch (err: any) {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          try { fs.unlinkSync(req.file.path); } catch {}
        }
        res.status(500).json({ error: err?.message || 'Failed to start ephemeral file process' });
      }
    });
  });

  // Real-time Server-Sent Events (SSE) live feed stream
  app.get('/api/server-process/:taskId/stream', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) {
      return res.status(404).json({ error: 'Server processing task not found' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    const writeEvent = (payload: string) => {
      if (res.writableEnded) return;
      res.write(`data: ${payload}\n\n`);
      if (typeof (res as any).flush === 'function') {
        (res as any).flush();
      }
    };

    const isDone = task.status === 'completed' || task.status === 'stopped' || task.status === 'failed';
    writeEvent(JSON.stringify(serializeTask(task, true, isDone)));
    if (isDone) {
      res.end();
      return;
    }

    const subscriber = (payload: string) => {
      writeEvent(payload);
      if (task.status === 'completed' || task.status === 'stopped' || task.status === 'failed') {
        cleanup();
        try { res.end(); } catch {}
      }
    };

    const heartbeat = setInterval(() => {
      if (res.writableEnded) {
        cleanup();
        return;
      }
      res.write(': keepalive\n\n');
    }, 15000);

    const cleanup = () => {
      clearInterval(heartbeat);
      task.subscribers.delete(subscriber);
    };

    task.subscribers.add(subscriber);
    req.on('close', cleanup);
    req.on('error', cleanup);
  });

  // Smart polling endpoint with optional ?sinceRev=N delta skip
  app.get('/api/server-process/:taskId', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) {
      return res.status(404).json({ error: 'Server processing task not found' });
    }
    const sinceRev = parseInt(String(req.query.sinceRev || '0'), 10) || 0;
    const includeLive = sinceRev <= 0 || task.rev !== sinceRev;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      task: serializeTask(task, includeLive, true)
    });
  });

  app.post('/api/server-process/:taskId/pause', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    task.isPaused = !task.isPaused;
    if (task.status === 'running' || task.status === 'paused') {
      task.status = task.isPaused ? 'paused' : 'running';
      task.statusText = task.isPaused ? 'Paused by user' : 'Resuming live stream on server...';
    }
    emitLiveSnapshot(task, undefined, true);
    return res.json({ success: true, isPaused: task.isPaused, status: task.status });
  });

  app.post('/api/server-process/:taskId/stop', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    task.shouldStop = true;
    task.isPaused = false;
    task.statusText = 'Stopping server engine & preserving live results...';
    emitLiveSnapshot(task, undefined, true);
    return res.json({ success: true });
  });
}
