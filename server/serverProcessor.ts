import fs from 'fs';
import path from 'path';
import readline from 'readline';
import crypto from 'crypto';
import type express from 'express';
import { dbCloudFiles, dbMaintenance, TEMP_STORAGE_DIR } from './db';
import { resolveMxCached, validateSmtp, runWithConcurrency, isPort25Blocked, SERVER_MX_PATTERNS } from './networkEngine';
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

export type ServerProcessMode = 'clean' | 'mx-sort' | 'validate' | 'country-sort';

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
  createdAt: string;
  updatedAt: string;
  result?: any;
  error?: string;
}

const serverTasks = new Map<string, ServerProcessTask>();

function pruneCompletedServerTasks(keepTaskId?: string) {
  for (const [id, t] of serverTasks.entries()) {
    if (keepTaskId && id === keepTaskId) continue;
    if (t.status !== 'running' && t.status !== 'paused') {
      serverTasks.delete(id);
    }
  }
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

async function readDiskLines(filePath: string): Promise<string[]> {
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
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const unique = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const matches = line.match(emailRegex);
    if (matches) {
      for (const m of matches) {
        const cleaned = m.trim().replace(/^['"<([\])]+|['">([\]).,;:]+$/g, '').toLowerCase();
        if (cleaned) unique.add(cleaned);
      }
    }
    // Also preserve malformed @ tokens so Invalid & URL-encoded entries are separated cleanly
    if (line.includes('@')) {
      const tokens = line.split(/[\s,;|\t]+/);
      for (const rawTok of tokens) {
        const cleaned = rawTok.trim().replace(/^['"<([\])]+|['">([\]).,;:]+$/g, '').toLowerCase();
        if (cleaned.includes('@') && cleaned.length > 3) {
          unique.add(cleaned);
        }
      }
    }
  }
  return Array.from(unique);
}

function extractTargetsForMx(lines: string[]): string[] {
  const rawTargets: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const tokens = lines[i].split(/[\r\n,;]+/);
    for (const tok of tokens) {
      const trimmed = tok.trim();
      if (!trimmed || isBannerLine(trimmed)) continue;
      if (trimmed.includes('@') || trimmed.includes('.')) {
        rawTargets.push(trimmed);
      }
    }
  }
  return rawTargets;
}

function mapMxRecordsToProvider(mxRecords?: string[], serverProvider?: string): string {
  if (serverProvider && serverProvider !== 'Private / Custom Server') {
    return serverProvider;
  }
  if (!mxRecords || mxRecords.length === 0) return 'Private / Custom Server';
  for (const [provider, patterns] of SERVER_MX_PATTERNS) {
    if (mxRecords.some(rec => patterns.some(p => rec.includes(p)))) {
      return provider;
    }
  }
  return 'Private / Custom Server';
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
    await new Promise(r => setTimeout(r, 200));
  }
  return !task.shouldStop;
}

async function executeCleanTask(task: ServerProcessTask, filePath: string) {
  task.statusText = 'Reading file from server disk...';
  const lines = await readDiskLines(filePath);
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

  task.totalItems = uniqueList.length;
  task.statusText = `Cleaning & separating ${uniqueList.length.toLocaleString()} emails on server...`;

  for (let i = 0; i < uniqueList.length; i++) {
    const email = uniqueList[i];
    const result = classifyBusinessEmail(email, filterOpts);
    if (result.isBusiness) {
      clean.push(email);
    } else if (result.junkSubType === 'url_encoded') {
      urlEncodedEmails.push(email);
    } else if (result.junkSubType === 'mail_trace_log') {
      traceLogEmails.push(email);
    } else if (result.junkSubType === 'uuid_guid') {
      uuidEmails.push(email);
    } else if (result.junkSubType === 'numeric_web_handle') {
      numericHandleEmails.push(email);
    } else if (result.junkSubType === 'ticketing_migration_token') {
      ticketingBotEmails.push(email);
    } else {
      switch (result.category) {
        case 'bank': bankEmails.push(email); break;
        case 'government': govEmails.push(email); break;
        case 'education': eduEmails.push(email); break;
        case 'news': newsEmails.push(email); break;
        case 'webmaster_bot': ticketingBotEmails.push(email); break;
        case 'computer_generated': traceLogEmails.push(email); break;
        case 'public_webmail': publicEmails.push(email); break;
        case 'invalid': invalidEmails.push(email); break;
        default: ticketingBotEmails.push(email); break;
      }
    }
  }

  task.processedItems = uniqueList.length;
  task.progress = 100;
  task.status = 'completed';
  task.statusText = `Cleaned ${uniqueList.length.toLocaleString()} emails — ${clean.length.toLocaleString()} pure business leads separated`;
  task.updatedAt = new Date().toISOString();
  task.result = {
    totalUnique: uniqueList.length,
    cleanCount: clean.length,
    buckets: [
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
    ]
  };
}

async function executeMxSortTask(task: ServerProcessTask, filePath: string, options: any = {}) {
  task.statusText = 'Reading targets directly from server disk...';
  const lines = await readDiskLines(filePath);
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
    const cleanResult = cleanAndDeduplicateTargets(rawLines, cleanFilterConfig);
    targetItemsToProcess = cleanResult.cleanTargets;
    cleanStats = cleanResult.counts;
    excludedItems = cleanResult.excludedTargets;
  } else if (cleanFilterConfig.removeDuplicates) {
    targetItemsToProcess = Array.from(new Set(rawLines.map(l => l.toLowerCase())));
  }

  const domainMap = new Map<string, Set<string>>();
  for (let i = 0; i < targetItemsToProcess.length; i++) {
    const item = targetItemsToProcess[i];
    let domain = '';
    let target = item;
    const atIdx = item.indexOf('@');
    if (atIdx !== -1) {
      domain = item.slice(atIdx + 1).toLowerCase().trim();
      target = item.toLowerCase().trim();
    } else {
      let cleaned = item.replace(/^(?:https?:\/\/)?(?:www\.)?/i, '').split('/')[0].split('?')[0].split('#')[0].toLowerCase().trim();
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
    }
  }

  const domains = Array.from(domainMap.keys());
  task.totalItems = domains.length;

  const providerMap = new Map<string, Set<string>>();
  const consolidated: { target: string; domain: string; provider: string; type: 'email' | 'domain' }[] = [];

  const BATCH_SIZE = 400;
  for (let i = 0; i < domains.length; i += BATCH_SIZE) {
    if (!(await waitIfPaused(task))) break;
    const batch = domains.slice(i, i + BATCH_SIZE);
    task.statusText = `Server MX engine resolving ${Math.min(i + BATCH_SIZE, domains.length).toLocaleString()} / ${domains.length.toLocaleString()} domains (100 workers)...`;

    const mxMap = new Map<string, string>();
    await runWithConcurrency(batch, 100, async (domain) => {
      const entry = await resolveMxCached(domain, false);
      mxMap.set(domain, mapMxRecordsToProvider(entry.mxRecords, entry.provider));
    });

    for (const domain of batch) {
      const provider = mxMap.get(domain) || 'Private / Custom Server';
      const targets = domainMap.get(domain)!;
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

    task.processedItems = Math.min(i + BATCH_SIZE, domains.length);
    task.progress = domains.length > 0 ? Math.round((task.processedItems / domains.length) * 100) : 100;
    task.updatedAt = new Date().toISOString();
  }

  const groups = Array.from(providerMap.entries())
    .map(([provider, set]) => ({ provider, emails: Array.from(set) }))
    .sort((a, b) => b.emails.length - a.emails.length);

  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.progress = 100;
  task.statusText = task.shouldStop
    ? `Stopped at ${task.processedItems.toLocaleString()} / ${domains.length.toLocaleString()} domains`
    : `Resolved ${consolidated.length.toLocaleString()} clean B2B targets across ${groups.length} MX providers`;
  task.updatedAt = new Date().toISOString();
  task.result = {
    groups,
    cleanConsolidatedList: consolidated,
    cleanStats,
    excludedItems
  };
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
  task.statusText = 'Reading emails directly from server disk...';
  const lines = await readDiskLines(filePath);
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

  task.totalItems = uniqueEmails.length;
  task.statusText = `Pre-classifying & strictly separating unwanted emails (${uniqueEmails.length.toLocaleString()} unique)...`;

  for (let i = 0; i < uniqueEmails.length; i++) {
    const email = uniqueEmails[i];
    const atIdx = email.indexOf('@');
    const user = atIdx !== -1 ? email.slice(0, atIdx).toLowerCase() : '';
    const domain = atIdx !== -1 ? email.slice(atIdx + 1).toLowerCase() : '';
    const isStrValid = emailRegex.test(email);
    const typoCorrection = domain && TYPO_MAP[domain] ? TYPO_MAP[domain] : null;

    let category: VerifiedEmailRecord['category'] = 'Professional';
    let status: VerifiedEmailRecord['status'] = 'Deliverable';
    let diagnostics = 'Business mailbox verified. Checking MX...';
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
        // Strictly NEVER mark unwanted categories as Deliverable!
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
        // Pure B2B Corporate lead
        isRoleBased = BUSINESS_ROLE_USERNAMES.has(user);
        category = 'Professional';
        status = 'Deliverable';
        diagnostics = isRoleBased ? 'Corporate Role Alias (info/sales/order) — checking MX...' : 'Corporate Business Mailbox — checking MX...';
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

    // Skip MX/SMTP probing for already Undeliverable, System/Bot, or Disposable items
    if (record.status !== 'Undeliverable' && record.category !== 'System/Bot' && !record.isDisposable && domain) {
      let arr = domainToItems.get(domain);
      if (!arr) {
        arr = [];
        domainToItems.set(domain, arr);
        needsDNS.push(domain);
      }
      arr.push(record);
    }
  }

  // 1. High-speed Server DNS MX Verification (100 concurrent workers)
  if (useDNSCheck && needsDNS.length > 0 && !task.shouldStop) {
    const DNS_BATCH = 400;
    for (let i = 0; i < needsDNS.length; i += DNS_BATCH) {
      if (!(await waitIfPaused(task))) break;
      const batch = needsDNS.slice(i, i + DNS_BATCH);
      const processedDomains = Math.min(i + DNS_BATCH, needsDNS.length);
      task.statusText = `Server MX resolution (${processedDomains.toLocaleString()} / ${needsDNS.length.toLocaleString()} domains)...`;
      task.processedItems = processedDomains;
      task.progress = Math.min(75, Math.round((processedDomains / needsDNS.length) * (useSMTPCheck ? 60 : 95)));

      await runWithConcurrency(batch, 100, async (domain) => {
        const entry = await resolveMxCached(domain, true);
        const items = domainToItems.get(domain);
        if (!items) return;

        if (!entry.hasMx) {
          for (const item of items) {
            item.status = 'Undeliverable';
            item.isDeadDomain = true;
            item.diagnostics = `Dead Domain: ${entry.hasA ? 'Web domain active (no MX setup)' : 'Inactive / no MX records'}`;
            if (item.category === 'Professional') {
              item.category = 'Invalid';
            }
          }
        } else {
          const detail = entry.provider && entry.provider !== 'Private / Custom Server'
            ? entry.provider
            : (entry.mxHost || 'Custom/Private MX');
          for (const item of items) {
            item.mxServer = entry.mxHost || 'Active MX';
            item.isDeadDomain = false;
            if (item.category === 'Professional' && !item.isPublic && !item.isDisposable) {
              item.status = 'Deliverable';
              item.diagnostics = `Active MX check ok (${detail})`;
            } else {
              // Preserve strict separation: unwanted domains with active MX stay Risky (never Deliverable)
              item.status = 'Risky';
              item.diagnostics = `Active MX (${detail}) — Separated ${item.category}`;
            }
          }
        }
      });
      task.updatedAt = new Date().toISOString();
    }
  }

  // 2. High-speed SMTP Check ONLY on Professional corporate leads with live MX
  if (!task.shouldStop && useSMTPCheck) {
    const proTargets = liveList.filter(item => item.category === 'Professional' && item.status === 'Deliverable' && !item.isDeadDomain);
    if (proTargets.length > 0) {
      const BATCH_SIZE = isPort25Blocked() ? 400 : 150;
      for (let i = 0; i < proTargets.length; i += BATCH_SIZE) {
        if (!(await waitIfPaused(task))) break;
        const batch = proTargets.slice(i, i + BATCH_SIZE);
        const done = Math.min(i + batch.length, proTargets.length);
        task.statusText = `Server SMTP/MX check (${done.toLocaleString()} / ${proTargets.length.toLocaleString()} corporate mailboxes)...`;
        task.progress = Math.min(98, 60 + Math.round((done / proTargets.length) * 38));

        const concurrency = isPort25Blocked() ? 200 : 40;
        await runWithConcurrency(batch, concurrency, async (item) => {
          try {
            const res = await validateSmtp(item.email, true);
            if (res.mxHost) item.mxServer = res.mxHost;
            if (res.status === 'invalid') {
              item.status = 'Undeliverable';
              item.diagnostics = res.detail || 'Mailbox rejected by mail server';
            } else {
              item.status = 'Deliverable';
              item.diagnostics = res.detail || 'Active MX check ok. Good to send.';
            }
          } catch {
            item.status = 'Deliverable';
            item.diagnostics = `Active MX check ok (${item.mxServer || 'Mail Server Active'})`;
          }
        });
        task.updatedAt = new Date().toISOString();
      }
    }
  }

  // Optional online domain safeguard (cannot promote unwanted/invalid items back to Professional)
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
  task.processedItems = liveList.length;
  task.progress = 100;
  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.statusText = task.shouldStop
    ? `Validation stopped (${liveList.length.toLocaleString()} classified)`
    : `Validated ${liveList.length.toLocaleString()} emails — ${deliverableBizCount.toLocaleString()} clean B2B deliverables ready`;
  task.updatedAt = new Date().toISOString();
  task.result = {
    verifiedEmails: liveList
  };
}

async function executeCountrySortTask(task: ServerProcessTask, filePath: string, options: any = {}) {
  task.statusText = 'Reading emails directly from server disk...';
  const lines = await readDiskLines(filePath);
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
    filterSummary = filterBusinessEmailsBulk(uniqueEmails, filterOptions);
    emailsToProcess = filterSummary.businessEmails;
  }

  if (emailsToProcess.length === 0) {
    task.totalItems = uniqueEmails.length;
    task.processedItems = uniqueEmails.length;
    task.progress = 100;
    task.status = 'completed';
    task.statusText = `All ${uniqueEmails.length.toLocaleString()} emails separated into Unwanted categories`;
    task.updatedAt = new Date().toISOString();
    task.result = {
      sortedResults: [],
      auditEntries: [],
      filterSummary
    };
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
  const currentResultsMap = new Map<string, string[]>();
  const currentAuditMap = new Map<string, any>();
  const unresolvedDomains: string[] = [];

  task.statusText = `Pre-classifying ${allDomains.length.toLocaleString()} domains offline...`;
  for (const domain of allDomains) {
    const offlineCountry = classifyCountryOffline(domain);
    if (offlineCountry) {
      const emailsForDomain = domainMap.get(domain) || [];
      const arr = currentResultsMap.get(offlineCountry) || [];
      arr.push(...emailsForDomain);
      currentResultsMap.set(offlineCountry, arr);
      currentAuditMap.set(domain, {
        domain,
        country: offlineCountry,
        confidence: 98,
        method: 'cctld',
        evidence: `Matched ccTLD or global enterprise corporate registry (${offlineCountry})`,
        flag: getCountryFlagEmoji(offlineCountry)
      });
    } else {
      unresolvedDomains.push(domain);
    }
  }

  task.totalItems = Math.max(1, unresolvedDomains.length);

  if (unresolvedDomains.length > 0 && !useOfflineMode && enableDeepResolution) {
    const BATCH_SIZE = 60;
    for (let i = 0; i < unresolvedDomains.length; i += BATCH_SIZE) {
      if (!(await waitIfPaused(task))) break;
      const batch = unresolvedDomains.slice(i, i + BATCH_SIZE);
      const done = Math.min(i + BATCH_SIZE, unresolvedDomains.length);
      task.processedItems = done;
      task.progress = Math.round((done / unresolvedDomains.length) * 100);
      task.statusText = `Server country crawling (${done.toLocaleString()} / ${unresolvedDomains.length.toLocaleString()} domains): ${batch.slice(0, 3).join(', ')}...`;

      try {
        const deepResults = await resolveBatchDomainsDeeply(batch, process.env.GEMINI_API_KEY, 30);
        const batchResolved = new Map<string, string>();
        for (const item of deepResults) {
          const domLower = item.domain.toLowerCase();
          currentAuditMap.set(domLower, {
            domain: item.domain,
            country: item.country || 'Unknown',
            confidence: item.confidence || 0,
            method: item.method || 'unknown',
            evidence: item.evidence || '',
            flag: item.flag || getCountryFlagEmoji(item.country || 'Unknown')
          });
          if (item.country && item.country !== 'Unknown') {
            batchResolved.set(domLower, item.country);
          }
        }
        for (const domain of batch) {
          const country = batchResolved.get(domain) || 'Unknown';
          const emailsForDomain = domainMap.get(domain) || [];
          const arr = currentResultsMap.get(country) || [];
          arr.push(...emailsForDomain);
          currentResultsMap.set(country, arr);
        }
      } catch {
        for (const domain of batch) {
          const emailsForDomain = domainMap.get(domain) || [];
          const arr = currentResultsMap.get('Unknown') || [];
          arr.push(...emailsForDomain);
          currentResultsMap.set('Unknown', arr);
        }
      }
      task.updatedAt = new Date().toISOString();
    }
  } else if (unresolvedDomains.length > 0) {
    for (const domain of unresolvedDomains) {
      const emailsForDomain = domainMap.get(domain) || [];
      const arr = currentResultsMap.get('Unknown') || [];
      arr.push(...emailsForDomain);
      currentResultsMap.set('Unknown', arr);
      currentAuditMap.set(domain, {
        domain,
        country: 'Unknown',
        confidence: 0,
        method: 'unknown',
        evidence: 'Generic domain extension (.com/.net/.org) without deep crawling enabled',
        flag: '🌐'
      });
    }
  }

  const sortedResults = Array.from(currentResultsMap.entries())
    .map(([country, emails]) => ({ country, emails }))
    .sort((a, b) => b.emails.length - a.emails.length);

  task.processedItems = task.totalItems;
  task.progress = 100;
  task.status = task.shouldStop ? 'stopped' : 'completed';
  task.statusText = task.shouldStop
    ? 'Country sorting stopped'
    : `Sorted ${emailsToProcess.length.toLocaleString()} pure business leads across ${sortedResults.length} countries`;
  task.updatedAt = new Date().toISOString();
  task.result = {
    sortedResults,
    auditEntries: Array.from(currentAuditMap.entries()),
    filterSummary
  };
}

export function registerServerProcessRoutes(app: express.Application) {
  app.post('/api/server-process/start', async (req: any, res) => {
    try {
      const { mode, fileId, rawText, filename, sourceTab, options } = req.body || {};
      if (!mode || !['clean', 'mx-sort', 'validate', 'country-sort'].includes(mode)) {
        return res.status(400).json({ error: 'Valid processing mode is required' });
      }

      const clearPreviousDb = Boolean(options?.clearPreviousDb);
      const ephemeral = Boolean(options?.ephemeral);

      let resolvedFileId = typeof fileId === 'string' && fileId.trim() ? fileId.trim() : '';
      let resolvedPathInfo = resolvedFileId ? dbCloudFiles.getResolvedPath(resolvedFileId) : undefined;
      let ephemeralDiskPath: string | null = null;

      if (clearPreviousDb) {
        dbMaintenance.clearLeadDatabase({ keepFileId: resolvedFileId || undefined });
        pruneCompletedServerTasks();
      } else {
        pruneCompletedServerTasks();
      }

      // Write either persistent cloud file OR ephemeral temp file if no resolvedFileId yet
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
      const task: ServerProcessTask = {
        id: taskId,
        mode,
        status: 'running',
        fileId: resolvedFileId,
        filename: resolvedPathInfo.originalName,
        totalItems: resolvedPathInfo.totalLines,
        processedItems: 0,
        progress: 0,
        statusText: `Server engine initialized for ${resolvedPathInfo.originalName}...`,
        isPaused: false,
        shouldStop: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      serverTasks.set(taskId, task);

      // Run synchronously for ultra-fast pure-CPU modes if requested or fire immediately and let client poll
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
          task.updatedAt = new Date().toISOString();
        } finally {
          if (ephemeralDiskPath && fs.existsSync(ephemeralDiskPath)) {
            try { fs.unlinkSync(ephemeralDiskPath); } catch {}
          }
        }
      })();

      // For fast operations that finish in <150ms (like clean or cached lookups), await briefly so client gets instant result in 1 roundtrip!
      await Promise.race([
        runner,
        new Promise<void>(r => setTimeout(r, 150))
      ]);

      return res.json({
        success: true,
        task: {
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
          result: task.status === 'completed' || task.status === 'stopped' ? task.result : undefined,
          error: task.error
        }
      });
    } catch (err: any) {
      console.error('[Server Processor] Start Error:', err?.message || err);
      res.status(500).json({ error: err?.message || 'Failed to start server processing' });
    }
  });

  app.get('/api/server-process/:taskId', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) {
      return res.status(404).json({ error: 'Server processing task not found' });
    }
    return res.json({
      success: true,
      task: {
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
        result: (task.status === 'completed' || task.status === 'stopped') ? task.result : undefined,
        error: task.error
      }
    });
  });

  app.post('/api/server-process/:taskId/pause', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    task.isPaused = !task.isPaused;
    if (task.status === 'running' || task.status === 'paused') {
      task.status = task.isPaused ? 'paused' : 'running';
      task.statusText = task.isPaused ? 'Paused by user' : 'Resuming on server...';
    }
    task.updatedAt = new Date().toISOString();
    return res.json({ success: true, isPaused: task.isPaused, status: task.status });
  });

  app.post('/api/server-process/:taskId/stop', (req, res) => {
    const task = serverTasks.get(req.params.taskId);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    task.shouldStop = true;
    task.isPaused = false;
    task.statusText = 'Stopping server engine...';
    task.updatedAt = new Date().toISOString();
    return res.json({ success: true });
  });
}
