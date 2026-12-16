import type { EmailAttachment, SmtpRelay } from '../types';
import type { NameOrderMode } from './nameParser';

export type { NameOrderMode };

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

export interface CampaignHeaderSettings {
  senderName: string;
  fromEmail: string;
  replyTo: string;
  organization: string;
  listUnsubscribe: string;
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
  cloudFileId: string;
  cloudFileName: string;
  skipRoleBased: boolean;
  skipFreeProviders: boolean;
  skipDeadDomains?: boolean;
  excludePreviouslySent?: boolean;
  excludeCustomList?: boolean;
  customExcludedEmails?: string[];
  nameOrder?: NameOrderMode;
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
  autoTranslate: boolean;
  translations: Record<string, LanguageTranslationEntry>;
  languagesDetected: number;
  languagesTranslated: number;
  dispatchMode: DispatchMode;
  rotationStrategy?: RotationStrategy;
  delayMs: number;
  dailyLimit: number;
  autoStartSend: boolean;
  relays: SafeRelayMeta[];
  hasRelayCredentialsInMemory?: boolean;
  totalRawLines: number;
  totalRecipients: number;
  processedLines: number;
  duplicatesSkipped: number;
  invalidSkipped: number;
  deadDomainsSkipped?: number;
  botsSkipped?: number;
  previouslySentSkipped?: number;
  customExcludedSkipped?: number;
  filteredSkipped: number;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  dailyDate: string;
  dailySentToday: number;
  cursorIndex: number;
  currentEmail?: string;
  currentLanguage?: string;
  processPercent: number;
  sendPercent: number;
  ratePerMin: number;
  etaSeconds: number | null;
  startedAt?: string;
  sendStartedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
  feedSeq: number;
  liveFeed: CampaignFeedItem[];
}

export interface RecipientPreviewResponse {
  success: boolean;
  recipient: CloudRecipientRecord;
  bodyMode: 'plain' | 'html';
  subject: string;
  text?: string;
  html?: string;
  assignedLanguage: string;
  translated: boolean;
  note?: string;
  original?: {
    subject: string;
    text?: string;
    html?: string;
    assignedLanguage: string;
  };
}

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  try {
    const token = localStorage.getItem('smile_auth_token');
    if (token) headers['Authorization'] = `Bearer ${token}`;
  } catch {
    // ignore
  }
  return headers;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: getAuthHeaders({
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.success === false) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function listSmtpCampaigns(): Promise<SmtpCampaignMeta[]> {
  const data = await requestJson<{ success: true; campaigns: SmtpCampaignMeta[] }>('/api/smtp-campaigns');
  return data.campaigns || [];
}

export async function getSmtpCampaign(id: string): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}`
  );
  return data.campaign;
}

export interface CreateCampaignInput {
  name?: string;
  cloudFileId?: string;
  cloudFileName?: string;
  inlineText?: string;
  subject: string;
  body: string;
  bodyMode: 'plain' | 'html';
  autoTranslate: boolean;
  skipRoleBased: boolean;
  skipFreeProviders: boolean;
  skipDeadDomains?: boolean;
  excludePreviouslySent?: boolean;
  excludeCustomList?: boolean;
  customExcludedEmails?: string[];
  customExclusionText?: string;
  nameOrder?: NameOrderMode;
  headers: CampaignHeaderSettings;
  attachments?: EmailAttachment[];
  dispatchMode: DispatchMode;
  rotationStrategy?: RotationStrategy;
  delayMs: number;
  dailyLimit: number;
  autoStartSend: boolean;
  relays: SmtpRelay[];
  startProcessing?: boolean;
}

export async function createSmtpCampaign(input: CreateCampaignInput): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>('/api/smtp-campaigns/create', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.campaign;
}

export async function processSmtpCampaign(
  id: string,
  patch?: Partial<
    Pick<
      CreateCampaignInput,
      | 'subject'
      | 'body'
      | 'bodyMode'
      | 'autoTranslate'
      | 'excludePreviouslySent'
      | 'excludeCustomList'
      | 'customExcludedEmails'
      | 'customExclusionText'
      | 'nameOrder'
      | 'autoStartSend'
      | 'dispatchMode'
      | 'rotationStrategy'
      | 'delayMs'
      | 'dailyLimit'
      | 'relays'
      | 'headers'
    >
  >
): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/process`,
    { method: 'POST', body: JSON.stringify(patch || {}) }
  );
  return data.campaign;
}

export async function startSmtpCampaign(
  id: string,
  options?: {
    relays?: SmtpRelay[];
    dispatchMode?: DispatchMode;
    rotationStrategy?: RotationStrategy;
    delayMs?: number;
    dailyLimit?: number;
    headers?: CampaignHeaderSettings;
  }
): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/start`,
    { method: 'POST', body: JSON.stringify(options || {}) }
  );
  return data.campaign;
}

export async function pauseSmtpCampaign(id: string): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/pause`,
    { method: 'POST' }
  );
  return data.campaign;
}

export async function stopSmtpCampaign(id: string): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/stop`,
    { method: 'POST' }
  );
  return data.campaign;
}

export async function retryFailedRecipients(
  id: string,
  options?: { relays?: SmtpRelay[]; autoStart?: boolean }
): Promise<{ resetCount: number; campaign: SmtpCampaignMeta }> {
  return requestJson<{ success: true; resetCount: number; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/retry-failed`,
    { method: 'POST', body: JSON.stringify(options || {}) }
  );
}

export async function updateCampaignTranslation(
  id: string,
  language: string,
  subject: string,
  body: string
): Promise<SmtpCampaignMeta> {
  const data = await requestJson<{ success: true; campaign: SmtpCampaignMeta }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/translations`,
    { method: 'PUT', body: JSON.stringify({ language, subject, body }) }
  );
  return data.campaign;
}

export async function fetchCampaignRecipients(
  id: string,
  params: { page?: number; pageSize?: number; status?: string; language?: string; search?: string }
): Promise<{
  items: CloudRecipientRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const qs = new URLSearchParams();
  if (params.page) qs.set('page', String(params.page));
  if (params.pageSize) qs.set('pageSize', String(params.pageSize));
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.language && params.language !== 'all') qs.set('language', params.language);
  if (params.search) qs.set('search', params.search);
  return requestJson(`/api/smtp-campaigns/${encodeURIComponent(id)}/recipients?${qs.toString()}`);
}

export async function fetchRecipientPreview(
  id: string,
  idx: number,
  translate = false
): Promise<RecipientPreviewResponse> {
  const qs = translate ? '?translate=true' : '';
  return requestJson<RecipientPreviewResponse>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}/recipients/${idx}/preview${qs}`
  );
}

export async function fetchCloudFileLeadsPreview(
  fileId: string,
  params?: {
    limit?: number;
    nameOrder?: NameOrderMode;
    skipRoleBased?: boolean;
    skipFreeProviders?: boolean;
    skipDeadDomains?: boolean;
    excludePreviouslySent?: boolean;
    excludeCustomList?: boolean;
    customExcludedEmails?: string[];
  }
): Promise<{
  leads: CloudRecipientRecord[];
  totalLines: number;
  truncated: boolean;
  removedSummary?: {
    bots: number;
    invalid: number;
    deadDomains: number;
    duplicates: number;
    previouslySent?: number;
    customExcluded?: number;
  };
}> {
  const hasCustomEmails = Boolean(params?.excludeCustomList && params?.customExcludedEmails?.length);
  if (hasCustomEmails) {
    return requestJson(`/api/cloud-files/${encodeURIComponent(fileId)}/leads-preview`, {
      method: 'POST',
      body: JSON.stringify({
        limit: params?.limit,
        nameOrder: params?.nameOrder,
        skipRoleBased: params?.skipRoleBased,
        skipFreeProviders: params?.skipFreeProviders,
        skipDeadDomains: params?.skipDeadDomains,
        excludePreviouslySent: params?.excludePreviouslySent,
        excludeCustomList: true,
        customExcludedEmails: params?.customExcludedEmails || [],
      }),
    });
  }
  const qs = new URLSearchParams();
  if (params?.limit) qs.set('limit', String(params.limit));
  if (params?.nameOrder) qs.set('nameOrder', params.nameOrder);
  if (params?.skipRoleBased) qs.set('skipRoleBased', 'true');
  if (params?.skipFreeProviders) qs.set('skipFreeProviders', 'true');
  if (params?.skipDeadDomains === false) qs.set('skipDeadDomains', 'false');
  if (params?.excludePreviouslySent === true) qs.set('excludePreviouslySent', 'true');
  else if (params?.excludePreviouslySent === false) qs.set('excludePreviouslySent', 'false');
  const query = qs.toString();
  return requestJson(`/api/cloud-files/${encodeURIComponent(fileId)}/leads-preview${query ? `?${query}` : ''}`);
}

export async function previewLeadTranslation(input: {
  subject: string;
  body: string;
  bodyMode: 'plain' | 'html';
  targetLanguage?: string;
  translate?: boolean;
  recipient: Partial<CloudRecipientRecord> & { email: string };
  headers?: CampaignHeaderSettings;
}): Promise<RecipientPreviewResponse> {
  return requestJson<RecipientPreviewResponse>('/api/smtp/preview-lead-translation', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function downloadCampaignReportCsv(id: string, status: 'all' | 'sent' | 'failed' = 'all', name?: string): Promise<void> {
  const qs = status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
  const res = await fetch(`/api/smtp-campaigns/${encodeURIComponent(id)}/export${qs}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const slug = (name || id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  a.download = `${slug}${status !== 'all' ? `_${status}` : ''}_report.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export async function deleteSmtpCampaign(
  id: string,
  deleteSourceFile: boolean = false
): Promise<{ deletedCloudFile: boolean }> {
  const qs = deleteSourceFile ? '?deleteFile=true' : '';
  const res = await requestJson<{ success: true; deletedCloudFile?: boolean }>(
    `/api/smtp-campaigns/${encodeURIComponent(id)}${qs}`,
    { method: 'DELETE' }
  );
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('smile-storage-updated'));
  }
  return { deletedCloudFile: Boolean(res.deletedCloudFile) };
}

/**
 * Lightweight live polling / SSE subscription helper.
 * Uses authenticated polling when a Bearer token is present (EventSource cannot send custom auth headers)
 * and SSE when running in guest mode, guaranteeing real-time updates without missed frames.
 */
export function subscribeToSmtpCampaign(
  id: string,
  onUpdate: (campaign: SmtpCampaignMeta) => void
): () => void {
  let closed = false;
  let es: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const hasToken = (() => {
    try {
      return Boolean(localStorage.getItem('smile_auth_token'));
    } catch {
      return false;
    }
  })();

  const startPolling = (intervalMs: number) => {
    if (pollTimer || closed) return;
    pollTimer = setInterval(async () => {
      if (closed) return;
      try {
        const snap = await getSmtpCampaign(id);
        if (!closed) onUpdate(snap);
      } catch {
        // transient network hiccup
      }
    }, intervalMs);
  };

  if (!hasToken && typeof EventSource !== 'undefined') {
    try {
      es = new EventSource(`/api/smtp-campaigns/${encodeURIComponent(id)}/stream`);
      es.onmessage = (evt) => {
        if (closed) return;
        try {
          const parsed = JSON.parse(evt.data) as SmtpCampaignMeta;
          onUpdate(parsed);
        } catch {
          // ignore malformed frame
        }
      };
      es.onerror = () => {
        if (es) {
          es.close();
          es = null;
        }
        startPolling(900);
      };
    } catch {
      startPolling(900);
    }
  } else {
    void getSmtpCampaign(id).then((snap) => {
      if (!closed) onUpdate(snap);
    }).catch(() => {});
    startPolling(800);
  }

  return () => {
    closed = true;
    if (es) {
      es.close();
      es = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

export interface SentExclusionRecord {
  email: string;
  lastSentAt: string;
  campaignId?: string;
  campaignName?: string;
  sendCount: number;
}

export async function fetchSentExclusions(
  search = '',
  limit = 200
): Promise<{ total: number; items: SentExclusionRecord[]; persistAcrossRestarts: boolean }> {
  const qs = new URLSearchParams();
  if (search.trim()) qs.set('search', search.trim());
  qs.set('limit', String(limit));
  const data = await requestJson<{
    success: true;
    total: number;
    items: SentExclusionRecord[];
    persistAcrossRestarts?: boolean;
  }>(`/api/smtp-exclusions?${qs.toString()}`);
  return {
    total: data.total || 0,
    items: data.items || [],
    persistAcrossRestarts: Boolean(data.persistAcrossRestarts),
  };
}

export async function updateExclusionSettings(persistAcrossRestarts: boolean): Promise<{ persistAcrossRestarts: boolean }> {
  const data = await requestJson<{ success: true; persistAcrossRestarts: boolean }>('/api/smtp-exclusions/settings', {
    method: 'PUT',
    body: JSON.stringify({ persistAcrossRestarts }),
  });
  return { persistAcrossRestarts: Boolean(data.persistAcrossRestarts) };
}

export async function addSentExclusions(emails: string[]): Promise<{ added: number; total: number }> {
  const data = await requestJson<{ success: true; added: number; total: number }>('/api/smtp-exclusions/add', {
    method: 'POST',
    body: JSON.stringify({ emails }),
  });
  return { added: data.added || 0, total: data.total || 0 };
}

export async function removeSentExclusion(email: string): Promise<{ removed: boolean; total: number }> {
  const data = await requestJson<{ success: true; removed: boolean; total: number }>(
    `/api/smtp-exclusions/${encodeURIComponent(email)}`,
    { method: 'DELETE' }
  );
  return { removed: Boolean(data.removed), total: data.total || 0 };
}

export async function clearSentExclusions(): Promise<{ cleared: number }> {
  const data = await requestJson<{ success: true; cleared: number }>('/api/smtp-exclusions', {
    method: 'DELETE',
  });
  return { cleared: data.cleared || 0 };
}

