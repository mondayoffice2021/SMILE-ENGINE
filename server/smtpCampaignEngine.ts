import fs from 'fs';
import path from 'path';
import readline from 'readline';
import crypto from 'crypto';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type express from 'express';
import { dbCloudFiles } from './db';
import type { AuthRequest } from './auth';
import { extractNormalizedEmailsFromText, normalizeEmailToken } from '../services/emailSanitizer';
import {
  parseNameFromEmail,
  isRoleBasedEmail,
  generateCompanyFromDomain,
  FREE_WEBMAIL_DOMAINS_SET,
  type NameOrderMode,
} from '../services/nameParser';
import { detectCountryAndLanguage } from '../services/countryLanguageDetector';
import { classifyCountryOffline } from '../services/offlineClassifier';
import { detectCountryFromPhone, type DomainCountryResolution } from '../services/countryDetector';
import { resolveDomainDeeply, getCachedDomainCountry } from '../services/deepCountryResolver';
import { resolveFullCompanyNamesBatch, getCachedEnrichedCompanyName } from '../services/domainEnricher';
import { translateEmailContent } from '../services/emailTranslator';
import { substituteTemplateVariables } from '../services/emailDeliverabilityService';
import { evaluateGMergeTemplate } from '../services/gmergeEngine';
import { validateEmailForOutreach } from '../services/businessEmailFilter';
import { resolveMxCached, runWithConcurrency } from './networkEngine';
import {
  recordSentRecipient,
  addManualExclusions,
  getExcludedEmailsSet,
  listExcludedRecipients,
  removeExcludedRecipient,
  clearAllExcludedRecipients,
  getExclusionSettings,
  setExclusionSettings,
} from './sentExclusionStore';
import { injectShareAccessTokens, sealAttachmentForRecipient } from './recipientCrypto';
import { isEncryptedShare } from './fileShareRoutes';
import { packageSingleFileAsZip, isZipFilenameOrMime } from './streamingZip';

function applyResolvedDomainResult(
  emailLower: string,
  resolved: DomainCountryResolution | null
): { country: string; language: string } | null {
  if (!resolved) return null;
  if (resolved.country && resolved.country !== 'Unknown' && resolved.country !== 'International') {
    const info = detectCountryAndLanguage(emailLower, resolved.country);
    if (info.language && info.language.toLowerCase() !== 'english') {
      return { country: info.country || resolved.country, language: info.language };
    }
    if (resolved.detectedLanguage && resolved.detectedLanguage.toLowerCase() !== 'english') {
      return { country: info.country || resolved.country, language: resolved.detectedLanguage };
    }
    return { country: info.country || resolved.country, language: info.language || 'English' };
  }
  if (resolved.detectedLanguage && resolved.detectedLanguage.toLowerCase() !== 'english') {
    return { country: 'International', language: resolved.detectedLanguage };
  }
  return null;
}

function resolveLeadCountryLanguageOffline(
  emailLower: string,
  rawCountry?: string,
  rawPhone?: string
): { country: string; language: string } {
  const cleanHint =
    rawCountry &&
    rawCountry !== 'N/A' &&
    rawCountry !== 'International' &&
    rawCountry !== 'Global / International' &&
    rawCountry !== 'Unknown'
      ? rawCountry.trim()
      : '';

  let langInfo = detectCountryAndLanguage(emailLower, cleanHint || undefined);

  if (langInfo.country === 'International' && !cleanHint && rawPhone) {
    const phoneCountry = detectCountryFromPhone(rawPhone);
    if (phoneCountry) {
      langInfo = detectCountryAndLanguage(emailLower, phoneCountry);
    }
  }

  if (langInfo.country === 'International' && !cleanHint) {
    try {
      const offlineCountry = classifyCountryOffline(emailLower);
      if (
        offlineCountry &&
        offlineCountry !== 'Global / International' &&
        offlineCountry !== 'International' &&
        offlineCountry !== 'Unknown' &&
        offlineCountry !== 'N/A'
      ) {
        langInfo = detectCountryAndLanguage(emailLower, offlineCountry);
      }
    } catch {
      // Keep default
    }
  }

  if (langInfo.country === 'International' && !cleanHint) {
    const domain = emailLower.split('@')[1] || '';
    if (domain && !FREE_WEBMAIL_DOMAINS_SET.has(domain)) {
      const cached = getCachedDomainCountry(domain);
      const mapped = applyResolvedDomainResult(emailLower, cached);
      if (mapped) return mapped;
    }
  }

  return {
    country: langInfo.country || 'International',
    language: langInfo.language || 'English',
  };
}

const DATA_DIR = path.join(process.cwd(), 'data');
const CAMPAIGNS_DIR = path.resolve(DATA_DIR, 'smtp_campaigns');
if (!fs.existsSync(CAMPAIGNS_DIR)) {
  fs.mkdirSync(CAMPAIGNS_DIR, { recursive: true });
}

const CAMPAIGN_ID_RE = /^cmp_[a-zA-Z0-9_-]{6,32}$/;
const MAX_FEED_ITEMS = 40;
const MAX_ATTACHMENT_TOTAL_BYTES = 15 * 1024 * 1024;
const CHECKPOINT_EVERY_N_SENDS = 25;
const SSE_MIN_INTERVAL_MS = 250;

export type CampaignPhase =
  | 'created'
  | 'processing'
  | 'translating'
  | 'ready'
  | 'sending'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'failed';

export type DispatchMode = 'smtp' | 'logger';
export type RotationStrategy = 'quota_fill' | 'round_robin' | 'least_used';

export interface SafeRelayMeta {
  id: string;
  name?: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  fromEmail?: string;
  senderName?: string;
  dailyQuota: number;
  sentCount: number;
  errorCount: number;
  status: 'active' | 'exhausted' | 'cooling_down' | 'error' | 'disabled';
  lastError?: string;
}

export interface RuntimeRelay extends SafeRelayMeta {
  pass: string;
  consecutiveErrors: number;
  cooldownUntilMs?: number;
}

export interface CampaignHeaderSettings {
  senderName: string;
  fromEmail: string;
  replyTo: string;
  organization: string;
  listUnsubscribe: string;
}

export interface CampaignAttachment {
  id: string;
  filename: string;
  contentType: string;
  content: string;
  size: number;
  isHtml: boolean;
  encoding?: 'base64' | 'utf-8';
  inline?: boolean;
  cid?: string;
  processMergeTags?: boolean;
  encryptForRecipient?: boolean;
  zipIfNotZipped?: boolean;
}

export interface LanguageTranslationEntry {
  language: string;
  recipientCount: number;
  subject: string;
  body: string;
  status: 'original' | 'pending' | 'translating' | 'translated' | 'edited' | 'failed';
  note?: string;
  updatedAt?: string;
}

export interface CampaignFeedItem {
  seq: number;
  ts: number;
  stage: 'process' | 'translate' | 'send' | 'system';
  email?: string;
  language?: string;
  message: string;
  tone: 'good' | 'warn' | 'bad' | 'info';
}

export interface CloudRecipientRecord {
  idx: number;
  email: string;
  role?: string;
  firstName: string;
  lastName: string;
  fullName: string;
  company: string;
  phone: string;
  country: string;
  language: string;
  status: 'pending' | 'sending' | 'sent' | 'failed';
  relayHost?: string;
  messageId?: string;
  response?: string;
  error?: string;
  latencyMs?: number;
  sentAt?: string;
}

export interface SmtpCampaignMeta {
  id: string;
  ownerId: string;
  name: string;
  status: CampaignPhase;
  statusText: string;
  error?: string;

  // Source cloud file
  cloudFileId: string;
  cloudFileName: string;

  // Filtering & parsing options
  skipRoleBased: boolean;
  skipFreeProviders: boolean;
  skipDeadDomains?: boolean;
  excludePreviouslySent?: boolean;
  excludeCustomList?: boolean;
  customExcludedEmails?: string[];
  nameOrder: NameOrderMode;

  // Master email content
  subject: string;
  bodyMode: 'plain' | 'html';
  body: string;
  headers: CampaignHeaderSettings;
  attachmentMeta: Array<{
    id: string;
    filename: string;
    contentType: string;
    size: number;
    isHtml: boolean;
    inline?: boolean;
    cid?: string;
    processMergeTags?: boolean;
    encryptForRecipient?: boolean;
    zipIfNotZipped?: boolean;
  }>;

  // Translation settings & dictionary
  autoTranslate: boolean;
  translations: Record<string, LanguageTranslationEntry>;
  languagesDetected: number;
  languagesTranslated: number;

  // Sending settings
  dispatchMode: DispatchMode;
  rotationStrategy: RotationStrategy;
  delayMs: number;
  dailyLimit: number;
  autoStartSend: boolean;
  relays: SafeRelayMeta[];
  hasRelayCredentialsInMemory?: boolean;

  // Counters
  totalRawLines: number;
  totalRecipients: number;
  processedLines: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  filteredSkipped: number;
  deadDomainsSkipped?: number;
  botsSkipped?: number;
  previouslySentSkipped?: number;
  customExcludedSkipped?: number;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  dailyDate: string;
  dailySentToday: number;
  cursorIndex: number;
  currentEmail?: string;
  currentLanguage?: string;

  // Progress & timing
  processPercent: number;
  sendPercent: number;
  ratePerMin: number;
  etaSeconds: number | null;
  startedAt?: string;
  sendStartedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;

  // Live feed (capped at MAX_FEED_ITEMS)
  feedSeq: number;
  liveFeed: CampaignFeedItem[];
}

interface ActiveWorkerControl {
  shouldPause: boolean;
  shouldStop: boolean;
  sleepAbort?: () => void;
}

// Runtime stores (credentials strictly kept in memory, never written to disk)
const metaCache = new Map<string, SmtpCampaignMeta>();
const recipientsCache = new Map<string, CloudRecipientRecord[]>();
const activeRelaySecrets = new Map<string, RuntimeRelay[]>();
const activeWorkers = new Map<string, ActiveWorkerControl>();
const sseSubscribers = new Map<string, Set<(payload: string) => void>>();
const lastEmitMs = new Map<string, number>();

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function yieldImmediate(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function stripHeaderCrlf(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

function asParam(val: string | string[] | undefined): string {
  return Array.isArray(val) ? String(val[0] || '') : String(val || '');
}

function normalizeCustomExcludedList(emailsInput?: unknown, textInput?: unknown): string[] {
  const out = new Set<string>();
  const MAX_CUSTOM_EXCLUSIONS = 100000;
  if (Array.isArray(emailsInput)) {
    for (const raw of emailsInput) {
      if (out.size >= MAX_CUSTOM_EXCLUSIONS) break;
      if (typeof raw !== 'string') continue;
      const cleaned = normalizeEmailToken(raw);
      const candidate = (cleaned?.email || raw).toLowerCase().trim();
      if (candidate.includes('@')) out.add(candidate);
    }
  }
  if (typeof textInput === 'string' && textInput.trim()) {
    const extracted = extractNormalizedEmailsFromText(textInput).emails;
    for (const em of extracted) {
      if (out.size >= MAX_CUSTOM_EXCLUSIONS) break;
      const lower = em.toLowerCase().trim();
      if (lower.includes('@')) out.add(lower);
    }
  }
  return Array.from(out);
}

function isDisallowedSmtpHost(host: string): boolean {
  if (process.env.ALLOW_LOCAL_SMTP === 'true') return false;
  const h = host.toLowerCase().trim().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h === '169.254.169.254' ||
    h === 'metadata.google.internal' ||
    h.endsWith('.localdomain') ||
    h.startsWith('127.') ||
    h.startsWith('169.254.') ||
    h.startsWith('::ffff:127.') ||
    h.startsWith('::ffff:169.254.') ||
    h.startsWith('fe80:')
  ) {
    return true;
  }
  return false;
}

function assertValidCampaignId(id: string): string {
  if (!id || typeof id !== 'string' || !CAMPAIGN_ID_RE.test(id)) {
    throw new Error('Invalid campaign ID');
  }
  return id;
}

function getCampaignDir(campaignId: string): string {
  const safeId = assertValidCampaignId(campaignId);
  const resolved = path.resolve(CAMPAIGNS_DIR, safeId);
  if (!resolved.startsWith(CAMPAIGNS_DIR + path.sep)) {
    throw new Error('Invalid campaign storage path');
  }
  return resolved;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf-8');
  fs.renameSync(tmp, filePath);
}

function saveMeta(meta: SmtpCampaignMeta): void {
  meta.updatedAt = new Date().toISOString();
  metaCache.set(meta.id, meta);
  const dir = getCampaignDir(meta.id);
  const diskMeta: SmtpCampaignMeta = {
    ...meta,
    hasRelayCredentialsInMemory: undefined,
    // Defense-in-depth: strictly strip any accidental password field before writing
    relays: (meta.relays || []).map((r) => ({
      id: r.id,
      name: r.name,
      host: r.host,
      port: r.port,
      secure: r.secure,
      user: r.user,
      fromEmail: r.fromEmail,
      senderName: r.senderName,
      dailyQuota: r.dailyQuota,
      sentCount: r.sentCount,
      errorCount: r.errorCount,
      status: r.status,
      lastError: r.lastError,
    })),
  };
  writeJsonAtomic(path.join(dir, 'meta.json'), diskMeta);
}

function loadMeta(campaignId: string): SmtpCampaignMeta | null {
  try {
    const safeId = assertValidCampaignId(campaignId);
    const cached = metaCache.get(safeId);
    if (cached) return cached;
    const metaPath = path.join(getCampaignDir(safeId), 'meta.json');
    if (!fs.existsSync(metaPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as SmtpCampaignMeta;
    // If the server restarted mid-run, transition stale running states cleanly to paused/ready
    if (!activeWorkers.has(safeId)) {
      if (parsed.status === 'sending') {
        parsed.status = 'paused';
        parsed.statusText = 'Paused after server restart. Click Resume to continue sending.';
        saveMeta(parsed);
      } else if (parsed.status === 'processing' || parsed.status === 'translating') {
        parsed.status = 'failed';
        parsed.statusText = 'Interrupted during cloud processing. Click Re-process to run again.';
        saveMeta(parsed);
      }
    }
    metaCache.set(safeId, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function listAllMeta(): SmtpCampaignMeta[] {
  if (!fs.existsSync(CAMPAIGNS_DIR)) return [];
  const entries = fs.readdirSync(CAMPAIGNS_DIR, { withFileTypes: true });
  const list: SmtpCampaignMeta[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || !CAMPAIGN_ID_RE.test(ent.name)) continue;
    const m = loadMeta(ent.name);
    if (m) list.push(m);
  }
  return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

function saveRecipients(campaignId: string, recipients: CloudRecipientRecord[]): void {
  recipientsCache.set(campaignId, recipients);
  const recPath = path.join(getCampaignDir(campaignId), 'recipients.json');
  writeJsonAtomic(recPath, recipients);
}

function loadRecipients(campaignId: string): CloudRecipientRecord[] {
  const safeId = assertValidCampaignId(campaignId);
  const cached = recipientsCache.get(safeId);
  if (cached) return cached;
  const recPath = path.join(getCampaignDir(safeId), 'recipients.json');
  if (!fs.existsSync(recPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(recPath, 'utf-8')) as CloudRecipientRecord[];
    // Keep cache bounded to avoid excessive memory if many huge campaigns are inspected
    if (recipientsCache.size >= 4) {
      for (const key of recipientsCache.keys()) {
        if (!activeWorkers.has(key) && key !== safeId) {
          recipientsCache.delete(key);
          break;
        }
      }
    }
    recipientsCache.set(safeId, parsed);
    return parsed;
  } catch {
    return [];
  }
}

function saveAttachments(campaignId: string, attachments: CampaignAttachment[]): void {
  const attPath = path.join(getCampaignDir(campaignId), 'attachments.json');
  writeJsonAtomic(attPath, attachments);
}

function loadAttachments(campaignId: string): CampaignAttachment[] {
  try {
    const attPath = path.join(getCampaignDir(campaignId), 'attachments.json');
    if (!fs.existsSync(attPath)) return [];
    return JSON.parse(fs.readFileSync(attPath, 'utf-8')) as CampaignAttachment[];
  } catch {
    return [];
  }
}

function sanitizePublicMeta(meta: SmtpCampaignMeta): SmtpCampaignMeta {
  const memRelays = activeRelaySecrets.get(meta.id);
  const hasCreds = Boolean(memRelays && memRelays.some((r) => r.status !== 'disabled' && r.host && r.user && r.pass));
  return {
    ...meta,
    hasRelayCredentialsInMemory: hasCreds,
    relays: (meta.relays || []).map((r) => ({
      id: r.id,
      name: r.name,
      host: r.host,
      port: r.port,
      secure: r.secure,
      user: r.user,
      fromEmail: r.fromEmail,
      senderName: r.senderName,
      dailyQuota: r.dailyQuota,
      sentCount: r.sentCount,
      errorCount: r.errorCount,
      status: r.status,
      lastError: r.lastError,
    })),
  };
}

function canAccessCampaign(req: AuthRequest, meta: SmtpCampaignMeta): boolean {
  if (req.user) {
    if (req.user.role === 'admin') return true;
    return meta.ownerId === req.user.id || meta.ownerId === 'anonymous';
  }
  return meta.ownerId === 'anonymous';
}

function pushFeed(
  meta: SmtpCampaignMeta,
  stage: CampaignFeedItem['stage'],
  message: string,
  tone: CampaignFeedItem['tone'] = 'info',
  email?: string,
  language?: string
): void {
  meta.feedSeq += 1;
  meta.liveFeed.unshift({
    seq: meta.feedSeq,
    ts: Date.now(),
    stage,
    email,
    language,
    message,
    tone,
  });
  if (meta.liveFeed.length > MAX_FEED_ITEMS) {
    meta.liveFeed.length = MAX_FEED_ITEMS;
  }
}

function emitUpdate(meta: SmtpCampaignMeta, force = false): void {
  const subs = sseSubscribers.get(meta.id);
  if (!subs || subs.size === 0) return;
  const now = Date.now();
  const prev = lastEmitMs.get(meta.id) || 0;
  if (!force && now - prev < SSE_MIN_INTERVAL_MS) return;
  lastEmitMs.set(meta.id, now);
  const payload = `data: ${JSON.stringify(sanitizePublicMeta(meta))}\n\n`;
  for (const send of subs) {
    try {
      send(payload);
    } catch {
      // Ignore closed stream
    }
  }
}

function parseRelaysPayload(rawRelays: any): RuntimeRelay[] {
  if (!Array.isArray(rawRelays)) return [];
  const out: RuntimeRelay[] = [];
  for (const r of rawRelays) {
    if (!r || typeof r !== 'object') continue;
    const host = stripHeaderCrlf(String(r.host || ''));
    const user = stripHeaderCrlf(String(r.user || ''));
    const pass = typeof r.pass === 'string' ? r.pass : '';
    const portNum = Math.max(1, Math.min(65535, parseInt(String(r.port || 587), 10) || 587));
    if (!host || !user) continue;
    if (isDisallowedSmtpHost(host)) {
      throw new Error(`SMTP host "${host}" is not permitted for security reasons.`);
    }
    const disabled = r.status === 'disabled';
    const quota = Math.max(1, Math.min(250000, parseInt(String(r.dailyQuota || 50000), 10) || 50000));
    const sent = Math.max(0, parseInt(String(r.sentCount || 0), 10) || 0);
    out.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 64) : `relay_${crypto.randomBytes(4).toString('hex')}`,
      name: typeof r.name === 'string' ? r.name.trim().slice(0, 80) : host,
      host,
      port: portNum,
      secure: r.secure === true || r.secure === 'true' || portNum === 465,
      user,
      pass,
      fromEmail: typeof r.fromEmail === 'string' ? stripHeaderCrlf(r.fromEmail) : undefined,
      senderName: typeof r.senderName === 'string' ? stripHeaderCrlf(r.senderName) : undefined,
      dailyQuota: quota,
      sentCount: sent,
      errorCount: Math.max(0, parseInt(String(r.errorCount || 0), 10) || 0),
      status: disabled ? 'disabled' : sent >= quota ? 'exhausted' : 'active',
      consecutiveErrors: 0,
    });
  }
  return out;
}

function toSafeRelays(relays: RuntimeRelay[]): SafeRelayMeta[] {
  return relays.map(({ pass: _p, consecutiveErrors: _c, cooldownUntilMs: _cd, ...safe }) => ({ ...safe }));
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function normalizeNameOrder(val: unknown): NameOrderMode {
  if (val === 'first_last' || val === 'last_first') return val;
  return 'auto';
}

function normalizeRotationStrategy(val: unknown): RotationStrategy {
  if (val === 'round_robin' || val === 'least_used') return val;
  return 'quota_fill';
}

function escapeCsvCell(val: unknown): string {
  let str = val === null || val === undefined ? '' : String(val);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function interruptibleSleep(ms: number, ctrl: ActiveWorkerControl): Promise<void> {
  if (ms <= 0 || ctrl.shouldPause || ctrl.shouldStop) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      ctrl.sleepAbort = undefined;
      resolve();
    }, ms);
    ctrl.sleepAbort = () => {
      clearTimeout(timer);
      ctrl.sleepAbort = undefined;
      resolve();
    };
  });
}

function renderTemplateText(
  template: string,
  rec: CloudRecipientRecord,
  senderName: string,
  senderFrom: string,
  senderOrg: string,
  unsub: string
): string {
  if (!template) return '';
  const atIdx = rec.email.indexOf('@');
  const user = atIdx > 0 ? rec.email.slice(0, atIdx) : rec.email;
  const domain = atIdx > 0 ? rec.email.slice(atIdx + 1) : '';
  const displayName = rec.fullName || rec.firstName;

  let out = template;
  if (out.includes('[[')) {
    out = evaluateGMergeTemplate(out, {
      recipient: {
        email: rec.email,
        name: displayName,
        firstName: rec.firstName,
        lastName: rec.lastName,
        fullName: rec.fullName,
        company: rec.company,
        domain,
        user,
        country: rec.country,
        phone: rec.phone,
        language: rec.language,
        index: rec.idx + 1,
      },
      customColumns: {
        senderName,
        sender_name: senderName,
        senderFrom,
        sender_email: senderFrom,
        senderOrganization: senderOrg,
        sender_organization: senderOrg,
        organization: senderOrg,
        unsubscribeUrl: unsub,
        unsubscribe_url: unsub,
        country: rec.country,
        phone: rec.phone,
        language: rec.language,
      },
    }).output;
  }

  if (out.includes('{{')) {
    out = substituteTemplateVariables(out, {
      email: rec.email,
      firstName: rec.firstName,
      lastName: rec.lastName,
      fullName: rec.fullName,
      name: displayName,
      company: rec.company,
      phone: rec.phone,
      country: rec.country,
      senderName,
      senderOrganization: senderOrg,
      senderFrom,
      unsubscribeUrl: unsub,
    });
  }
  return injectShareAccessTokens(out, rec.email, isEncryptedShare);
}

function deriveLeadRoleLabel(emailLower: string, rawRole?: string): string {
  const cleaned = (rawRole || '').trim();
  if (cleaned) return cleaned;
  if (isRoleBasedEmail(emailLower)) {
    const local = emailLower.split('@')[0] || '';
    const token = local.replace(/\d+$/g, '').split(/[._\-+]+/).find(Boolean);
    return token ? `Role (${token})` : 'Role inbox';
  }
  return 'Personal';
}

function formatRenderedEmailContent(
  rawSubject: string,
  rawBody: string,
  bodyMode: 'plain' | 'html',
  rec: CloudRecipientRecord,
  headers: CampaignHeaderSettings,
  relay?: SafeRelayMeta
): { subject: string; text?: string; html?: string } {
  const senderName = headers.senderName || relay?.senderName || '';
  const senderFrom = headers.fromEmail || relay?.fromEmail || relay?.user || '';
  const senderOrg = headers.organization || '';
  const unsub = headers.listUnsubscribe || (senderFrom ? `mailto:${senderFrom}?subject=Unsubscribe` : '');

  const subject = stripHeaderCrlf(
    renderTemplateText(rawSubject || '(No Subject)', rec, senderName, senderFrom, senderOrg, unsub)
  );
  const bodyRendered = renderTemplateText(rawBody || '', rec, senderName, senderFrom, senderOrg, unsub);

  if (bodyMode === 'html') {
    const plainFallback = bodyRendered
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|h[1-6]|li)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return {
      subject,
      html: bodyRendered,
      text: plainFallback || undefined,
    };
  }

  return {
    subject,
    text: bodyRendered,
  };
}

function buildPersonalizedEmail(
  meta: SmtpCampaignMeta,
  rec: CloudRecipientRecord,
  relay?: SafeRelayMeta
): { subject: string; text?: string; html?: string; assignedLanguage: string; translated: boolean } {
  const transEntry = meta.autoTranslate ? meta.translations[rec.language] : undefined;
  const useTranslated = Boolean(
    transEntry &&
    (transEntry.status === 'translated' || transEntry.status === 'edited') &&
    rec.language !== 'English'
  );
  const rawSubject = useTranslated && transEntry ? transEntry.subject : meta.subject;
  const rawBody = useTranslated && transEntry ? transEntry.body : meta.body;

  const formatted = formatRenderedEmailContent(rawSubject, rawBody, meta.bodyMode, rec, meta.headers, relay);
  return {
    ...formatted,
    assignedLanguage: rec.language,
    translated: useTranslated,
  };
}

function buildOriginalPreviewEmail(
  meta: SmtpCampaignMeta,
  rec: CloudRecipientRecord,
  relay?: SafeRelayMeta
): { subject: string; text?: string; html?: string; assignedLanguage: string } {
  const formatted = formatRenderedEmailContent(meta.subject, meta.body, meta.bodyMode, rec, meta.headers, relay);
  return {
    ...formatted,
    assignedLanguage: 'English',
  };
}

function sanitizeAttachmentFilename(raw: string): string {
  const base = path.basename(String(raw || '').replace(/[\r\n\0/\\:]+/g, '_')).trim();
  return base.slice(0, 160) || 'attachment';
}

function isTextMergeableAttachment(att: CampaignAttachment): boolean {
  if (att.encoding === 'base64') return false;
  if (att.isHtml) return true;
  if (att.contentType?.startsWith('text/') || att.contentType?.includes('svg')) return true;
  return /\.(html?|htm|txt|csv|tsv|md|svg|xml|json)$/i.test(att.filename || '');
}

export function extractInlineDataUriImagesFromHtml(html: string): {
  html: string;
  inlineAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid: string;
    contentDisposition: 'inline';
  }>;
} {
  if (!html || !html.includes('data:image/')) {
    return { html, inlineAttachments: [] };
  }
  const cidByDataUri = new Map<string, string>();
  const inlineAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid: string;
    contentDisposition: 'inline';
  }> = [];

  const replacedHtml = html.replace(
    /src=(["'])(data:image\/(png|jpeg|jpg|gif|webp);base64,([A-Za-z0-9+/=\s]+))\1/gi,
    (_full, quote: string, fullUri: string, rawExt: string, b64Data: string) => {
      const existingCid = cidByDataUri.get(fullUri);
      if (existingCid) {
        return `src=${quote}cid:${existingCid}${quote}`;
      }
      const extLower = rawExt.toLowerCase();
      const mime = `image/${extLower === 'jpg' ? 'jpeg' : extLower}`;
      const cleanB64 = b64Data.replace(/\s+/g, '');
      const hash = crypto.createHash('md5').update(cleanB64).digest('hex').slice(0, 10);
      const cid = `embedded_${hash}@smile`;
      cidByDataUri.set(fullUri, cid);
      inlineAttachments.push({
        filename: `image_${hash}.${extLower === 'jpeg' ? 'jpg' : extLower}`,
        content: Buffer.from(cleanB64, 'base64'),
        contentType: mime,
        cid,
        contentDisposition: 'inline',
      });
      return `src=${quote}cid:${cid}${quote}`;
    }
  );

  return { html: replacedHtml, inlineAttachments };
}

async function prepareRecipientMailPayload(
  htmlInput: string | undefined,
  attachments: CampaignAttachment[],
  rec: CloudRecipientRecord,
  fromName: string,
  fromEmail: string,
  organization: string,
  unsubVal: string
): Promise<{
  html?: string;
  attachments?: Array<{
    filename: string;
    content: string | Buffer;
    contentType: string;
    cid?: string;
    contentDisposition?: 'inline' | 'attachment';
  }>;
}> {
  let finalHtml = htmlInput;
  const autoInlineAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
    cid: string;
    contentDisposition: 'inline';
  }> = [];

  if (finalHtml && finalHtml.includes('data:image/')) {
    const extracted = extractInlineDataUriImagesFromHtml(finalHtml);
    finalHtml = extracted.html;
    autoInlineAttachments.push(...extracted.inlineAttachments);
  }

  const outAttachments: Array<{
    filename: string;
    content: string | Buffer;
    contentType: string;
    cid?: string;
    contentDisposition?: 'inline' | 'attachment';
  }> = [];

  for (const a of attachments) {
    const renderedFilenameRaw =
      a.filename.includes('[[') || a.filename.includes('{{')
        ? renderTemplateText(a.filename, rec, fromName, fromEmail, organization, unsubVal)
        : a.filename;
    const safeFilename = sanitizeAttachmentFilename(renderedFilenameRaw);

    let finalContent: string | Buffer;
    if (isTextMergeableAttachment(a) && a.processMergeTags !== false) {
      finalContent = renderTemplateText(a.content, rec, fromName, fromEmail, organization, unsubVal);
    } else if (a.encoding === 'base64') {
      finalContent = Buffer.from(a.content, 'base64');
    } else {
      finalContent = a.content;
    }

    let outFilename = safeFilename;
    let outContentType = a.contentType || (a.isHtml ? 'text/html' : 'application/octet-stream');

    if (!a.inline && a.encryptForRecipient) {
      const rawBuf = Buffer.isBuffer(finalContent)
        ? finalContent
        : Buffer.from(String(finalContent || ''), 'utf8');
      const sealed = sealAttachmentForRecipient({
        filename: outFilename,
        contentType: outContentType,
        contentBuffer: rawBuf,
        recipientEmail: rec.email,
      });
      outFilename = sealed.filename;
      finalContent = sealed.content;
      outContentType = sealed.contentType;
    }

    if (!a.inline && a.zipIfNotZipped && !isZipFilenameOrMime(outFilename, outContentType)) {
      const zipped = await packageSingleFileAsZip(outFilename, finalContent, outContentType);
      outFilename = zipped.filename;
      finalContent = zipped.content;
      outContentType = zipped.contentType;
    }

    const attObj: {
      filename: string;
      content: string | Buffer;
      contentType: string;
      cid?: string;
      contentDisposition?: 'inline' | 'attachment';
    } = {
      filename: outFilename,
      content: finalContent,
      contentType: outContentType,
    };

    if (a.inline && a.cid) {
      attObj.cid = a.cid;
      attObj.contentDisposition = 'inline';
    }

    outAttachments.push(attObj);
  }

  for (const autoInline of autoInlineAttachments) {
    outAttachments.push(autoInline);
  }

  return {
    html: finalHtml,
    attachments: outAttachments.length > 0 ? outAttachments : undefined,
  };
}

/**
 * PHASE 1 + PHASE 2: Stream uploaded cloud file -> clean & deduplicate -> detect country & language
 * -> translate each unique language once (keyless, zero AI API) -> assign to every email -> optionally start 1-by-1 sending.
 */
async function runCampaignProcessing(campaignId: string): Promise<void> {
  if (activeWorkers.has(campaignId)) return;
  const meta = loadMeta(campaignId);
  if (!meta) return;

  const ctrl: ActiveWorkerControl = { shouldPause: false, shouldStop: false };
  activeWorkers.set(campaignId, ctrl);

  let shouldAutoLaunchSend = false;

  try {
    const resolved = dbCloudFiles.getResolvedPath(meta.cloudFileId);
    if (!resolved || !fs.existsSync(resolved.filePath)) {
      throw new Error('Cloud file not found on server. Please re-upload your email list.');
    }

    meta.status = 'processing';
    meta.error = undefined;
    meta.startedAt = new Date().toISOString();
    meta.totalRawLines = resolved.totalLines || 0;
    meta.processedLines = 0;
    meta.totalRecipients = 0;
    meta.duplicatesSkipped = 0;
    meta.invalidSkipped = 0;
    meta.filteredSkipped = 0;
    meta.deadDomainsSkipped = 0;
    meta.botsSkipped = 0;
    meta.previouslySentSkipped = 0;
    meta.customExcludedSkipped = 0;
    meta.sentCount = 0;
    meta.failedCount = 0;
    meta.pendingCount = 0;
    meta.cursorIndex = 0;
    meta.processPercent = 2;
    meta.sendPercent = 0;
    meta.languagesDetected = 0;
    meta.languagesTranslated = 0;
    meta.statusText = `Reading cloud file "${resolved.originalName}"...`;
    pushFeed(meta, 'process', `Started cloud processing for "${resolved.originalName}"`, 'info');
    saveMeta(meta);
    emitUpdate(meta, true);

    const excludedSentSet = meta.excludePreviouslySent === true ? getExcludedEmailsSet() : null;
    const customExcludedSet =
      meta.excludeCustomList === true && Array.isArray(meta.customExcludedEmails) && meta.customExcludedEmails.length > 0
        ? new Set(meta.customExcludedEmails.map((e) => e.toLowerCase().trim()).filter(Boolean))
        : null;
    const seen = new Set<string>();
    const explicitCompanyEmails = new Set<string>();
    const recipients: CloudRecipientRecord[] = [];
    const languageCounts = new Map<string, number>();

    let headerChecked = false;
    let delimiter = ',';
    let colEmail = -1;
    let colRole = -1;
    let colName = -1;
    let colFirst = -1;
    let colLast = -1;
    let colCompany = -1;
    let colCountry = -1;
    let colPhone = -1;

    const stream = fs.createReadStream(resolved.filePath, { encoding: 'utf8', highWaterMark: 256 * 1024 });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

    let lineNum = 0;
    for await (const rawLine of rl) {
      if (ctrl.shouldStop) {
        rl.close();
        stream.destroy();
        break;
      }
      const line = rawLine.trim();
      if (!line) continue;
      lineNum++;
      meta.processedLines = lineNum;

      // Detect CSV/TSV header row on the first non-empty line
      if (!headerChecked) {
        headerChecked = true;
        const tabCount = (line.match(/\t/g) || []).length;
        const semiCount = (line.match(/;/g) || []).length;
        const commaCount = (line.match(/,/g) || []).length;
        if (tabCount >= commaCount && tabCount >= semiCount && tabCount > 0) delimiter = '\t';
        else if (semiCount > commaCount && semiCount > 0) delimiter = ';';
        else delimiter = ',';

        const cols = splitCsvLine(line, delimiter).map((c) => c.toLowerCase().replace(/[^a-z0-9_]/g, ''));
        const looksLikeHeader = !line.includes('@') && cols.some((c) =>
          c === 'email' || c === 'emails' || c === 'emailaddress' || c === 'mail' || c === 'country' || c === 'company' || c === 'role' || c === 'title'
        );
        if (looksLikeHeader) {
          cols.forEach((c, idx) => {
            if (colEmail === -1 && (c === 'email' || c === 'emails' || c === 'emailaddress' || c === 'mail' || c === 'e_mail')) colEmail = idx;
            else if (colRole === -1 && (c === 'role' || c === 'jobtitle' || c === 'job_title' || c === 'title' || c === 'position' || c === 'department' || c === 'dept')) colRole = idx;
            else if (colFirst === -1 && (c === 'firstname' || c === 'first_name' || c === 'fname')) colFirst = idx;
            else if (colLast === -1 && (c === 'lastname' || c === 'last_name' || c === 'lname')) colLast = idx;
            else if (colName === -1 && (c === 'name' || c === 'fullname' || c === 'full_name' || c === 'contact' || c === 'contactperson')) colName = idx;
            else if (colCompany === -1 && (c === 'company' || c === 'companyname' || c === 'company_name' || c === 'organization' || c === 'org')) colCompany = idx;
            else if (colCountry === -1 && (c === 'country' || c === 'nation' || c === 'location' || c === 'region')) colCountry = idx;
            else if (colPhone === -1 && (c === 'phone' || c === 'tel' || c === 'telephone' || c === 'mobile')) colPhone = idx;
          });
          continue;
        }
      }

      let foundEmails: string[] = [];
      let rawRole = '';
      let rawName = '';
      let rawFirst = '';
      let rawLast = '';
      let rawCompany = '';
      let rawCountry = '';
      let rawPhone = '';

      if (colEmail >= 0) {
        const cols = splitCsvLine(line, delimiter);
        const cell = cols[colEmail] || '';
        const cleaned = normalizeEmailToken(cell);
        if (cleaned?.email && cleaned.email.includes('@')) foundEmails = [cleaned.email];
        else foundEmails = extractNormalizedEmailsFromText(line).emails;
        if (colRole >= 0) rawRole = (cols[colRole] || '').trim();
        if (colFirst >= 0) rawFirst = (cols[colFirst] || '').trim();
        if (colLast >= 0) rawLast = (cols[colLast] || '').trim();
        if (colName >= 0) rawName = (cols[colName] || '').trim();
        if (colCompany >= 0) rawCompany = (cols[colCompany] || '').trim();
        if (colCountry >= 0) rawCountry = (cols[colCountry] || '').trim();
        if (colPhone >= 0) rawPhone = (cols[colPhone] || '').trim();
      } else {
        // Flexible line parsing: extract normalized emails (handles U003, <>, CSV without header, etc.)
        foundEmails = extractNormalizedEmailsFromText(line).emails;
        if (foundEmails.length === 1 && (line.includes(',') || line.includes('\t') || line.includes(';'))) {
          const cols = splitCsvLine(line, delimiter);
          if (cols.length >= 2) {
            const nonEmailCols = cols.filter((c) => !c.includes('@') && c.length > 0 && c.length < 80);
            if (nonEmailCols[0] && !/^\+?\d[\d\s\-()]{5,}$/.test(nonEmailCols[0])) rawName = nonEmailCols[0];
            if (nonEmailCols[1]) rawCompany = nonEmailCols[1];
            if (nonEmailCols[2]) rawCountry = nonEmailCols[2];
          }
        }
      }

      if (foundEmails.length === 0) {
        meta.invalidSkipped++;
        continue;
      }

      for (const em of foundEmails) {
        const emailLower = em.toLowerCase().trim();
        const validation = validateEmailForOutreach(emailLower);
        if (!validation.valid) {
          if (validation.reasonCategory === 'bot') {
            meta.botsSkipped = (meta.botsSkipped || 0) + 1;
            meta.filteredSkipped++;
          } else {
            meta.invalidSkipped++;
          }
          continue;
        }
        if (seen.has(emailLower)) {
          meta.duplicatesSkipped++;
          continue;
        }
        seen.add(emailLower);

        if (excludedSentSet && excludedSentSet.has(emailLower)) {
          meta.previouslySentSkipped = (meta.previouslySentSkipped || 0) + 1;
          meta.filteredSkipped++;
          continue;
        }
        if (customExcludedSet && customExcludedSet.has(emailLower)) {
          meta.customExcludedSkipped = (meta.customExcludedSkipped || 0) + 1;
          meta.filteredSkipped++;
          continue;
        }

        const domain = emailLower.split('@')[1] || '';
        if (meta.skipRoleBased && isRoleBasedEmail(emailLower)) {
          meta.filteredSkipped++;
          continue;
        }
        if (meta.skipFreeProviders && FREE_WEBMAIL_DOMAINS_SET.has(domain)) {
          meta.filteredSkipped++;
          continue;
        }

        // Arrange personal name (handles firstname.lastname@, lastname.firstname@, initial.lastname@, "Last, First")
        const explicitFull = rawName || [rawFirst, rawLast].filter(Boolean).join(' ');
        const parsedName = parseNameFromEmail(emailLower, explicitFull || undefined, meta.nameOrder || 'auto');
        const firstName = rawFirst || parsedName.firstName || '';
        const lastName = rawLast || parsedName.lastName || '';
        const fullName = rawFirst && rawLast
          ? `${rawFirst} ${rawLast}`
          : parsedName.fullName || explicitFull || '';
        if (rawCompany && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawCompany.trim())) {
          explicitCompanyEmails.add(emailLower);
        }
        const domPart = emailLower.split('@')[1] || '';
        const cachedFullCompany = !rawCompany && domPart && !FREE_WEBMAIL_DOMAINS_SET.has(domPart)
          ? getCachedEnrichedCompanyName(domPart)
          : null;
        const company = rawCompany || cachedFullCompany || generateCompanyFromDomain(emailLower);
        const role = deriveLeadRoleLabel(emailLower, rawRole);

        // Detect country & language (explicit country -> phone dialing code -> ccTLD/corporate/keyword -> live cache)
        const { country: assignedCountry, language: assignedLang } = resolveLeadCountryLanguageOffline(
          emailLower,
          rawCountry || undefined,
          rawPhone || undefined
        );

        recipients.push({
          idx: recipients.length,
          email: emailLower,
          role,
          firstName,
          lastName,
          fullName,
          company,
          phone: rawPhone,
          country: assignedCountry,
          language: assignedLang,
          status: 'pending',
        });

        languageCounts.set(assignedLang, (languageCounts.get(assignedLang) || 0) + 1);
      }

      if (lineNum % 500 === 0) {
        const estTotal = Math.max(meta.totalRawLines, lineNum);
        const pct = Math.min(meta.autoTranslate ? 55 : 95, Math.max(5, Math.round((lineNum / estTotal) * (meta.autoTranslate ? 55 : 95))));
        meta.processPercent = pct;
        meta.totalRecipients = recipients.length;
        meta.pendingCount = recipients.length;
        meta.languagesDetected = languageCounts.size;
        meta.statusText = `Processed ${lineNum.toLocaleString()} lines · ${recipients.length.toLocaleString()} clean emails · ${languageCounts.size} language(s)`;
        emitUpdate(meta);
        await yieldImmediate();
      }
    }

    if (ctrl.shouldStop) {
      meta.status = 'stopped';
      meta.statusText = 'Cloud processing stopped by user.';
      pushFeed(meta, 'system', 'Cloud processing stopped by user.', 'warn');
      saveMeta(meta);
      emitUpdate(meta, true);
      return;
    }

    if ((meta.customExcludedSkipped || 0) > 0) {
      pushFeed(
        meta,
        'process',
        `Excluded ${(meta.customExcludedSkipped || 0).toLocaleString()} lead(s) matching pasted exclusion list.`,
        'info'
      );
    }

    if (recipients.length === 0) {
      meta.status = 'failed';
      meta.error = 'No valid email addresses found after cleaning and filtering.';
      meta.statusText = meta.error;
      pushFeed(meta, 'process', meta.error, 'bad');
      saveMeta(meta);
      emitUpdate(meta, true);
      return;
    }

    // Phase 1.25: Live DNS MX verification to drop dead domains before web scraping & translation
    if (meta.skipDeadDomains !== false && recipients.length > 0 && !ctrl.shouldStop) {
      const uniqueVerifyDomains = Array.from(
        new Set(
          recipients
            .map((r) => (r.email.split('@')[1] || '').toLowerCase())
            .filter((d) => d && !FREE_WEBMAIL_DOMAINS_SET.has(d))
        )
      ).slice(0, 1500);

      if (uniqueVerifyDomains.length > 0) {
        meta.statusText = `Verifying DNS MX records for ${uniqueVerifyDomains.length.toLocaleString()} domain(s)...`;
        emitUpdate(meta);

        const deadDomains = new Set<string>();
        const verifyDeadline = Date.now() + 20000;

        await runWithConcurrency(uniqueVerifyDomains, 50, async (dom) => {
          if (ctrl.shouldStop || Date.now() > verifyDeadline) return;
          try {
            const mxRes = await resolveMxCached(dom, true);
            const errLower = String(mxRes.error || '').toLowerCase();
            if (!mxRes.hasMx && !errLower.includes('timeout')) {
              deadDomains.add(dom);
            }
          } catch {
            // Keep domain on transient lookup exception
          }
        });

        if (deadDomains.size > 0) {
          let writeIdx = 0;
          let droppedCount = 0;
          languageCounts.clear();
          for (let i = 0; i < recipients.length; i++) {
            const rec = recipients[i];
            const dom = (rec.email.split('@')[1] || '').toLowerCase();
            if (deadDomains.has(dom)) {
              droppedCount++;
              continue;
            }
            rec.idx = writeIdx;
            recipients[writeIdx++] = rec;
            languageCounts.set(rec.language, (languageCounts.get(rec.language) || 0) + 1);
          }
          recipients.length = writeIdx;

          if (droppedCount > 0) {
            meta.deadDomainsSkipped = (meta.deadDomainsSkipped || 0) + droppedCount;
            meta.invalidSkipped += droppedCount;
            pushFeed(
              meta,
              'process',
              `Removed ${droppedCount.toLocaleString()} lead(s) across ${deadDomains.size.toLocaleString()} dead/no-MX domain(s).`,
              'warn'
            );
          }
        }
      }

      if (recipients.length === 0) {
        meta.status = 'failed';
        meta.error = 'No valid live email addresses found after verifying domain DNS/MX records.';
        meta.statusText = meta.error;
        pushFeed(meta, 'process', meta.error, 'bad');
        saveMeta(meta);
        emitUpdate(meta, true);
        return;
      }
    }

    // Phase 1.5: Live Deep Web & Meta Intelligence for full company names & generic (.com/.org) countries
    const unresolvedGenericDomains: string[] = [];
    const seenGenericDomain = new Set<string>();
    const companyDomainsToEnrich: string[] = [];
    const seenCompanyDomain = new Set<string>();
    for (const r of recipients) {
      const dom = (r.email.split('@')[1] || '').toLowerCase();
      if (!dom || FREE_WEBMAIL_DOMAINS_SET.has(dom)) continue;
      if (r.country === 'International' && !seenGenericDomain.has(dom)) {
        seenGenericDomain.add(dom);
        unresolvedGenericDomains.push(dom);
      }
      if (!explicitCompanyEmails.has(r.email) && !seenCompanyDomain.has(dom)) {
        seenCompanyDomain.add(dom);
        companyDomainsToEnrich.push(dom);
      }
    }

    if ((unresolvedGenericDomains.length > 0 || companyDomainsToEnrich.length > 0) && !ctrl.shouldStop) {
      const domainsToResolve = unresolvedGenericDomains.slice(0, 120);
      const companyBatch = companyDomainsToEnrich.slice(0, 120);
      const resolvedDomainMap = new Map<string, DomainCountryResolution>();
      const batchStartMs = Date.now();
      const BATCH_DEADLINE_MS = 15000;
      let domainIdx = 0;
      let resolvedCount = 0;

      meta.statusText = `Resolving full company names & locations for ${Math.max(domainsToResolve.length, companyBatch.length)} corporate domain(s) via Deep Web & Meta Intelligence...`;
      emitUpdate(meta);

      const countryTask = async () => {
        if (domainsToResolve.length === 0) return;
        const workerCount = Math.min(12, domainsToResolve.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (!ctrl.shouldStop && Date.now() - batchStartMs < BATCH_DEADLINE_MS) {
              const cur = domainIdx++;
              if (cur >= domainsToResolve.length) break;
              const dom = domainsToResolve[cur];
              try {
                const res = await Promise.race([
                  resolveDomainDeeply(dom),
                  new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
                ]);
                if (res && ((res.country && res.country !== 'Unknown') || res.detectedLanguage)) {
                  resolvedDomainMap.set(dom, res);
                  resolvedCount++;
                }
              } catch {
                // Ignore domain probe failure
              }
            }
          })
        );
      };

      const companyTask = async () => {
        if (companyBatch.length === 0) return new Map<string, string>();
        return resolveFullCompanyNamesBatch(companyBatch, BATCH_DEADLINE_MS);
      };

      const [, resolvedCompanyMap] = await Promise.all([countryTask(), companyTask()]);

      let companyUpdatedCount = 0;
      if (resolvedDomainMap.size > 0 || resolvedCompanyMap.size > 0) {
        languageCounts.clear();
        for (const r of recipients) {
          const dom = (r.email.split('@')[1] || '').toLowerCase();
          if (r.country === 'International' && resolvedDomainMap.has(dom)) {
            const deepRes = resolvedDomainMap.get(dom);
            const mapped = applyResolvedDomainResult(r.email, deepRes || null);
            if (mapped) {
              r.country = mapped.country;
              r.language = mapped.language;
            }
          }
          if (!explicitCompanyEmails.has(r.email) && resolvedCompanyMap.has(dom)) {
            const fullComp = resolvedCompanyMap.get(dom);
            if (fullComp) {
              r.company = fullComp;
              companyUpdatedCount++;
            }
          }
          languageCounts.set(r.language, (languageCounts.get(r.language) || 0) + 1);
        }
        if (resolvedCount > 0) {
          pushFeed(
            meta,
            'process',
            `Resolved ${resolvedCount.toLocaleString()} generic corporate domain(s) (.com/.org/.net) via live website, phone code & DNS MX lookup.`,
            'info'
          );
        }
        if (companyUpdatedCount > 0) {
          pushFeed(
            meta,
            'process',
            `Enriched ${companyUpdatedCount.toLocaleString()} lead(s) with full company names via Deep Web & Meta Intelligence (website meta tags, JSON-LD & search index).`,
            'info'
          );
        }
      }
    }

    meta.totalRecipients = recipients.length;
    meta.pendingCount = recipients.length;
    meta.languagesDetected = languageCounts.size;

    // Sort languages by recipient count descending
    const sortedLangs = Array.from(languageCounts.entries()).sort((a, b) => b[1] - a[1]);

    // Preserve any user-edited translations if re-processing the same campaign
    const prevTranslations = meta.translations || {};
    const nextTranslations: Record<string, LanguageTranslationEntry> = {};
    for (const [lang, count] of sortedLangs) {
      const existing = prevTranslations[lang];
      if (existing && existing.status === 'edited') {
        nextTranslations[lang] = { ...existing, recipientCount: count };
      } else if (lang.toLowerCase() === 'english' || !meta.autoTranslate) {
        nextTranslations[lang] = {
          language: lang,
          recipientCount: count,
          subject: meta.subject,
          body: meta.body,
          status: 'original',
          note: lang.toLowerCase() === 'english' ? 'Uses original English message.' : 'Auto-translate disabled.',
          updatedAt: new Date().toISOString(),
        };
      } else {
        nextTranslations[lang] = {
          language: lang,
          recipientCount: count,
          subject: meta.subject,
          body: meta.body,
          status: 'pending',
        };
      }
    }
    meta.translations = nextTranslations;

    pushFeed(
      meta,
      'process',
      `Prepared ${recipients.length.toLocaleString()} recipients (${meta.duplicatesSkipped.toLocaleString()} duplicates removed${
        (meta.previouslySentSkipped || 0) > 0
          ? `, ${meta.previouslySentSkipped!.toLocaleString()} previously sent excluded`
          : ''
      }) across ${sortedLangs.length} language(s).`,
      'good'
    );

    // Save recipients to cloud disk right after cleaning
    saveRecipients(meta.id, recipients);

    // PHASE 2: Translate each unique non-English language once (keyless cascade, zero AI API)
    if (meta.autoTranslate) {
      const toTranslate = sortedLangs.filter(([lang]) => nextTranslations[lang]?.status === 'pending');
      meta.status = 'translating';
      meta.languagesTranslated = sortedLangs.length - toTranslate.length;

      if (toTranslate.length > 0) {
        meta.statusText = `Translating message into ${toTranslate.length} unique language(s) and assigning to recipients...`;
        saveMeta(meta);
        emitUpdate(meta, true);

        for (let i = 0; i < toTranslate.length; i++) {
          if (ctrl.shouldStop) {
            meta.status = 'stopped';
            meta.statusText = 'Stopped during language translation.';
            pushFeed(meta, 'system', 'Stopped during language translation.', 'warn');
            saveMeta(meta);
            emitUpdate(meta, true);
            return;
          }

          const [lang, count] = toTranslate[i];
          meta.translations[lang].status = 'translating';
          meta.currentLanguage = lang;
          meta.statusText = `Translating ${lang} (${i + 1}/${toTranslate.length}) for ${count.toLocaleString()} recipient(s)...`;
          emitUpdate(meta, true);

          try {
            const res = await translateEmailContent({
              subject: meta.subject,
              body: meta.body,
              targetLanguage: lang,
            });
            meta.translations[lang] = {
              language: lang,
              recipientCount: count,
              subject: res.translatedSubject || meta.subject,
              body: res.translatedBody || meta.body,
              status: 'translated',
              note: res.note || `Translated to ${lang}.`,
              updatedAt: new Date().toISOString(),
            };
            pushFeed(
              meta,
              'translate',
              `Assigned ${lang} translation to ${count.toLocaleString()} email(s).`,
              'good',
              undefined,
              lang
            );
          } catch (err: any) {
            meta.translations[lang] = {
              language: lang,
              recipientCount: count,
              subject: meta.subject,
              body: meta.body,
              status: 'failed',
              note: `Fallback to original copy (${err?.message || 'translation error'}).`,
              updatedAt: new Date().toISOString(),
            };
            pushFeed(
              meta,
              'translate',
              `${lang}: kept original text (${err?.message || 'fallback'}).`,
              'warn',
              undefined,
              lang
            );
          }

          meta.languagesTranslated = sortedLangs.length - (toTranslate.length - (i + 1));
          meta.processPercent = Math.min(99, 55 + Math.round(((i + 1) / toTranslate.length) * 44));
          saveMeta(meta);
          emitUpdate(meta, true);
          await yieldImmediate();
        }
      } else {
        meta.languagesTranslated = sortedLangs.length;
      }
    } else {
      meta.languagesTranslated = sortedLangs.length;
    }

    meta.currentLanguage = undefined;
    meta.processPercent = 100;

    const memRelays = activeRelaySecrets.get(meta.id) || [];
    const hasRunnableRelay = meta.dispatchMode === 'logger' || memRelays.some((r) => r.status !== 'disabled' && r.host && r.user && r.pass);

    if (meta.autoStartSend && hasRunnableRelay) {
      meta.status = 'ready';
      meta.statusText = `Cloud preparation complete (${recipients.length.toLocaleString()} emails). Starting 1-by-1 sending...`;
      pushFeed(meta, 'system', 'All languages assigned. Auto-starting one-by-one dispatch.', 'good');
      saveMeta(meta);
      emitUpdate(meta, true);
      shouldAutoLaunchSend = true;
    } else {
      meta.status = 'ready';
      meta.statusText = meta.autoStartSend && !hasRunnableRelay
        ? `Prepared ${recipients.length.toLocaleString()} emails across ${sortedLangs.length} language(s). Add your SMTP credentials to start sending.`
        : `Ready to send ${recipients.length.toLocaleString()} emails across ${sortedLangs.length} language(s).`;
      pushFeed(meta, 'system', meta.statusText, 'info');
      saveMeta(meta);
      emitUpdate(meta, true);
    }
  } catch (err: any) {
    meta.status = 'failed';
    meta.error = err?.message || 'Cloud processing failed.';
    meta.statusText = meta.error;
    pushFeed(meta, 'system', meta.error, 'bad');
    saveMeta(meta);
    emitUpdate(meta, true);
  } finally {
    activeWorkers.delete(campaignId);
  }

  if (shouldAutoLaunchSend) {
    setImmediate(() => {
      void runCampaignSending(campaignId);
    });
  }
}

/**
 * PHASE 3: Sequential ONE-BY-ONE server-side sender with pooled SMTP connection reuse,
 * 50k/day quota tracking, round-robin failover, and zero browser lag.
 */
async function runCampaignSending(campaignId: string): Promise<void> {
  if (activeWorkers.has(campaignId)) return;
  const meta = loadMeta(campaignId);
  if (!meta) return;

  const recipients = loadRecipients(campaignId);
  if (recipients.length === 0) {
    meta.status = 'failed';
    meta.error = 'No prepared recipients found in cloud storage. Please process the list first.';
    meta.statusText = meta.error;
    saveMeta(meta);
    emitUpdate(meta, true);
    return;
  }

  const relays = activeRelaySecrets.get(campaignId) || [];
  if (meta.dispatchMode === 'smtp') {
    const usable = relays.filter((r) => r.status !== 'disabled' && r.host && r.user && r.pass);
    if (usable.length === 0) {
      meta.status = 'paused';
      meta.statusText = 'SMTP credentials are required in memory to start sending. Enter or confirm your SMTP server and click Start.';
      saveMeta(meta);
      emitUpdate(meta, true);
      return;
    }
  }

  const ctrl: ActiveWorkerControl = { shouldPause: false, shouldStop: false };
  activeWorkers.set(campaignId, ctrl);

  const attachments = loadAttachments(campaignId);
  const transportPool = new Map<string, Transporter>();

  const getTransporter = (relay: RuntimeRelay): Transporter => {
    const existing = transportPool.get(relay.id);
    if (existing) return existing;
    const tp = nodemailer.createTransport({
      host: relay.host,
      port: relay.port,
      secure: relay.secure,
      pool: true,
      maxConnections: 1, // Strictly 1-by-1 per relay to prevent overwhelming SMTP or stalling
      maxMessages: 250,
      auth: {
        user: relay.user,
        pass: relay.pass,
      },
      family: 4,
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 25000,
      tls: {
        rejectUnauthorized: false,
      },
    } as any);
    transportPool.set(relay.id, tp);
    return tp;
  };

  let relayRoundRobinIdx = 0;
  let lastPickedRelayId: string | null = null;
  const strategy: RotationStrategy = normalizeRotationStrategy(meta.rotationStrategy);

  const isRelayEligible = (r: RuntimeRelay, now: number): boolean => {
    if (r.status === 'disabled' || !r.host || !r.user || !r.pass) return false;
    if (r.cooldownUntilMs && now < r.cooldownUntilMs) return false;
    if (r.cooldownUntilMs && now >= r.cooldownUntilMs) {
      r.cooldownUntilMs = undefined;
      r.consecutiveErrors = 0;
      r.status = r.dailyQuota > 0 && r.sentCount >= r.dailyQuota ? 'exhausted' : 'active';
    }
    if (r.dailyQuota > 0 && r.sentCount >= r.dailyQuota) {
      if (r.status !== 'exhausted') r.status = 'exhausted';
      return false;
    }
    return true;
  };

  const pickNextRelay = (): RuntimeRelay | null => {
    if (relays.length === 0) return null;
    const now = Date.now();

    if (strategy === 'quota_fill') {
      for (let i = 0; i < relays.length; i++) {
        const r = relays[i];
        if (isRelayEligible(r, now)) {
          return r;
        }
      }
      return null;
    }

    if (strategy === 'least_used') {
      let best: RuntimeRelay | null = null;
      for (let i = 0; i < relays.length; i++) {
        const r = relays[i];
        if (!isRelayEligible(r, now)) continue;
        if (!best || r.sentCount < best.sentCount) {
          best = r;
        }
      }
      return best;
    }

    // Default: round_robin
    for (let attempt = 0; attempt < relays.length; attempt++) {
      const idx = (relayRoundRobinIdx + attempt) % relays.length;
      const r = relays[idx];
      if (!isRelayEligible(r, now)) continue;
      relayRoundRobinIdx = (idx + 1) % relays.length;
      return r;
    }
    return null;
  };

  const closeAllTransports = () => {
    for (const tp of transportPool.values()) {
      try {
        tp.close();
      } catch {
        // Ignore close error
      }
    }
    transportPool.clear();
  };

  try {
    // Reset daily counter if UTC date rolled over
    const today = getUtcDateKey();
    if (meta.dailyDate !== today) {
      meta.dailyDate = today;
      meta.dailySentToday = 0;
      for (const r of relays) {
        r.sentCount = 0;
        if (r.status === 'cooling_down' || r.status === 'exhausted') r.status = 'active';
      }
    }

    meta.status = 'sending';
    meta.error = undefined;
    if (!meta.sendStartedAt) meta.sendStartedAt = new Date().toISOString();
    const strategyLabel =
      strategy === 'quota_fill'
        ? 'fill each to limit'
        : strategy === 'least_used'
        ? 'least used first'
        : 'round-robin';
    meta.statusText = meta.dispatchMode === 'logger'
      ? 'Dry-run mode: logging personalized emails one by one...'
      : `Sending personalized emails one by one via SMTP (${strategyLabel})...`;
    pushFeed(
      meta,
      'system',
      meta.dispatchMode === 'logger'
        ? 'Started one-by-one dry-run dispatch.'
        : `Started one-by-one SMTP dispatch (${relays.filter((r) => r.status !== 'disabled').length} server(s) · ${strategyLabel}).`,
      'info'
    );
    saveMeta(meta);
    emitUpdate(meta, true);

    const customExcludedSet =
      meta.excludeCustomList === true && Array.isArray(meta.customExcludedEmails) && meta.customExcludedEmails.length > 0
        ? new Set(meta.customExcludedEmails.map((e) => e.toLowerCase().trim()).filter(Boolean))
        : null;

    const sessionStartMs = Date.now();
    let sessionProcessed = 0;
    let sinceLastCheckpoint = 0;

    for (let i = 0; i < recipients.length; i++) {
      if (ctrl.shouldPause || ctrl.shouldStop) break;
      const rec = recipients[i];
      if (rec.status === 'sent' || rec.status === 'failed') continue;

      if (customExcludedSet && customExcludedSet.has(rec.email.toLowerCase().trim())) {
        rec.status = 'failed';
        rec.error = 'Blocked by pasted exclusion list';
        meta.failedCount += 1;
        meta.customExcludedSkipped = (meta.customExcludedSkipped || 0) + 1;
        meta.pendingCount = Math.max(0, meta.totalRecipients - meta.sentCount - meta.failedCount);
        pushFeed(meta, 'send', 'Skipped — address is in pasted exclusion list', 'warn', rec.email, rec.language);
        emitUpdate(meta);
        continue;
      }

      // Check daily quota roll-over & cap
      const curDay = getUtcDateKey();
      if (meta.dailyDate !== curDay) {
        meta.dailyDate = curDay;
        meta.dailySentToday = 0;
      }
      if (meta.dailyLimit > 0 && meta.dailySentToday >= meta.dailyLimit) {
        meta.status = 'paused';
        meta.currentEmail = undefined;
        meta.currentLanguage = undefined;
        meta.statusText = `Daily limit reached (${meta.dailySentToday.toLocaleString()} / ${meta.dailyLimit.toLocaleString()}). Resume tomorrow or raise the daily limit.`;
        pushFeed(meta, 'system', meta.statusText, 'warn');
        saveRecipients(meta.id, recipients);
        saveMeta(meta);
        emitUpdate(meta, true);
        return;
      }

      const activeRelay = meta.dispatchMode === 'smtp' ? pickNextRelay() : null;
      if (meta.dispatchMode === 'smtp' && !activeRelay) {
        meta.status = 'paused';
        meta.currentEmail = undefined;
        meta.currentLanguage = undefined;
        meta.statusText = 'All SMTP servers reached quota or are cooling down after errors. Check your SMTP settings and click Resume.';
        pushFeed(meta, 'system', meta.statusText, 'warn');
        meta.relays = toSafeRelays(relays);
        saveRecipients(meta.id, recipients);
        saveMeta(meta);
        emitUpdate(meta, true);
        return;
      }

      rec.status = 'sending';
      meta.cursorIndex = i;
      meta.currentEmail = rec.email;
      meta.currentLanguage = rec.language;
      meta.statusText = `Sending ${meta.sentCount + meta.failedCount + 1} of ${meta.totalRecipients.toLocaleString()} · ${rec.email} (${rec.language})`;
      emitUpdate(meta);

      const sendStart = Date.now();
      const personalized = buildPersonalizedEmail(meta, rec, activeRelay || undefined);

      if (meta.dispatchMode === 'logger') {
        const fromAddr = stripHeaderCrlf(meta.headers.fromEmail || 'outbox@local.dryrun');
        const dom = fromAddr.includes('@') ? fromAddr.split('@')[1] : 'local.dryrun';
        const msgId = `<${Date.now()}.${crypto.randomBytes(4).toString('hex')}@${dom}>`;
        rec.status = 'sent';
        rec.relayHost = 'dry-run-log';
        rec.messageId = msgId;
        rec.response = '250 2.0.0 OK (Dry-Run Logged)';
        rec.latencyMs = Date.now() - sendStart;
        rec.sentAt = new Date().toISOString();
        rec.error = undefined;

        meta.sentCount += 1;
        meta.dailySentToday += 1;
        meta.pendingCount = Math.max(0, meta.totalRecipients - meta.sentCount - meta.failedCount);
        pushFeed(meta, 'send', `Logged (${rec.language}) · "${personalized.subject.slice(0, 60)}"`, 'good', rec.email, rec.language);
      } else if (activeRelay) {
        try {
          const tp = getTransporter(activeRelay);
          const fromEmail = stripHeaderCrlf(meta.headers.fromEmail || activeRelay.fromEmail || activeRelay.user);
          const fromName = stripHeaderCrlf(meta.headers.senderName || activeRelay.senderName || '');
          const fromFormatted = fromName ? `"${fromName.replace(/"/g, '')}" <${fromEmail}>` : fromEmail;
          const replyToClean = stripHeaderCrlf(meta.headers.replyTo || fromEmail);

          const customHeaders: Record<string, string> = {};
          if (meta.headers.organization) {
            customHeaders['Organization'] = stripHeaderCrlf(meta.headers.organization);
          }
          if (meta.headers.listUnsubscribe && !meta.headers.listUnsubscribe.includes('example.com')) {
            const rawUnsub = stripHeaderCrlf(meta.headers.listUnsubscribe);
            customHeaders['List-Unsubscribe'] = rawUnsub.startsWith('<') ? rawUnsub : `<${rawUnsub}>`;
          }

          const unsubVal = meta.headers.listUnsubscribe || (fromEmail ? `mailto:${fromEmail}?subject=Unsubscribe` : '');
          const preparedMail = await prepareRecipientMailPayload(
            personalized.html,
            attachments,
            rec,
            fromName,
            fromEmail,
            meta.headers.organization || '',
            unsubVal
          );

          if (lastPickedRelayId && lastPickedRelayId !== activeRelay.id && strategy === 'quota_fill') {
            pushFeed(meta, 'system', `Switched to SMTP server ${activeRelay.host} (${activeRelay.sentCount.toLocaleString()} / ${activeRelay.dailyQuota.toLocaleString()}).`, 'info');
          }
          lastPickedRelayId = activeRelay.id;

          const envelopeFrom = activeRelay.user.includes('@') ? activeRelay.user : fromEmail;
          const info = await tp.sendMail({
            from: fromFormatted,
            to: stripHeaderCrlf(rec.email),
            replyTo: replyToClean || undefined,
            subject: personalized.subject,
            text: personalized.text,
            html: preparedMail.html,
            headers: Object.keys(customHeaders).length > 0 ? customHeaders : undefined,
            attachments: preparedMail.attachments,
            envelope: envelopeFrom.includes('@') ? { from: envelopeFrom, to: stripHeaderCrlf(rec.email) } : undefined,
          });

          rec.status = 'sent';
          rec.relayHost = activeRelay.host;
          rec.messageId = info.messageId || '';
          rec.response = typeof info.response === 'string' ? info.response.slice(0, 200) : '250 OK';
          rec.latencyMs = Date.now() - sendStart;
          rec.sentAt = new Date().toISOString();
          rec.error = undefined;

          // Record live SMTP sent receipt into persistent exclusion list
          recordSentRecipient(rec.email, meta.id, meta.name);

          activeRelay.sentCount += 1;
          activeRelay.consecutiveErrors = 0;
          activeRelay.lastError = undefined;
          const hitQuota = activeRelay.dailyQuota > 0 && activeRelay.sentCount >= activeRelay.dailyQuota;
          activeRelay.status = hitQuota ? 'exhausted' : 'active';

          meta.sentCount += 1;
          meta.dailySentToday += 1;
          meta.pendingCount = Math.max(0, meta.totalRecipients - meta.sentCount - meta.failedCount);
          meta.relays = toSafeRelays(relays);
          pushFeed(meta, 'send', `Sent via ${activeRelay.host} (${rec.latencyMs}ms)`, 'good', rec.email, rec.language);
          if (hitQuota) {
            const doneTp = transportPool.get(activeRelay.id);
            if (doneTp) {
              try { doneTp.close(); } catch {}
              transportPool.delete(activeRelay.id);
            }
            pushFeed(
              meta,
              'system',
              `SMTP ${activeRelay.host} reached its limit (${activeRelay.sentCount.toLocaleString()} / ${activeRelay.dailyQuota.toLocaleString()}). Moving to next server.`,
              'warn'
            );
            saveMeta(meta);
          }
        } catch (err: any) {
          const errMsg = String(err?.response || err?.message || 'SMTP delivery failed').slice(0, 240);
          rec.status = 'failed';
          rec.relayHost = activeRelay.host;
          rec.error = errMsg;
          rec.latencyMs = Date.now() - sendStart;
          rec.sentAt = new Date().toISOString();

          activeRelay.errorCount += 1;
          activeRelay.consecutiveErrors += 1;
          activeRelay.lastError = errMsg;

          // If relay hits 5 consecutive failures, cool it down for 2 min and reset its pooled socket
          if (activeRelay.consecutiveErrors >= 5) {
            activeRelay.status = 'cooling_down';
            activeRelay.cooldownUntilMs = Date.now() + 2 * 60 * 1000;
            const brokenTp = transportPool.get(activeRelay.id);
            if (brokenTp) {
              try { brokenTp.close(); } catch {}
              transportPool.delete(activeRelay.id);
            }
            pushFeed(meta, 'system', `Relay ${activeRelay.host} placed on 2-min cooldown after 5 consecutive errors.`, 'warn');
          }

          meta.failedCount += 1;
          meta.pendingCount = Math.max(0, meta.totalRecipients - meta.sentCount - meta.failedCount);
          meta.relays = toSafeRelays(relays);
          pushFeed(meta, 'send', `Failed: ${errMsg}`, 'bad', rec.email, rec.language);
        }
      }

      sessionProcessed += 1;
      sinceLastCheckpoint += 1;
      const doneCount = meta.sentCount + meta.failedCount;
      meta.sendPercent = meta.totalRecipients > 0 ? Math.min(100, Math.round((doneCount / meta.totalRecipients) * 100)) : 100;

      const elapsedMin = Math.max(0.01, (Date.now() - sessionStartMs) / 60000);
      meta.ratePerMin = Math.round((sessionProcessed / elapsedMin) * 10) / 10;
      const ratePerSec = meta.ratePerMin / 60;
      meta.etaSeconds = ratePerSec > 0.01 && meta.pendingCount > 0 ? Math.round(meta.pendingCount / ratePerSec) : 0;

      if (sinceLastCheckpoint >= CHECKPOINT_EVERY_N_SENDS) {
        sinceLastCheckpoint = 0;
        meta.relays = toSafeRelays(relays);
        saveRecipients(meta.id, recipients);
        saveMeta(meta);
      }

      emitUpdate(meta);

      // Pause cleanly between individual emails
      if (meta.delayMs > 0 && meta.pendingCount > 0 && !ctrl.shouldPause && !ctrl.shouldStop) {
        await interruptibleSleep(meta.delayMs, ctrl);
      } else {
        await yieldImmediate();
      }
    }

    // Recompute exact final counts
    let sent = 0;
    let failed = 0;
    let pending = 0;
    for (const r of recipients) {
      if (r.status === 'sending') r.status = 'pending';
      if (r.status === 'sent') sent++;
      else if (r.status === 'failed') failed++;
      else pending++;
    }
    meta.sentCount = sent;
    meta.failedCount = failed;
    meta.pendingCount = pending;
    meta.sendPercent = meta.totalRecipients > 0 ? Math.round(((sent + failed) / meta.totalRecipients) * 100) : 100;
    meta.currentEmail = undefined;
    meta.currentLanguage = undefined;
    meta.relays = toSafeRelays(relays);

    if (ctrl.shouldStop) {
      meta.status = 'stopped';
      meta.etaSeconds = 0;
      meta.statusText = `Stopped. ${sent.toLocaleString()} sent, ${failed.toLocaleString()} failed, ${pending.toLocaleString()} remaining.`;
      pushFeed(meta, 'system', meta.statusText, 'warn');
    } else if (ctrl.shouldPause) {
      meta.status = 'paused';
      meta.etaSeconds = 0;
      meta.statusText = `Paused at ${sent.toLocaleString()} sent · ${pending.toLocaleString()} pending.`;
      pushFeed(meta, 'system', meta.statusText, 'info');
    } else {
      meta.status = 'completed';
      meta.etaSeconds = 0;
      meta.completedAt = new Date().toISOString();
      meta.statusText = `Completed. ${sent.toLocaleString()} sent${failed > 0 ? `, ${failed.toLocaleString()} failed` : ''}.`;
      pushFeed(meta, 'system', meta.statusText, failed === 0 ? 'good' : 'warn');
    }

    saveRecipients(meta.id, recipients);
    saveMeta(meta);
    emitUpdate(meta, true);
  } catch (err: any) {
    meta.status = 'failed';
    meta.error = err?.message || 'Unexpected sending error.';
    meta.statusText = meta.error;
    meta.currentEmail = undefined;
    meta.currentLanguage = undefined;
    pushFeed(meta, 'system', meta.error, 'bad');
    saveRecipients(meta.id, recipients);
    saveMeta(meta);
    emitUpdate(meta, true);
  } finally {
    closeAllTransports();
    activeWorkers.delete(campaignId);
  }
}

export function registerSmtpCampaignRoutes(app: express.Express): void {
  // List all saved cloud SMTP campaigns for the caller (zero credentials exposed)
  app.get('/api/smtp-campaigns', (req: AuthRequest, res) => {
    try {
      const items = listAllMeta()
        .filter((m) => canAccessCampaign(req, m))
        .map((m) => sanitizePublicMeta(m));
      res.json({ success: true, campaigns: items });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to list campaigns' });
    }
  });

  // Create a new cloud-backed campaign (auto-saves pasted text or transferred leads into cloud storage first)
  app.post('/api/smtp-campaigns/create', async (req: AuthRequest, res) => {
    try {
      const {
        name,
        cloudFileId,
        cloudFileName,
        inlineText,
        subject,
        body,
        bodyMode = 'plain',
        autoTranslate = true,
        skipRoleBased = false,
        skipFreeProviders = false,
        skipDeadDomains = true,
        excludePreviouslySent = false,
        excludeCustomList = false,
        customExcludedEmails = [],
        customExclusionText = '',
        nameOrder = 'auto',
        headers = {},
        attachments = [],
        dispatchMode = 'smtp',
        rotationStrategy = 'quota_fill',
        delayMs = 250,
        dailyLimit = 50000,
        autoStartSend = true,
        relays = [],
        startProcessing = true,
      } = req.body || {};

      const cleanSubject = typeof subject === 'string' ? subject.trim() : '';
      const cleanBody = typeof body === 'string' ? body.trim() : '';
      if (!cleanSubject && !cleanBody) {
        return res.status(400).json({ success: false, error: 'Please provide an email subject or body message.' });
      }

      let runtimeRelays: RuntimeRelay[] = [];
      try {
        runtimeRelays = parseRelaysPayload(relays);
      } catch (relayErr: any) {
        return res.status(400).json({ success: false, error: relayErr?.message || 'Invalid SMTP relay configuration.' });
      }

      const ownerId = req.user?.id || 'anonymous';
      let resolvedFileId = typeof cloudFileId === 'string' ? cloudFileId.trim() : '';
      let resolvedFileName = typeof cloudFileName === 'string' ? cloudFileName.trim() : '';

      if (!resolvedFileId && typeof inlineText === 'string' && inlineText.trim().length > 0) {
        const fname = resolvedFileName || `smtp_list_${new Date().toISOString().slice(0, 10)}.txt`;
        const cloudRec = await dbCloudFiles.registerTextContent(inlineText, fname, 'email-sender', ownerId);
        resolvedFileId = cloudRec.id;
        resolvedFileName = cloudRec.originalName;
      }

      if (!resolvedFileId) {
        return res.status(400).json({ success: false, error: 'Please upload a file, select a cloud file, or paste recipients.' });
      }

      const diskInfo = dbCloudFiles.getResolvedPath(resolvedFileId);
      if (!diskInfo) {
        return res.status(404).json({ success: false, error: 'Selected cloud file was not found on the server.' });
      }
      resolvedFileName = resolvedFileName || diskInfo.originalName;

      // Validate attachments size
      const safeAttachments: CampaignAttachment[] = [];
      let totalAttBytes = 0;
      if (Array.isArray(attachments)) {
        for (const a of attachments.slice(0, 10)) {
          if (!a || typeof a.filename !== 'string' || typeof a.content !== 'string') continue;
          const bytes = a.encoding === 'base64' ? Math.ceil((a.content.length * 3) / 4) : Buffer.byteLength(a.content, 'utf8');
          totalAttBytes += bytes;
          if (totalAttBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
            return res.status(400).json({ success: false, error: 'Total attachment size exceeds 15 MB limit.' });
          }
          safeAttachments.push({
            id: typeof a.id === 'string' ? a.id.slice(0, 48) : `att_${crypto.randomBytes(4).toString('hex')}`,
            filename: sanitizeAttachmentFilename(a.filename),
            contentType: typeof a.contentType === 'string' ? a.contentType.slice(0, 120) : 'application/octet-stream',
            content: a.content,
            size: bytes,
            isHtml: Boolean(a.isHtml),
            encoding: a.encoding === 'base64' ? 'base64' : 'utf-8',
            inline: Boolean(a.inline),
            cid: typeof a.cid === 'string' && a.cid.trim() ? a.cid.trim().slice(0, 120) : undefined,
            processMergeTags: a.processMergeTags !== false,
            encryptForRecipient: Boolean(a.encryptForRecipient) && !a.inline,
            zipIfNotZipped: Boolean(a.zipIfNotZipped) && !a.inline,
          });
        }
      }

      const safeMode: DispatchMode = dispatchMode === 'logger' ? 'logger' : 'smtp';
      const safeDelay = Math.max(0, Math.min(60000, parseInt(String(delayMs), 10) || 0));
      const safeDailyLimit = Math.max(1, Math.min(250000, parseInt(String(dailyLimit || 50000), 10) || 50000));

      const campaignId = `cmp_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const nowIso = new Date().toISOString();

      const meta: SmtpCampaignMeta = {
        id: campaignId,
        ownerId,
        name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : resolvedFileName.replace(/\.[^.]+$/, '').slice(0, 80),
        status: 'created',
        statusText: 'Saved to cloud. Queued for processing...',
        cloudFileId: resolvedFileId,
        cloudFileName: resolvedFileName,
        skipRoleBased: Boolean(skipRoleBased),
        skipFreeProviders: Boolean(skipFreeProviders),
        skipDeadDomains: skipDeadDomains !== false,
        excludePreviouslySent: Boolean(excludePreviouslySent),
        excludeCustomList: Boolean(excludeCustomList),
        customExcludedEmails: normalizeCustomExcludedList(customExcludedEmails, customExclusionText),
        nameOrder: normalizeNameOrder(nameOrder),
        subject: cleanSubject,
        bodyMode: bodyMode === 'html' ? 'html' : 'plain',
        body: cleanBody,
        headers: {
          senderName: stripHeaderCrlf(headers.senderName || ''),
          fromEmail: stripHeaderCrlf(headers.fromEmail || ''),
          replyTo: stripHeaderCrlf(headers.replyTo || ''),
          organization: stripHeaderCrlf(headers.organization || ''),
          listUnsubscribe: stripHeaderCrlf(headers.listUnsubscribe || ''),
        },
        attachmentMeta: safeAttachments.map(({ content: _c, encoding: _e, ...m }) => m),
        autoTranslate: Boolean(autoTranslate),
        translations: {},
        languagesDetected: 0,
        languagesTranslated: 0,
        dispatchMode: safeMode,
        rotationStrategy: normalizeRotationStrategy(rotationStrategy),
        delayMs: safeDelay,
        dailyLimit: safeDailyLimit,
        autoStartSend: Boolean(autoStartSend),
        relays: toSafeRelays(runtimeRelays),
        totalRawLines: diskInfo.totalLines || 0,
        totalRecipients: 0,
        processedLines: 0,
        duplicatesSkipped: 0,
        invalidSkipped: 0,
        filteredSkipped: 0,
        deadDomainsSkipped: 0,
        botsSkipped: 0,
        previouslySentSkipped: 0,
        customExcludedSkipped: 0,
        sentCount: 0,
        failedCount: 0,
        pendingCount: 0,
        dailyDate: getUtcDateKey(),
        dailySentToday: 0,
        cursorIndex: 0,
        processPercent: 0,
        sendPercent: 0,
        ratePerMin: 0,
        etaSeconds: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        feedSeq: 0,
        liveFeed: [],
      };

      saveMeta(meta);
      if (safeAttachments.length > 0) {
        saveAttachments(campaignId, safeAttachments);
      }
      if (runtimeRelays.length > 0) {
        activeRelaySecrets.set(campaignId, runtimeRelays);
      }

      if (startProcessing) {
        setImmediate(() => {
          void runCampaignProcessing(campaignId);
        });
      }

      res.json({ success: true, campaign: sanitizePublicMeta(meta) });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || 'Failed to create campaign' });
    }
  });

  // Get single campaign snapshot
  app.get('/api/smtp-campaigns/:id', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });
    res.json({ success: true, campaign: sanitizePublicMeta(meta) });
  });

  // Server-Sent Events live stream
  app.get('/api/smtp-campaigns/:id/stream', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload: string) => {
      if (!res.writableEnded) res.write(payload);
    };

    let set = sseSubscribers.get(meta.id);
    if (!set) {
      set = new Set();
      sseSubscribers.set(meta.id, set);
    }
    set.add(send);

    // Send initial snapshot immediately
    send(`data: ${JSON.stringify(sanitizePublicMeta(meta))}\n\n`);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      const current = sseSubscribers.get(meta.id);
      if (current) {
        current.delete(send);
        if (current.size === 0) sseSubscribers.delete(meta.id);
      }
    });
  });

  // Paginated, server-filtered recipient queue (zero browser freeze even at 50,000+ leads)
  app.get('/api/smtp-campaigns/:id/recipients', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.max(10, Math.min(200, parseInt(String(req.query.pageSize || '50'), 10) || 50));
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : 'all';
    const langFilter = typeof req.query.language === 'string' ? req.query.language : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    const all = loadRecipients(meta.id);
    const filtered: CloudRecipientRecord[] = [];
    for (let i = 0; i < all.length; i++) {
      const r = all[i];
      if (statusFilter !== 'all' && r.status !== statusFilter) continue;
      if (langFilter !== 'all' && r.language !== langFilter) continue;
      if (
        search &&
        !r.email.includes(search) &&
        !r.company.toLowerCase().includes(search) &&
        !r.fullName.toLowerCase().includes(search) &&
        !r.country.toLowerCase().includes(search) &&
        !r.language.toLowerCase().includes(search)
      ) {
        continue;
      }
      filtered.push(r);
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const clampedPage = Math.min(page, totalPages);
    const start = (clampedPage - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    res.json({
      success: true,
      items,
      total,
      page: clampedPage,
      pageSize,
      totalPages,
    });
  });

  // Lightweight streaming preview of an uploaded cloud file's parsed leads (zero full-file RAM load)
  const handleCloudFileLeadsPreview = async (req: AuthRequest, res: express.Response) => {
    const fileId = asParam(req.params.id);
    const resolved = dbCloudFiles.getResolvedPath(fileId);
    if (!resolved || !fs.existsSync(resolved.filePath)) {
      return res.status(404).json({ success: false, error: 'Cloud file not found' });
    }

    const src = req.method === 'POST' && req.body && typeof req.body === 'object' ? req.body : req.query;
    const parseBoolFlag = (v: unknown, defaultVal = false) => {
      if (v === undefined || v === null || v === '') return defaultVal;
      if (typeof v === 'boolean') return v;
      return v === 'true' || v === '1';
    };

    const limit = Math.max(10, Math.min(150, parseInt(String(src.limit || '80'), 10) || 80));
    const candidateCap = Math.min(180, Math.ceil(limit * 1.5));
    const nameOrder = normalizeNameOrder(src.nameOrder);
    const skipRoleBased = parseBoolFlag(src.skipRoleBased, false);
    const skipFreeProviders = parseBoolFlag(src.skipFreeProviders, false);
    const skipDeadDomains = src.skipDeadDomains !== false && src.skipDeadDomains !== 'false' && src.skipDeadDomains !== '0';
    const excludePreviouslySent = parseBoolFlag(src.excludePreviouslySent, false);
    const excludeCustomList = parseBoolFlag(src.excludeCustomList, false);
    const customExcludedEmails = excludeCustomList
      ? normalizeCustomExcludedList(src.customExcludedEmails, src.customExclusionText)
      : [];
    const excludedSentSet = excludePreviouslySent ? getExcludedEmailsSet() : null;
    const customExcludedSet = customExcludedEmails.length > 0 ? new Set(customExcludedEmails) : null;

    const seen = new Set<string>();
    const explicitCompanyEmails = new Set<string>();
    let leads: CloudRecipientRecord[] = [];
    let botsRemoved = 0;
    let invalidRemoved = 0;
    let dupesRemoved = 0;
    let deadDomainsRemoved = 0;
    let previouslySentRemoved = 0;
    let customExcludedRemoved = 0;
    let headerChecked = false;
    let delimiter = ',';
    let colEmail = -1;
    let colRole = -1;
    let colName = -1;
    let colFirst = -1;
    let colLast = -1;
    let colCompany = -1;
    let colCountry = -1;
    let colPhone = -1;
    let scannedLines = 0;

    const stream = fs.createReadStream(resolved.filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

    try {
      for await (const rawLine of rl) {
        const line = rawLine.trim();
        if (!line) continue;
        scannedLines++;

        if (!headerChecked) {
          headerChecked = true;
          const tabCount = (line.match(/\t/g) || []).length;
          const semiCount = (line.match(/;/g) || []).length;
          const commaCount = (line.match(/,/g) || []).length;
          if (tabCount >= commaCount && tabCount >= semiCount && tabCount > 0) delimiter = '\t';
          else if (semiCount > commaCount && semiCount > 0) delimiter = ';';
          else delimiter = ',';

          const cols = splitCsvLine(line, delimiter).map((c) => c.toLowerCase().replace(/[^a-z0-9_]/g, ''));
          const looksLikeHeader = !line.includes('@') && cols.some((c) =>
            c === 'email' || c === 'emails' || c === 'emailaddress' || c === 'mail' || c === 'country' || c === 'company' || c === 'role' || c === 'title'
          );
          if (looksLikeHeader) {
            cols.forEach((c, idx) => {
              if (colEmail === -1 && (c === 'email' || c === 'emails' || c === 'emailaddress' || c === 'mail' || c === 'e_mail')) colEmail = idx;
              else if (colRole === -1 && (c === 'role' || c === 'jobtitle' || c === 'job_title' || c === 'title' || c === 'position' || c === 'department' || c === 'dept')) colRole = idx;
              else if (colFirst === -1 && (c === 'firstname' || c === 'first_name' || c === 'fname')) colFirst = idx;
              else if (colLast === -1 && (c === 'lastname' || c === 'last_name' || c === 'lname')) colLast = idx;
              else if (colName === -1 && (c === 'name' || c === 'fullname' || c === 'full_name' || c === 'contact' || c === 'contactperson')) colName = idx;
              else if (colCompany === -1 && (c === 'company' || c === 'companyname' || c === 'company_name' || c === 'organization' || c === 'org')) colCompany = idx;
              else if (colCountry === -1 && (c === 'country' || c === 'nation' || c === 'location' || c === 'region')) colCountry = idx;
              else if (colPhone === -1 && (c === 'phone' || c === 'tel' || c === 'telephone' || c === 'mobile')) colPhone = idx;
            });
            continue;
          }
        }

        let foundEmails: string[] = [];
        let rawRole = '';
        let rawName = '';
        let rawFirst = '';
        let rawLast = '';
        let rawCompany = '';
        let rawCountry = '';
        let rawPhone = '';

        if (colEmail >= 0) {
          const cols = splitCsvLine(line, delimiter);
          const cell = cols[colEmail] || '';
          const cleaned = normalizeEmailToken(cell);
          if (cleaned?.email && cleaned.email.includes('@')) foundEmails = [cleaned.email];
          else foundEmails = extractNormalizedEmailsFromText(line).emails;
          if (colRole >= 0) rawRole = (cols[colRole] || '').trim();
          if (colFirst >= 0) rawFirst = (cols[colFirst] || '').trim();
          if (colLast >= 0) rawLast = (cols[colLast] || '').trim();
          if (colName >= 0) rawName = (cols[colName] || '').trim();
          if (colCompany >= 0) rawCompany = (cols[colCompany] || '').trim();
          if (colCountry >= 0) rawCountry = (cols[colCountry] || '').trim();
          if (colPhone >= 0) rawPhone = (cols[colPhone] || '').trim();
        } else {
          foundEmails = extractNormalizedEmailsFromText(line).emails;
          if (foundEmails.length === 1 && (line.includes(',') || line.includes('\t') || line.includes(';'))) {
            const cols = splitCsvLine(line, delimiter);
            if (cols.length >= 2) {
              const nonEmailCols = cols.filter((c) => !c.includes('@') && c.length > 0 && c.length < 80);
              if (nonEmailCols[0] && !/^\+?\d[\d\s\-()]{5,}$/.test(nonEmailCols[0])) rawName = nonEmailCols[0];
              if (nonEmailCols[1]) rawCompany = nonEmailCols[1];
              if (nonEmailCols[2]) rawCountry = nonEmailCols[2];
            }
          }
        }

        if (foundEmails.length === 0) {
          invalidRemoved++;
          continue;
        }

        for (const em of foundEmails) {
          const emailLower = em.toLowerCase().trim();
          const validation = validateEmailForOutreach(emailLower);
          if (!validation.valid) {
            if (validation.reasonCategory === 'bot') botsRemoved++;
            else invalidRemoved++;
            continue;
          }
          if (seen.has(emailLower)) {
            dupesRemoved++;
            continue;
          }
          seen.add(emailLower);

          if (excludedSentSet && excludedSentSet.has(emailLower)) {
            previouslySentRemoved++;
            continue;
          }
          if (customExcludedSet && customExcludedSet.has(emailLower)) {
            customExcludedRemoved++;
            continue;
          }

          const domain = emailLower.split('@')[1] || '';
          if (skipRoleBased && isRoleBasedEmail(emailLower)) continue;
          if (skipFreeProviders && FREE_WEBMAIL_DOMAINS_SET.has(domain)) continue;

          const explicitFull = rawName || [rawFirst, rawLast].filter(Boolean).join(' ');
          const parsedName = parseNameFromEmail(emailLower, explicitFull || undefined, nameOrder);
          const firstName = rawFirst || parsedName.firstName || '';
          const lastName = rawLast || parsedName.lastName || '';
          const fullName = rawFirst && rawLast
            ? `${rawFirst} ${rawLast}`
            : parsedName.fullName || explicitFull || '';
          if (rawCompany && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(rawCompany.trim())) {
            explicitCompanyEmails.add(emailLower);
          }
          const cachedFullCompany = !rawCompany && domain && !FREE_WEBMAIL_DOMAINS_SET.has(domain)
            ? getCachedEnrichedCompanyName(domain)
            : null;
          const company = rawCompany || cachedFullCompany || generateCompanyFromDomain(emailLower);
          const role = deriveLeadRoleLabel(emailLower, rawRole);

          const { country: assignedCountry, language: assignedLang } = resolveLeadCountryLanguageOffline(
            emailLower,
            rawCountry || undefined,
            rawPhone || undefined
          );

          leads.push({
            idx: leads.length,
            email: emailLower,
            role,
            firstName,
            lastName,
            fullName,
            company,
            phone: rawPhone,
            country: assignedCountry,
            language: assignedLang,
            status: 'pending',
          });

          if (leads.length >= candidateCap) break;
        }

        if (leads.length >= candidateCap || scannedLines >= limit * 15) {
          rl.close();
          stream.destroy();
          break;
        }
      }
    } finally {
      rl.close();
      stream.destroy();
    }

    // Bounded live DNS MX verification (max 1.4s) to filter out dead domains from preview
    if (skipDeadDomains && leads.length > 0) {
      const uniquePreviewDomains = Array.from(
        new Set(
          leads
            .map((l) => (l.email.split('@')[1] || '').toLowerCase())
            .filter((d) => d && !FREE_WEBMAIL_DOMAINS_SET.has(d))
        )
      ).slice(0, 60);

      if (uniquePreviewDomains.length > 0) {
        const deadDomains = new Set<string>();
        await Promise.race([
          runWithConcurrency(uniquePreviewDomains, 25, async (dom) => {
            try {
              const mxRes = await resolveMxCached(dom, false);
              const errLower = String(mxRes.error || '').toLowerCase();
              if (!mxRes.hasMx && !errLower.includes('timeout')) {
                deadDomains.add(dom);
              }
            } catch {}
          }),
          new Promise((resolve) => setTimeout(resolve, 1400)),
        ]);

        if (deadDomains.size > 0) {
          const filteredLive: CloudRecipientRecord[] = [];
          for (const lead of leads) {
            const dom = (lead.email.split('@')[1] || '').toLowerCase();
            if (deadDomains.has(dom)) {
              deadDomainsRemoved++;
            } else {
              filteredLive.push(lead);
            }
          }
          leads = filteredLive;
        }
      }
    }

    if (leads.length > limit) {
      leads = leads.slice(0, limit);
    }
    leads.forEach((l, i) => {
      l.idx = i;
    });

    // Bounded live Deep Web & Meta Intelligence (max 2.4s) for up to 20 corporate domains in preview table
    const previewGenericDomains = Array.from(
      new Set(
        leads
          .filter((l) => l.country === 'International')
          .map((l) => (l.email.split('@')[1] || '').toLowerCase())
          .filter((d) => d && !FREE_WEBMAIL_DOMAINS_SET.has(d))
      )
    ).slice(0, 20);

    const previewCompanyDomains = Array.from(
      new Set(
        leads
          .filter((l) => !explicitCompanyEmails.has(l.email))
          .map((l) => (l.email.split('@')[1] || '').toLowerCase())
          .filter((d) => d && !FREE_WEBMAIL_DOMAINS_SET.has(d))
      )
    ).slice(0, 20);

    if (previewGenericDomains.length > 0 || previewCompanyDomains.length > 0) {
      const domainResults = new Map<string, DomainCountryResolution>();
      const countryPromise = previewGenericDomains.length > 0
        ? Promise.race([
            Promise.allSettled(
              previewGenericDomains.map(async (dom) => {
                try {
                  const res = await resolveDomainDeeply(dom);
                  if (res && ((res.country && res.country !== 'Unknown') || res.detectedLanguage)) {
                    domainResults.set(dom, res);
                  }
                } catch {}
              })
            ),
            new Promise((resolve) => setTimeout(resolve, 2200)),
          ])
        : Promise.resolve();

      const companyPromise = previewCompanyDomains.length > 0
        ? resolveFullCompanyNamesBatch(previewCompanyDomains, 2400)
        : Promise.resolve(new Map<string, string>());

      const [, resolvedCompanyMap] = await Promise.all([countryPromise, companyPromise]);

      if (domainResults.size > 0 || resolvedCompanyMap.size > 0) {
        for (const lead of leads) {
          const dom = (lead.email.split('@')[1] || '').toLowerCase();
          if (lead.country === 'International' && domainResults.has(dom)) {
            const mapped = applyResolvedDomainResult(lead.email, domainResults.get(dom) || null);
            if (mapped) {
              lead.country = mapped.country;
              lead.language = mapped.language;
            }
          }
          if (!explicitCompanyEmails.has(lead.email) && resolvedCompanyMap.has(dom)) {
            const fullName = resolvedCompanyMap.get(dom);
            if (fullName) {
              lead.company = fullName;
            }
          }
        }
      }
    }

    res.json({
      success: true,
      leads,
      totalLines: resolved.totalLines || leads.length,
      truncated: (resolved.totalLines || 0) > leads.length,
      removedSummary: {
        bots: botsRemoved,
        invalid: invalidRemoved,
        deadDomains: deadDomainsRemoved,
        duplicates: dupesRemoved,
        previouslySent: previouslySentRemoved,
        customExcluded: customExcludedRemoved,
      },
    });
  };
  app.get('/api/cloud-files/:id/leads-preview', handleCloudFileLeadsPreview);
  app.post('/api/cloud-files/:id/leads-preview', handleCloudFileLeadsPreview);

  // Independent per-lead translation + original preview (keyless, works before or during campaign)
  app.post('/api/smtp/preview-lead-translation', async (req: AuthRequest, res) => {
    const bodyData = req.body || {};
    const rawRecipient = bodyData.recipient;
    if (!rawRecipient || typeof rawRecipient.email !== 'string' || !rawRecipient.email.includes('@')) {
      return res.status(400).json({ success: false, error: 'Valid recipient email is required.' });
    }

    const masterSubject = typeof bodyData.subject === 'string' && bodyData.subject.trim()
      ? bodyData.subject
      : '(No Subject)';
    const masterBody = typeof bodyData.body === 'string' ? bodyData.body : '';
    const mode: 'plain' | 'html' = bodyData.bodyMode === 'html' ? 'html' : 'plain';
    const shouldTranslate = bodyData.translate !== false;

    const reqHeaders = bodyData.headers && typeof bodyData.headers === 'object' ? bodyData.headers : {};
    const safeHeaders: CampaignHeaderSettings = {
      senderName: stripHeaderCrlf(reqHeaders.senderName),
      fromEmail: stripHeaderCrlf(reqHeaders.fromEmail),
      replyTo: stripHeaderCrlf(reqHeaders.replyTo),
      organization: stripHeaderCrlf(reqHeaders.organization),
      listUnsubscribe: stripHeaderCrlf(reqHeaders.listUnsubscribe),
    };

    const recEmail = String(rawRecipient.email).toLowerCase().trim();
    const rawCountry = typeof rawRecipient.country === 'string' && rawRecipient.country ? rawRecipient.country : '';
    const rawPhone = typeof rawRecipient.phone === 'string' ? rawRecipient.phone : '';
    let resolvedLang = typeof bodyData.targetLanguage === 'string' && bodyData.targetLanguage.trim()
      ? bodyData.targetLanguage.trim()
      : typeof rawRecipient.language === 'string' && rawRecipient.language.trim()
      ? rawRecipient.language.trim()
      : 'English';
    let resolvedCountry = rawCountry || 'International';

    if (resolvedLang.toLowerCase() === 'english') {
      const offline = resolveLeadCountryLanguageOffline(recEmail, rawCountry || undefined, rawPhone || undefined);
      if (offline.language && offline.language.toLowerCase() !== 'english') {
        resolvedLang = offline.language;
      }
      if (resolvedCountry === 'International' && offline.country !== 'International') {
        resolvedCountry = offline.country;
      }

      // Live gTLD lookup if still ambiguous corporate .com/.org/.net domain
      const recDomain = recEmail.split('@')[1] || '';
      if (
        resolvedLang.toLowerCase() === 'english' &&
        resolvedCountry === 'International' &&
        recDomain &&
        !FREE_WEBMAIL_DOMAINS_SET.has(recDomain)
      ) {
        try {
          const deepRes = await Promise.race([
            resolveDomainDeeply(recDomain),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
          ]);
          const mapped = applyResolvedDomainResult(recEmail, deepRes);
          if (mapped) {
            resolvedCountry = mapped.country;
            resolvedLang = mapped.language;
          }
        } catch {}
      }
    }

    let resolvedCompany = typeof rawRecipient.company === 'string' ? rawRecipient.company.trim() : '';
    const previewDom = recEmail.split('@')[1] || '';
    if (
      previewDom &&
      !FREE_WEBMAIL_DOMAINS_SET.has(previewDom) &&
      (!resolvedCompany || resolvedCompany === generateCompanyFromDomain(recEmail))
    ) {
      const cachedComp = getCachedEnrichedCompanyName(previewDom);
      if (cachedComp) {
        resolvedCompany = cachedComp;
      } else {
        const enriched = await resolveFullCompanyNamesBatch([previewDom], 2200);
        resolvedCompany = enriched.get(previewDom) || resolvedCompany || generateCompanyFromDomain(recEmail);
      }
    }

    const rec: CloudRecipientRecord = {
      idx: typeof rawRecipient.idx === 'number' ? rawRecipient.idx : 0,
      email: recEmail,
      role: typeof rawRecipient.role === 'string' ? rawRecipient.role : deriveLeadRoleLabel(recEmail),
      firstName: typeof rawRecipient.firstName === 'string' ? rawRecipient.firstName : '',
      lastName: typeof rawRecipient.lastName === 'string' ? rawRecipient.lastName : '',
      fullName: typeof rawRecipient.fullName === 'string' ? rawRecipient.fullName : '',
      company: resolvedCompany,
      phone: rawPhone,
      country: resolvedCountry,
      language: resolvedLang,
      status: 'pending',
    };

    const originalFormatted = formatRenderedEmailContent(masterSubject, masterBody, mode, rec, safeHeaders);
    const original = {
      ...originalFormatted,
      assignedLanguage: 'English',
    };

    const isEnglish = rec.language.toLowerCase() === 'english';
    if (!shouldTranslate || isEnglish) {
      return res.json({
        success: true,
        recipient: rec,
        bodyMode: mode,
        ...originalFormatted,
        assignedLanguage: rec.language,
        translated: false,
        note: isEnglish ? 'Recipient country uses English.' : 'Showing previous original message.',
        original,
      });
    }

    try {
      const tr = await translateEmailContent({
        subject: masterSubject,
        body: masterBody,
        targetLanguage: rec.language,
        targetCountry: rec.country,
      });
      const transSubject = tr.translatedSubject || masterSubject;
      const transBody = tr.translatedBody || masterBody;
      const translatedFormatted = formatRenderedEmailContent(transSubject, transBody, mode, rec, safeHeaders);
      return res.json({
        success: true,
        recipient: rec,
        bodyMode: mode,
        ...translatedFormatted,
        assignedLanguage: rec.language,
        translated: true,
        note: tr.note || `Translated independently into ${rec.language}.`,
        original,
      });
    } catch (err: any) {
      return res.json({
        success: true,
        recipient: rec,
        bodyMode: mode,
        ...originalFormatted,
        assignedLanguage: rec.language,
        translated: false,
        note: `Fallback to original (${err?.message || 'translation error'}).`,
        original,
      });
    }
  });

  // Preview exact assigned, personalized, translated message (+ previous original) for a single recipient
  app.get('/api/smtp-campaigns/:id/recipients/:idx/preview', async (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const idx = parseInt(asParam(req.params.idx), 10);
    const all = loadRecipients(meta.id);
    const rec = Number.isInteger(idx) && idx >= 0 && idx < all.length ? all[idx] : undefined;
    if (!rec) return res.status(404).json({ success: false, error: 'Recipient not found' });

    const forceTranslate = req.query.translate === 'true' || req.query.translate === '1';
    let effectiveRec = rec;
    if (!rec.language || rec.language.toLowerCase() === 'english') {
      const offline = resolveLeadCountryLanguageOffline(
        rec.email,
        rec.country && rec.country !== 'International' ? rec.country : undefined,
        rec.phone || undefined
      );
      if (offline.language && offline.language.toLowerCase() !== 'english') {
        effectiveRec = {
          ...rec,
          language: offline.language,
          country: rec.country === 'International' && offline.country ? offline.country : rec.country,
        };
      } else if (forceTranslate && rec.country === 'International') {
        const recDomain = rec.email.split('@')[1] || '';
        if (recDomain && !FREE_WEBMAIL_DOMAINS_SET.has(recDomain)) {
          try {
            const deepRes = await Promise.race([
              resolveDomainDeeply(recDomain),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
            ]);
            const mapped = applyResolvedDomainResult(rec.email, deepRes);
            if (mapped) {
              effectiveRec = {
                ...rec,
                country: mapped.country,
                language: mapped.language,
              };
            }
          } catch {}
        }
      }
    }
    const original = buildOriginalPreviewEmail(meta, effectiveRec, meta.relays[0]);

    if (forceTranslate && effectiveRec.language && effectiveRec.language.toLowerCase() !== 'english') {
      const existing = meta.translations[effectiveRec.language];
      if (!existing || (existing.status !== 'translated' && existing.status !== 'edited')) {
        try {
          const tr = await translateEmailContent({
            subject: meta.subject,
            body: meta.body,
            targetLanguage: effectiveRec.language,
            targetCountry: effectiveRec.country,
          });
          const transSubject = tr.translatedSubject || meta.subject;
          const transBody = tr.translatedBody || meta.body;
          const transFormatted = formatRenderedEmailContent(
            transSubject,
            transBody,
            meta.bodyMode,
            effectiveRec,
            meta.headers,
            meta.relays[0]
          );
          return res.json({
            success: true,
            recipient: effectiveRec,
            bodyMode: meta.bodyMode,
            ...transFormatted,
            assignedLanguage: effectiveRec.language,
            translated: true,
            note: tr.note || `Translated independently into ${effectiveRec.language}.`,
            original,
          });
        } catch {
          // fall through to normal buildPersonalizedEmail
        }
      }
    }

    const rendered = buildPersonalizedEmail(meta, effectiveRec, meta.relays[0]);
    res.json({
      success: true,
      recipient: effectiveRec,
      bodyMode: meta.bodyMode,
      ...rendered,
      note: meta.translations[effectiveRec.language]?.note,
      original,
    });
  });

  // Update a specific language's translated copy
  app.put('/api/smtp-campaigns/:id/translations', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const { language, subject, body } = req.body || {};
    if (typeof language !== 'string' || !language.trim() || !meta.translations[language]) {
      return res.status(400).json({ success: false, error: 'Valid detected language is required.' });
    }
    meta.translations[language] = {
      ...meta.translations[language],
      subject: typeof subject === 'string' ? subject : meta.translations[language].subject,
      body: typeof body === 'string' ? body : meta.translations[language].body,
      status: 'edited',
      note: 'Edited manually',
      updatedAt: new Date().toISOString(),
    };
    saveMeta(meta);
    emitUpdate(meta, true);
    res.json({ success: true, campaign: sanitizePublicMeta(meta) });
  });

  // Re-run cloud processing & translation (when paused/stopped/failed/ready)
  app.post('/api/smtp-campaigns/:id/process', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });
    if (activeWorkers.has(meta.id)) {
      return res.status(409).json({ success: false, error: 'Campaign is currently running. Pause or stop it first.' });
    }

    const { subject, body, bodyMode, autoTranslate, skipDeadDomains, excludePreviouslySent, excludeCustomList, customExcludedEmails, customExclusionText, nameOrder, autoStartSend, dispatchMode, rotationStrategy, delayMs, dailyLimit, relays, headers } = req.body || {};
    if (typeof subject === 'string') meta.subject = subject.trim();
    if (typeof body === 'string') meta.body = body.trim();
    if (bodyMode === 'html' || bodyMode === 'plain') meta.bodyMode = bodyMode;
    if (typeof autoTranslate === 'boolean') meta.autoTranslate = autoTranslate;
    if (typeof skipDeadDomains === 'boolean') meta.skipDeadDomains = skipDeadDomains;
    if (typeof excludePreviouslySent === 'boolean') meta.excludePreviouslySent = excludePreviouslySent;
    if (typeof excludeCustomList === 'boolean') meta.excludeCustomList = excludeCustomList;
    if (customExcludedEmails !== undefined || customExclusionText !== undefined) {
      meta.customExcludedEmails = normalizeCustomExcludedList(customExcludedEmails, customExclusionText);
    }
    if (nameOrder !== undefined) meta.nameOrder = normalizeNameOrder(nameOrder);
    if (typeof autoStartSend === 'boolean') meta.autoStartSend = autoStartSend;
    if (dispatchMode === 'smtp' || dispatchMode === 'logger') meta.dispatchMode = dispatchMode;
    if (rotationStrategy !== undefined) meta.rotationStrategy = normalizeRotationStrategy(rotationStrategy);
    if (delayMs !== undefined) meta.delayMs = Math.max(0, Math.min(60000, parseInt(String(delayMs), 10) || 0));
    if (dailyLimit !== undefined) meta.dailyLimit = Math.max(1, Math.min(250000, parseInt(String(dailyLimit), 10) || 50000));
    if (headers && typeof headers === 'object') {
      meta.headers = {
        senderName: stripHeaderCrlf(headers.senderName ?? meta.headers.senderName),
        fromEmail: stripHeaderCrlf(headers.fromEmail ?? meta.headers.fromEmail),
        replyTo: stripHeaderCrlf(headers.replyTo ?? meta.headers.replyTo),
        organization: stripHeaderCrlf(headers.organization ?? meta.headers.organization),
        listUnsubscribe: stripHeaderCrlf(headers.listUnsubscribe ?? meta.headers.listUnsubscribe),
      };
    }
    if (Array.isArray(relays) && relays.length > 0) {
      try {
        const parsed = parseRelaysPayload(relays);
        activeRelaySecrets.set(meta.id, parsed);
        meta.relays = toSafeRelays(parsed);
      } catch (relayErr: any) {
        return res.status(400).json({ success: false, error: relayErr?.message || 'Invalid SMTP relay configuration.' });
      }
    }

    saveMeta(meta);
    setImmediate(() => {
      void runCampaignProcessing(meta.id);
    });
    res.json({ success: true, campaign: sanitizePublicMeta(meta) });
  });

  // Start or resume sequential 1-by-1 sending
  app.post('/api/smtp-campaigns/:id/start', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });
    if (activeWorkers.has(meta.id)) {
      return res.json({ success: true, campaign: sanitizePublicMeta(meta) });
    }

    const { relays, dispatchMode, rotationStrategy, delayMs, dailyLimit, headers } = req.body || {};
    if (dispatchMode === 'smtp' || dispatchMode === 'logger') meta.dispatchMode = dispatchMode;
    if (rotationStrategy !== undefined) meta.rotationStrategy = normalizeRotationStrategy(rotationStrategy);
    if (delayMs !== undefined) meta.delayMs = Math.max(0, Math.min(60000, parseInt(String(delayMs), 10) || 0));
    if (dailyLimit !== undefined) meta.dailyLimit = Math.max(1, Math.min(250000, parseInt(String(dailyLimit), 10) || 50000));
    if (headers && typeof headers === 'object') {
      meta.headers = {
        senderName: stripHeaderCrlf(headers.senderName ?? meta.headers.senderName),
        fromEmail: stripHeaderCrlf(headers.fromEmail ?? meta.headers.fromEmail),
        replyTo: stripHeaderCrlf(headers.replyTo ?? meta.headers.replyTo),
        organization: stripHeaderCrlf(headers.organization ?? meta.headers.organization),
        listUnsubscribe: stripHeaderCrlf(headers.listUnsubscribe ?? meta.headers.listUnsubscribe),
      };
    }

    if (Array.isArray(relays) && relays.length > 0) {
      try {
        const parsed = parseRelaysPayload(relays);
        if (parsed.some((r) => r.pass)) {
          activeRelaySecrets.set(meta.id, parsed);
          meta.relays = toSafeRelays(parsed);
        }
      } catch (relayErr: any) {
        return res.status(400).json({ success: false, error: relayErr?.message || 'Invalid SMTP relay configuration.' });
      }
    }

    if (meta.dispatchMode === 'smtp') {
      const mem = activeRelaySecrets.get(meta.id) || [];
      const usable = mem.filter((r) => r.status !== 'disabled' && r.host && r.user && r.pass);
      if (usable.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Please enter at least one active SMTP server with username and password in Step 3 before starting.',
        });
      }
    }

    if (meta.totalRecipients === 0) {
      return res.status(400).json({ success: false, error: 'Campaign has no prepared recipients yet.' });
    }

    saveMeta(meta);
    setImmediate(() => {
      void runCampaignSending(meta.id);
    });
    res.json({ success: true, campaign: sanitizePublicMeta(meta) });
  });

  // Pause sending
  app.post('/api/smtp-campaigns/:id/pause', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const ctrl = activeWorkers.get(meta.id);
    if (ctrl) {
      ctrl.shouldPause = true;
      ctrl.sleepAbort?.();
    } else if (meta.status === 'sending') {
      meta.status = 'paused';
      saveMeta(meta);
      emitUpdate(meta, true);
    }
    res.json({ success: true, campaign: sanitizePublicMeta(meta) });
  });

  // Stop processing or sending
  app.post('/api/smtp-campaigns/:id/stop', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const ctrl = activeWorkers.get(meta.id);
    if (ctrl) {
      ctrl.shouldStop = true;
      ctrl.sleepAbort?.();
    } else {
      meta.status = 'stopped';
      meta.statusText = 'Stopped by user.';
      saveMeta(meta);
      emitUpdate(meta, true);
    }
    res.json({ success: true, campaign: sanitizePublicMeta(meta) });
  });

  // Re-queue failed recipients back to pending (and optionally start right away)
  app.post('/api/smtp-campaigns/:id/retry-failed', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });
    if (activeWorkers.has(meta.id)) {
      return res.status(409).json({ success: false, error: 'Pause the campaign before retrying failed emails.' });
    }

    const recipients = loadRecipients(meta.id);
    let resetCount = 0;
    for (const r of recipients) {
      if (r.status === 'failed') {
        r.status = 'pending';
        r.error = undefined;
        resetCount++;
      }
    }
    if (resetCount === 0) {
      return res.json({ success: true, resetCount: 0, campaign: sanitizePublicMeta(meta) });
    }

    meta.failedCount = 0;
    meta.pendingCount = recipients.filter((r) => r.status === 'pending').length;
    meta.sendPercent = meta.totalRecipients > 0 ? Math.round((meta.sentCount / meta.totalRecipients) * 100) : 0;
    meta.status = 'ready';
    meta.statusText = `Re-queued ${resetCount.toLocaleString()} failed email(s) for retry.`;
    pushFeed(meta, 'system', meta.statusText, 'info');

    const { relays, autoStart } = req.body || {};
    if (Array.isArray(relays) && relays.length > 0) {
      try {
        const parsed = parseRelaysPayload(relays);
        if (parsed.some((r) => r.pass)) {
          activeRelaySecrets.set(meta.id, parsed);
          meta.relays = toSafeRelays(parsed);
        }
      } catch (relayErr: any) {
        return res.status(400).json({ success: false, error: relayErr?.message || 'Invalid SMTP relay configuration.' });
      }
    }

    saveRecipients(meta.id, recipients);
    saveMeta(meta);
    emitUpdate(meta, true);

    if (autoStart) {
      setImmediate(() => {
        void runCampaignSending(meta.id);
      });
    }

    res.json({ success: true, resetCount, campaign: sanitizePublicMeta(meta) });
  });

  // Stream CSV report download (with formula-injection protection)
  app.get('/api/smtp-campaigns/:id/export', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const statusFilter = typeof req.query.status === 'string' ? req.query.status.toLowerCase() : 'all';
    const all = loadRecipients(meta.id);
    const safeSlug = meta.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || meta.id;
    const suffix = statusFilter !== 'all' ? `_${statusFilter}` : '';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}${suffix}_report.csv"`);
    res.write('Email,Name,Company,Country,Assigned Language,Status,SMTP Server,Latency (ms),Message ID,Error,Sent At\n');

    for (let i = 0; i < all.length; i++) {
      const r = all[i];
      if (statusFilter !== 'all' && r.status !== statusFilter) continue;
      const row = [
        escapeCsvCell(r.email),
        escapeCsvCell(r.fullName || r.firstName),
        escapeCsvCell(r.company),
        escapeCsvCell(r.country),
        escapeCsvCell(r.language),
        escapeCsvCell(r.status),
        escapeCsvCell(r.relayHost || ''),
        escapeCsvCell(r.latencyMs ?? ''),
        escapeCsvCell(r.messageId || ''),
        escapeCsvCell(r.error || ''),
        escapeCsvCell(r.sentAt || ''),
      ].join(',');
      res.write(`${row}\n`);
    }
    res.end();
  });

  // Delete a campaign from cloud disk and clear in-memory credentials
  app.delete('/api/smtp-campaigns/:id', (req: AuthRequest, res) => {
    const meta = loadMeta(asParam(req.params.id));
    if (!meta) return res.status(404).json({ success: false, error: 'Campaign not found' });
    if (!canAccessCampaign(req, meta)) return res.status(403).json({ success: false, error: 'Access denied' });

    const ctrl = activeWorkers.get(meta.id);
    if (ctrl) {
      ctrl.shouldStop = true;
      ctrl.sleepAbort?.();
    }

    activeRelaySecrets.delete(meta.id);
    metaCache.delete(meta.id);
    recipientsCache.delete(meta.id);
    sseSubscribers.delete(meta.id);
    lastEmitMs.delete(meta.id);

    try {
      const dir = getCampaignDir(meta.id);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup race
    }

    let deletedCloudFile = false;
    const shouldDeleteFile = req.query.deleteFile === 'true' || req.query.deleteFile === '1';
    if (shouldDeleteFile && meta.cloudFileId) {
      const stillReferenced = listAllMeta().some(
        (other) => other.id !== meta.id && other.cloudFileId === meta.cloudFileId
      );
      if (!stillReferenced) {
        try {
          deletedCloudFile = dbCloudFiles.delete(meta.cloudFileId);
        } catch {
          deletedCloudFile = false;
        }
      }
    }

    res.json({ success: true, deletedCloudFile });
  });

  // ============================================================================
  // SENT RECEIPT EXCLUSION MANAGEMENT (Auto-suppression of previously sent leads)
  // ============================================================================
  app.get('/api/smtp-exclusions', (req: AuthRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const limit = Math.max(1, Math.min(500, parseInt(String(req.query.limit || '200'), 10) || 200));
    const result = listExcludedRecipients({ search, limit });
    const settings = getExclusionSettings();
    res.json({
      success: true,
      total: result.total,
      items: result.items,
      persistAcrossRestarts: settings.persistAcrossRestarts,
    });
  });

  app.put('/api/smtp-exclusions/settings', (req: AuthRequest, res) => {
    const { persistAcrossRestarts } = req.body || {};
    const updated = setExclusionSettings({
      persistAcrossRestarts: Boolean(persistAcrossRestarts),
    });
    res.json({ success: true, persistAcrossRestarts: updated.persistAcrossRestarts });
  });

  app.post('/api/smtp-exclusions/add', (req: AuthRequest, res) => {
    const { emails, text } = req.body || {};
    const list: string[] = [];
    if (Array.isArray(emails)) {
      for (const e of emails) {
        if (typeof e === 'string') list.push(e);
      }
    }
    if (typeof text === 'string' && text.trim()) {
      list.push(...extractNormalizedEmailsFromText(text).emails);
    }
    const added = addManualExclusions(list, 'Manual Exclusion');
    const summary = listExcludedRecipients({ limit: 1 });
    res.json({ success: true, added, total: summary.total });
  });

  app.delete('/api/smtp-exclusions/:email', (req: AuthRequest, res) => {
    const email = decodeURIComponent(asParam(req.params.email));
    const removed = removeExcludedRecipient(email);
    const summary = listExcludedRecipients({ limit: 1 });
    res.json({ success: true, removed, total: summary.total });
  });

  app.delete('/api/smtp-exclusions', (_req: AuthRequest, res) => {
    const cleared = clearAllExcludedRecipients();
    res.json({ success: true, cleared, total: 0 });
  });
}
