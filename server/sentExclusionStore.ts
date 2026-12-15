import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DATA_DIR = path.join(process.cwd(), 'data');
const DB_DIR = path.join(DATA_DIR, 'db');
const EXCLUSIONS_FILE = path.join(DB_DIR, 'sent_exclusions.json');
const EXCLUSIONS_CONFIG_FILE = path.join(DB_DIR, 'sent_exclusions_config.json');

export interface SentExclusionRecord {
  email: string;
  lastSentAt: string;
  campaignId?: string;
  campaignName?: string;
  sendCount: number;
}

export interface ExclusionSettings {
  persistAcrossRestarts: boolean;
}

const exclusionMap = new Map<string, SentExclusionRecord>();
let loaded = false;
let settingsLoaded = false;
let exclusionSettings: ExclusionSettings = { persistAcrossRestarts: false };

function ensureSettingsLoaded(): void {
  if (settingsLoaded) return;
  settingsLoaded = true;
  try {
    if (!fs.existsSync(EXCLUSIONS_CONFIG_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(EXCLUSIONS_CONFIG_FILE, 'utf-8'));
    if (raw && typeof raw.persistAcrossRestarts === 'boolean') {
      exclusionSettings = { persistAcrossRestarts: raw.persistAcrossRestarts };
    }
  } catch {
    // Use default settings
  }
}

export function getExclusionSettings(): ExclusionSettings {
  ensureSettingsLoaded();
  return { ...exclusionSettings };
}

export function setExclusionSettings(patch: Partial<ExclusionSettings>): ExclusionSettings {
  ensureSettingsLoaded();
  ensureLoaded();
  if (typeof patch.persistAcrossRestarts === 'boolean') {
    exclusionSettings.persistAcrossRestarts = patch.persistAcrossRestarts;
  }
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    const tmp = `${EXCLUSIONS_CONFIG_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(exclusionSettings), 'utf-8');
    fs.renameSync(tmp, EXCLUSIONS_CONFIG_FILE);
  } catch {
    // Non-fatal config write error
  }
  if (exclusionSettings.persistAcrossRestarts) {
    persistExclusions();
  } else {
    try {
      if (fs.existsSync(EXCLUSIONS_FILE)) fs.unlinkSync(EXCLUSIONS_FILE);
    } catch {
      // ignore
    }
  }
  return { ...exclusionSettings };
}

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  ensureSettingsLoaded();
  if (!exclusionSettings.persistAcrossRestarts) {
    // Session-only mode: start with an empty list on fresh server start/refresh
    try {
      if (fs.existsSync(EXCLUSIONS_FILE)) fs.unlinkSync(EXCLUSIONS_FILE);
    } catch {
      // ignore
    }
    return;
  }
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    if (!fs.existsSync(EXCLUSIONS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(EXCLUSIONS_FILE, 'utf-8'));
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (item && typeof item.email === 'string') {
          const em = item.email.toLowerCase().trim();
          if (em.includes('@')) {
            exclusionMap.set(em, {
              email: em,
              lastSentAt: typeof item.lastSentAt === 'string' ? item.lastSentAt : new Date().toISOString(),
              campaignId: typeof item.campaignId === 'string' ? item.campaignId : undefined,
              campaignName: typeof item.campaignName === 'string' ? item.campaignName : undefined,
              sendCount: Math.max(1, Number(item.sendCount) || 1),
            });
          }
        }
      }
    }
  } catch {
    // Start fresh if file unreadable
  }
}

function persistExclusions(): void {
  ensureSettingsLoaded();
  if (!exclusionSettings.persistAcrossRestarts) return;
  try {
    if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
    const tmp = `${EXCLUSIONS_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Array.from(exclusionMap.values())), 'utf-8');
    fs.renameSync(tmp, EXCLUSIONS_FILE);
  } catch {
    // Non-fatal persistence error
  }
}

export function recordSentRecipient(email: string, campaignId?: string, campaignName?: string): void {
  ensureLoaded();
  const clean = String(email || '').toLowerCase().trim();
  if (!clean || !clean.includes('@')) return;
  const existing = exclusionMap.get(clean);
  exclusionMap.set(clean, {
    email: clean,
    lastSentAt: new Date().toISOString(),
    campaignId: campaignId || existing?.campaignId,
    campaignName: campaignName || existing?.campaignName,
    sendCount: (existing?.sendCount || 0) + 1,
  });
  persistExclusions();
}

export function addManualExclusions(emails: string[], campaignName = 'Manual Exclusion'): number {
  ensureLoaded();
  let added = 0;
  const now = new Date().toISOString();
  for (const raw of emails) {
    const clean = String(raw || '').toLowerCase().trim();
    if (!clean || !clean.includes('@')) continue;
    if (!exclusionMap.has(clean)) {
      added++;
      exclusionMap.set(clean, {
        email: clean,
        lastSentAt: now,
        campaignName,
        sendCount: 1,
      });
    }
  }
  if (added > 0) persistExclusions();
  return added;
}

export function isEmailPreviouslySent(email: string): boolean {
  ensureLoaded();
  return exclusionMap.has(String(email || '').toLowerCase().trim());
}

export function getExcludedEmailsSet(): Set<string> {
  ensureLoaded();
  return new Set(exclusionMap.keys());
}

export function getExcludedCount(): number {
  ensureLoaded();
  return exclusionMap.size;
}

export function listExcludedRecipients(options?: {
  search?: string;
  limit?: number;
}): { total: number; items: SentExclusionRecord[] } {
  ensureLoaded();
  const q = (options?.search || '').toLowerCase().trim();
  const limit = Math.max(1, Math.min(500, options?.limit || 200));

  let items = Array.from(exclusionMap.values());
  if (q) {
    items = items.filter(
      (r) =>
        r.email.includes(q) ||
        (r.campaignName || '').toLowerCase().includes(q)
    );
  }
  items.sort((a, b) => (b.lastSentAt || '').localeCompare(a.lastSentAt || ''));

  return {
    total: exclusionMap.size,
    items: items.slice(0, limit),
  };
}

export function removeExcludedRecipient(email: string): boolean {
  ensureLoaded();
  const clean = String(email || '').toLowerCase().trim();
  const deleted = exclusionMap.delete(clean);
  if (deleted) persistExclusions();
  return deleted;
}

export function clearAllExcludedRecipients(): number {
  ensureLoaded();
  const prev = exclusionMap.size;
  exclusionMap.clear();
  persistExclusions();
  return prev;
}
