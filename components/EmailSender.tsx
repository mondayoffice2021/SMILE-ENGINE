import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Send,
  Upload,
  FileText,
  Cloud,
  Check,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Server,
  Play,
  Pause,
  Square,
  RotateCcw,
  Download,
  Trash2,
  Eye,
  EyeOff,
  Languages,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Search,
  Paperclip,
  Plus,
  Edit2,
  X,
  RefreshCw,
  History,
  Loader2,
  Mail,
  Image as ImageIcon,
  Share2,
  Copy,
  ExternalLink,
  ShieldCheck,
  Lock,
  Archive,
} from 'lucide-react';
import type { ExtractedEmail, SmtpRelay, EmailAttachment, TransferredLeadBatch } from '../types';
import type { UserProfile } from '../services/serverApiClient';
import {
  SMTP_PRESETS,
  EMAIL_TEMPLATES,
  substituteTemplateVariables,
} from '../services/emailDeliverabilityService';
import { evaluateGMergeTemplate } from '../services/gmergeEngine';
import {
  parseNameFromEmail,
  generateCompanyFromDomain,
  isRoleBasedEmail,
  FREE_WEBMAIL_DOMAINS_SET,
} from '../services/nameParser';
import { extractNormalizedEmailsFromText } from '../services/emailSanitizer';
import { detectCountryAndLanguage } from '../services/countryLanguageDetector';
import { classifyCountryOffline } from '../services/offlineClassifier';
import { validateEmailForOutreach } from '../services/businessEmailFilter';
import { safeFetchJson, safeJsonParse } from '../services/safeFetch';
import {
  uploadToCloudFiles,
  uploadTextToCloudFiles,
  listCloudFiles,
  mergeCloudFiles,
  deleteCloudFile,
  deleteAllCloudFiles,
  type CloudFileRecord,
} from '../services/cloudFilesClient';
import {
  listSmtpCampaigns,
  createSmtpCampaign,
  processSmtpCampaign,
  startSmtpCampaign,
  pauseSmtpCampaign,
  stopSmtpCampaign,
  retryFailedRecipients,
  updateCampaignTranslation,
  fetchCampaignRecipients,
  fetchRecipientPreview,
  fetchCloudFileLeadsPreview,
  previewLeadTranslation,
  downloadCampaignReportCsv,
  deleteSmtpCampaign,
  subscribeToSmtpCampaign,
  fetchSentExclusions,
  addSentExclusions,
  removeSentExclusion,
  clearSentExclusions,
  updateExclusionSettings,
  type SmtpCampaignMeta,
  type CloudRecipientRecord,
  type LanguageTranslationEntry,
  type RecipientPreviewResponse,
  type CampaignHeaderSettings,
  type DispatchMode,
  type NameOrderMode,
  type RotationStrategy,
  type SentExclusionRecord,
} from '../services/smtpCampaignClient';
import {
  listSharedFiles,
  uploadSharedFile,
  deleteSharedFile,
  type SharedFileItem,
} from '../services/fileShareClient';
import { BulkSmtpModal } from './BulkSmtpModal';
import { useActiveWakeLock } from '../hooks/useWakeLock';

interface EmailSenderProps {
  showToast: (msg: string) => void;
  extractedLeads?: ExtractedEmail[];
  transferredBatches?: TransferredLeadBatch[];
  onRemoveTransferredBatch?: (batchId: string) => void;
  onClearTransferredBatches?: () => void;
  currentUser?: UserProfile | null;
  onOpenAuth?: () => void;
  onNavigateToServerJobs?: () => void;
}

type StepKey = 'recipients' | 'message' | 'smtp' | 'send';
type SourceMode = 'upload' | 'cloud' | 'paste';
type MergeSyntaxMode = 'gmerge' | 'curly';

const DEFAULT_DAILY_LIMIT = 50000;

const GMERGE_SHORTCODES = [
  { token: '[[-Email-]]', label: '[[-Email-]]', hint: 'Recipient email address' },
  { token: '[[-Domain-]]', label: '[[-Domain-]]', hint: 'Email domain (e.g. nordic-tools.de)' },
  { token: '[[-User-]]', label: '[[-User-]]', hint: 'Email username before @' },
  { token: '[[-Name-]]', label: '[[-Name-]]', hint: 'Arranged full name' },
  { token: '[[-FirstName-]]', label: '[[-FirstName-]]', hint: 'First name or initial' },
  { token: '[[-LastName-]]', label: '[[-LastName-]]', hint: 'Last name / surname' },
  { token: '[[-Company-]]', label: '[[-Company-]]', hint: 'Company name (auto-generated from domain)' },
  { token: '[[-Country-]]', label: '[[-Country-]]', hint: 'Detected country' },
  { token: '[[-Phone-]]', label: '[[-Phone-]]', hint: 'Phone number (from CSV)' },
  { token: '[[-FirstName-:Partner]]', label: '[[-FirstName-:Partner]]', hint: 'First name with fallback when missing' },
];

const CURLY_SHORTCODES = [
  { token: '{{email}}', label: '{{email}}', hint: 'Recipient email address' },
  { token: '{{name}}', label: '{{name}}', hint: 'Arranged full name' },
  { token: '{{first_name}}', label: '{{first_name}}', hint: 'First name or initial' },
  { token: '{{last_name}}', label: '{{last_name}}', hint: 'Last name / surname' },
  { token: '{{company}}', label: '{{company}}', hint: 'Company name (auto-generated from domain)' },
  { token: '{{country}}', label: '{{country}}', hint: 'Detected country' },
  { token: '{{sender_name}}', label: '{{sender_name}}', hint: 'Your sender name' },
  { token: '{{sender_organization}}', label: '{{sender_organization}}', hint: 'Your organization' },
];

const SAMPLE_PREVIEW_PROFILES = [
  { email: 'schmidt.anna@nordic-tools.de', country: 'Germany', language: 'German', phone: '+49 40 555 0192' },
  { email: 'anna.schmidt@nordic-tools.de', country: 'Germany', language: 'German', phone: '+49 40 555 0192' },
  { email: 'j.smith@acmegmbh.co.uk', country: 'United Kingdom', language: 'English', phone: '+44 20 7946 0958' },
  { email: 'info@gmail.com', country: 'International', language: 'English', phone: '' },
];

const DELAY_PRESETS = [
  { ms: 100, label: '100 ms', rate: '~36k/hr' },
  { ms: 250, label: '250 ms', rate: '~14k/hr' },
  { ms: 500, label: '500 ms', rate: '~7.2k/hr' },
  { ms: 1000, label: '1 s', rate: '~3.6k/hr' },
  { ms: 3000, label: '3 s', rate: '~1.2k/hr' },
];

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function phaseLabel(status: SmtpCampaignMeta['status']): { text: string; tone: string } {
  switch (status) {
    case 'processing':
      return { text: 'Processing in cloud', tone: 'text-sky-400' };
    case 'translating':
      return { text: 'Translating languages', tone: 'text-sky-400' };
    case 'ready':
      return { text: 'Ready to send', tone: 'text-emerald-400' };
    case 'sending':
      return { text: 'Sending one by one', tone: 'text-emerald-400' };
    case 'paused':
      return { text: 'Paused', tone: 'text-amber-400' };
    case 'completed':
      return { text: 'Completed', tone: 'text-emerald-400' };
    case 'stopped':
      return { text: 'Stopped', tone: 'text-slate-400' };
    case 'failed':
      return { text: 'Attention needed', tone: 'text-rose-400' };
    default:
      return { text: 'Queued', tone: 'text-slate-400' };
  }
}

function csvSafeCell(v: string | undefined): string {
  const s = (v || '').replace(/[\r\n]+/g, ' ').trim();
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function loadInitialRelays(): SmtpRelay[] {
  const savedPool = safeJsonParse<SmtpRelay[]>(localStorage.getItem('smtp_relays_pool_v2'), []);
  if (Array.isArray(savedPool) && savedPool.length > 0) {
    return savedPool
      .filter((r) => r && r.host && r.user)
      .map((r) => ({
        ...r,
        dailyQuota: r.dailyQuota && r.dailyQuota >= 1 ? r.dailyQuota : DEFAULT_DAILY_LIMIT,
      }));
  }
  const single = safeJsonParse<any>(localStorage.getItem('smtp_inbox_config'), null);
  if (single && single.host && single.user) {
    return [
      {
        id: 'relay_primary',
        name: single.host,
        host: single.host,
        port: Number(single.port) || 587,
        secure: Boolean(single.secure) || Number(single.port) === 465,
        user: single.user,
        pass: single.pass || '',
        dailyQuota: DEFAULT_DAILY_LIMIT,
        sentCount: 0,
        errorCount: 0,
        status: 'active',
      },
    ];
  }
  return [];
}

function loadInitialHeaders(): CampaignHeaderSettings {
  const saved = safeJsonParse<any>(localStorage.getItem('smtp_header_config'), null);
  return {
    senderName: saved?.senderName || '',
    fromEmail: saved?.fromEmail || '',
    replyTo: saved?.replyTo || '',
    organization: saved?.organization || '',
    listUnsubscribe: saved?.listUnsubscribe && !String(saved.listUnsubscribe).includes('example.com')
      ? saved.listUnsubscribe
      : '',
  };
}

export const EmailSender: React.FC<EmailSenderProps> = ({
  showToast,
  extractedLeads = [],
  transferredBatches = [],
  onRemoveTransferredBatch,
  onClearTransferredBatches,
}) => {
  // Primary 4-step workflow
  const [step, setStep] = useState<StepKey>('recipients');

  // Step 1: Recipients (Cloud-first)
  const [campaignName, setCampaignName] = useState<string>('');
  const [sourceMode, setSourceMode] = useState<SourceMode>('upload');
  const [selectedCloudFile, setSelectedCloudFile] = useState<CloudFileRecord | null>(null);
  const [cloudFiles, setCloudFiles] = useState<CloudFileRecord[]>([]);
  const [loadingCloudFiles, setLoadingCloudFiles] = useState<boolean>(false);
  const [checkedCloudFileIds, setCheckedCloudFileIds] = useState<Set<string>>(new Set());
  const [isMergingCloudFiles, setIsMergingCloudFiles] = useState<boolean>(false);
  const [activeFeedBatchFilter, setActiveFeedBatchFilter] = useState<string>('all');
  const [feedSearchQuery, setFeedSearchQuery] = useState<string>('');
  const [excludedFeedRowKeys, setExcludedFeedRowKeys] = useState<Set<string>>(new Set());
  const [showTransferredQueue, setShowTransferredQueue] = useState<boolean>(true);
  const [confirmDeleteFileId, setConfirmDeleteFileId] = useState<string | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [confirmDeleteAllFiles, setConfirmDeleteAllFiles] = useState<boolean>(false);
  const [deletingAllFiles, setDeletingAllFiles] = useState<boolean>(false);
  const [confirmDeleteSelectedFile, setConfirmDeleteSelectedFile] = useState<boolean>(false);
  const [confirmDeleteActiveCampaign, setConfirmDeleteActiveCampaign] = useState<boolean>(false);
  const [confirmDeleteCampaignId, setConfirmDeleteCampaignId] = useState<string | null>(null);
  const [confirmClearFinished, setConfirmClearFinished] = useState<boolean>(false);
  const [clearingFinished, setClearingFinished] = useState<boolean>(false);
  const [alsoDeleteSourceFile, setAlsoDeleteSourceFile] = useState<boolean>(true);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>('');
  const [pastedEnrichedCompanies, setPastedEnrichedCompanies] = useState<Record<string, string>>({});
  const [skipRoleBased, setSkipRoleBased] = useState<boolean>(false);
  const [skipFreeProviders, setSkipFreeProviders] = useState<boolean>(false);
  const [skipDeadDomains, setSkipDeadDomains] = useState<boolean>(true);
  const [excludePreviouslySent, setExcludePreviouslySent] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smtp_exclude_previously_sent') === 'true';
    } catch {
      return false;
    }
  });
  const [excludeCustomList, setExcludeCustomList] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smtp_exclude_custom_list') === 'true';
    } catch {
      return false;
    }
  });
  const [customExclusionText, setCustomExclusionText] = useState<string>(() => {
    try {
      return localStorage.getItem('smtp_custom_exclusion_text') || '';
    } catch {
      return '';
    }
  });
  const [showCustomExclusionBox, setShowCustomExclusionBox] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smtp_exclude_custom_list') === 'true' || Boolean(localStorage.getItem('smtp_custom_exclusion_text'));
    } catch {
      return false;
    }
  });
  const parsedCustomExclusionEmails = useMemo<string[]>(() => {
    if (!customExclusionText.trim()) return [];
    const unique = new Set<string>();
    for (const em of extractNormalizedEmailsFromText(customExclusionText).emails) {
      const lower = em.toLowerCase().trim();
      if (lower.includes('@')) unique.add(lower);
    }
    return Array.from(unique);
  }, [customExclusionText]);
  const customExclusionSet = useMemo<Set<string>>(
    () => new Set(parsedCustomExclusionEmails),
    [parsedCustomExclusionEmails]
  );
  const [persistExclusionsAcrossRestarts, setPersistExclusionsAcrossRestarts] = useState<boolean>(false);
  const [excludedTotalCount, setExcludedTotalCount] = useState<number>(0);
  const [exclusionsModalOpen, setExclusionsModalOpen] = useState<boolean>(false);
  const [exclusionsList, setExclusionsList] = useState<SentExclusionRecord[]>([]);
  const [loadingExclusions, setLoadingExclusions] = useState<boolean>(false);
  const [exclusionsSearch, setExclusionsSearch] = useState<string>('');
  const [manualExclusionText, setManualExclusionText] = useState<string>('');
  const [addingExclusions, setAddingExclusions] = useState<boolean>(false);
  const [confirmClearExclusions, setConfirmClearExclusions] = useState<boolean>(false);
  const [nameOrder, setNameOrder] = useState<NameOrderMode>(() => {
    const saved = localStorage.getItem('smtp_name_order');
    return saved === 'first_last' || saved === 'last_first' ? saved : 'auto';
  });
  const [savingTransferred, setSavingTransferred] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: Message & Auto-Translation
  const [subject, setSubject] = useState<string>(EMAIL_TEMPLATES[0].subject);
  const [bodyMode, setBodyMode] = useState<'plain' | 'html'>('plain');
  const [plainBody, setPlainBody] = useState<string>(EMAIL_TEMPLATES[0].content);
  const [htmlBody, setHtmlBody] = useState<string>(
    EMAIL_TEMPLATES.find((t) => t.bodyMode === 'html')?.content || ''
  );
  const [mergeSyntax, setMergeSyntax] = useState<MergeSyntaxMode>('gmerge');
  const [previewSampleIdx, setPreviewSampleIdx] = useState<number>(0);
  const [attachments, setAttachments] = useState<EmailAttachment[]>([]);
  const [encryptAttachments, setEncryptAttachments] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smtp_encrypt_attachments') === 'true';
    } catch {
      return false;
    }
  });
  const [zipAttachments, setZipAttachments] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smtp_zip_attachments') === 'true';
    } catch {
      return false;
    }
  });
  const [previewAttachmentModal, setPreviewAttachmentModal] = useState<EmailAttachment | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState<boolean>(false);
  const [sharedFiles, setSharedFiles] = useState<SharedFileItem[]>([]);
  const [loadingShares, setLoadingShares] = useState<boolean>(false);
  const [uploadingShare, setUploadingShare] = useState<boolean>(false);
  const [shareTitleInput, setShareTitleInput] = useState<string>('');
  const [shareEncryptForRecipient, setShareEncryptForRecipient] = useState<boolean>(true);
  const [shareZipIfNotZipped, setShareZipIfNotZipped] = useState<boolean>(false);
  const [copiedShareId, setCopiedShareId] = useState<string | null>(null);
  const [autoTranslate, setAutoTranslate] = useState<boolean>(() => {
    const saved = localStorage.getItem('smtp_auto_translate_enabled');
    return saved === null ? true : saved === 'true';
  });
  const [headers, setHeaders] = useState<CampaignHeaderSettings>(loadInitialHeaders);
  const [showHeaderSettings, setShowHeaderSettings] = useState<boolean>(false);
  const subjectInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastFocusedFieldRef = useRef<'subject' | 'body'>('body');
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const embeddedImageInputRef = useRef<HTMLInputElement | null>(null);
  const shareUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Step 3: SMTP Setup (50k/day ready, multi-SMTP pool)
  const [dispatchMode, setDispatchMode] = useState<DispatchMode>(() => {
    const saved = localStorage.getItem('smtp_dispatch_mode');
    return saved === 'logger' ? 'logger' : 'smtp';
  });
  const [rotationStrategy, setRotationStrategy] = useState<RotationStrategy>(() => {
    const saved = localStorage.getItem('smtp_rotation_strategy');
    return saved === 'round_robin' || saved === 'least_used' ? saved : 'quota_fill';
  });
  const [relays, setRelays] = useState<SmtpRelay[]>(loadInitialRelays);
  const [editingRelayId, setEditingRelayId] = useState<string | null>(null);
  const [relayForm, setRelayForm] = useState({
    preset: 'custom',
    host: '',
    port: 587,
    secure: false,
    user: '',
    pass: '',
    dailyQuota: DEFAULT_DAILY_LIMIT,
    fromEmail: '',
    senderName: '',
  });
  const [showRelayPass, setShowRelayPass] = useState<boolean>(false);
  const [isAutoDetecting, setIsAutoDetecting] = useState<boolean>(false);
  const [isTestingConn, setIsTestingConn] = useState<boolean>(false);
  const [testingRelayId, setTestingRelayId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [isBulkSmtpOpen, setIsBulkSmtpOpen] = useState<boolean>(false);
  const [testEmailModalOpen, setTestEmailModalOpen] = useState<boolean>(false);
  const [testRecipient, setTestRecipient] = useState<string>('');
  const [testRelaySourceId, setTestRelaySourceId] = useState<string>('__form__');
  const [testEmailResult, setTestEmailResult] = useState<{
    ok: boolean;
    message: string;
    messageId?: string;
    response?: string;
    latencyMs?: number;
  } | null>(null);
  const [sendingTestEmail, setSendingTestEmail] = useState<boolean>(false);

  // Sending pace & launch options
  const [delayMs, setDelayMs] = useState<number>(250);
  const [dailyLimit, setDailyLimit] = useState<number>(DEFAULT_DAILY_LIMIT);
  const [autoStartSend, setAutoStartSend] = useState<boolean>(true);
  const [isLaunching, setIsLaunching] = useState<boolean>(false);

  // Step 4: Live Cloud Campaign & Paginated Queue
  const [activeCampaign, setActiveCampaign] = useState<SmtpCampaignMeta | null>(null);
  const [campaigns, setCampaigns] = useState<SmtpCampaignMeta[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [loadingAction, setLoadingAction] = useState<boolean>(false);
  const [showActivityLog, setShowActivityLog] = useState<boolean>(false);

  // Paginated recipients state (max 50 rows in DOM at all times)
  const [queueItems, setQueueItems] = useState<CloudRecipientRecord[]>([]);
  const [queueTotal, setQueueTotal] = useState<number>(0);
  const [queuePage, setQueuePage] = useState<number>(1);
  const [queueTotalPages, setQueueTotalPages] = useState<number>(1);
  const [queueStatusFilter, setQueueStatusFilter] = useState<'all' | 'pending' | 'sent' | 'failed'>('all');
  const [queueLangFilter, setQueueLangFilter] = useState<string>('all');
  const [queueSearch, setQueueSearch] = useState<string>('');
  const [loadingQueue, setLoadingQueue] = useState<boolean>(false);

  // Modals: Edit Language Translation & Preview Recipient Email
  const [editingTranslation, setEditingTranslation] = useState<LanguageTranslationEntry | null>(null);
  const [editTransSubject, setEditTransSubject] = useState<string>('');
  const [editTransBody, setEditTransBody] = useState<string>('');
  const [savingTranslation, setSavingTranslation] = useState<boolean>(false);
  const [recipientPreview, setRecipientPreview] = useState<RecipientPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState<boolean>(false);
  const [translatingSingleLead, setTranslatingSingleLead] = useState<boolean>(false);
  const [previewViewMode, setPreviewViewMode] = useState<'translated' | 'original' | 'compare'>('translated');
  const [previewSourceContext, setPreviewSourceContext] = useState<'campaign' | 'uploaded' | null>(null);

  // Uploaded leads lightweight preview table state (Step 1 & Step 2)
  const [uploadedCloudLeads, setUploadedCloudLeads] = useState<CloudRecipientRecord[]>([]);
  const [uploadedCloudLeadsTruncated, setUploadedCloudLeadsTruncated] = useState<boolean>(false);
  const [cloudLeadsRemovedSummary, setCloudLeadsRemovedSummary] = useState<{
    bots: number;
    invalid: number;
    deadDomains: number;
    duplicates: number;
    previouslySent?: number;
    customExcluded?: number;
  } | null>(null);
  const [loadingCloudLeads, setLoadingCloudLeads] = useState<boolean>(false);
  const [uploadedLeadsSearch, setUploadedLeadsSearch] = useState<string>('');
  const singleLeadTranslationCacheRef = useRef<Map<string, RecipientPreviewResponse>>(new Map());

  const isRunningCampaign = Boolean(
    activeCampaign &&
    (activeCampaign.status === 'processing' ||
      activeCampaign.status === 'translating' ||
      activeCampaign.status === 'sending')
  );

  useActiveWakeLock(isRunningCampaign, 'SMTP Cloud Campaign');

  // Persist relays, headers, translate preference, and dispatch mode cleanly
  useEffect(() => {
    try {
      localStorage.setItem('smtp_relays_pool_v2', JSON.stringify(relays));
    } catch {
      // ignore quota errors
    }
  }, [relays]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_header_config', JSON.stringify(headers));
    } catch {
      // ignore
    }
  }, [headers]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_auto_translate_enabled', String(autoTranslate));
    } catch {
      // ignore
    }
  }, [autoTranslate]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_dispatch_mode', dispatchMode);
    } catch {
      // ignore
    }
  }, [dispatchMode]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_name_order', nameOrder);
    } catch {
      // ignore
    }
  }, [nameOrder]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_rotation_strategy', rotationStrategy);
    } catch {
      // ignore
    }
  }, [rotationStrategy]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_exclude_previously_sent', String(excludePreviouslySent));
    } catch {
      // ignore
    }
  }, [excludePreviouslySent]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_exclude_custom_list', String(excludeCustomList));
    } catch {
      // ignore
    }
  }, [excludeCustomList]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_custom_exclusion_text', customExclusionText);
    } catch {
      // ignore
    }
  }, [customExclusionText]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_encrypt_attachments', String(encryptAttachments));
    } catch {
      // ignore
    }
  }, [encryptAttachments]);

  useEffect(() => {
    try {
      localStorage.setItem('smtp_zip_attachments', String(zipAttachments));
    } catch {
      // ignore
    }
  }, [zipAttachments]);

  const refreshCloudFiles = useCallback(async () => {
    setLoadingCloudFiles(true);
    try {
      const files = await listCloudFiles();
      setCloudFiles(files);
    } finally {
      setLoadingCloudFiles(false);
    }
  }, []);

  const refreshCampaigns = useCallback(async () => {
    try {
      const list = await listSmtpCampaigns();
      setCampaigns(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const refreshExclusions = useCallback(async (search = '') => {
    setLoadingExclusions(true);
    try {
      const res = await fetchSentExclusions(search, 200);
      setExcludedTotalCount(res.total);
      setExclusionsList(res.items);
      setPersistExclusionsAcrossRestarts(Boolean(res.persistAcrossRestarts));
    } catch {
      // ignore transient fetch errors
    } finally {
      setLoadingExclusions(false);
    }
  }, []);

  const refreshSharedFiles = useCallback(async () => {
    setLoadingShares(true);
    try {
      const items = await listSharedFiles();
      setSharedFiles(items);
    } catch {
      // ignore transient fetch errors
    } finally {
      setLoadingShares(false);
    }
  }, []);

  // Load saved cloud files & reconnect to any currently active campaign on mount
  useEffect(() => {
    void refreshCloudFiles();
    void refreshExclusions('');
    void refreshCampaigns().then((list) => {
      const running = list.find(
        (c) => c.status === 'processing' || c.status === 'translating' || c.status === 'sending'
      );
      if (running) {
        setActiveCampaign(running);
        setStep('send');
      }
    });
    const onStorageUpdated = () => {
      void refreshCloudFiles();
    };
    window.addEventListener('smile-storage-updated', onStorageUpdated);
    return () => {
      window.removeEventListener('smile-storage-updated', onStorageUpdated);
    };
  }, [refreshCloudFiles, refreshCampaigns, refreshExclusions]);

  const totalCloudFileBytes = useMemo(
    () => cloudFiles.reduce((sum, f) => sum + (f.fileSizeBytes || 0), 0),
    [cloudFiles]
  );

  const finishedCampaigns = useMemo(
    () =>
      campaigns.filter(
        (c) => c.status !== 'processing' && c.status !== 'translating' && c.status !== 'sending'
      ),
    [campaigns]
  );

  // Subscribe to SSE / polling updates whenever an active campaign is in progress
  const activeCampaignId = activeCampaign?.id || null;
  const shouldStream = Boolean(
    activeCampaign &&
    (activeCampaign.status === 'created' ||
      activeCampaign.status === 'processing' ||
      activeCampaign.status === 'translating' ||
      activeCampaign.status === 'sending')
  );

  useEffect(() => {
    if (!activeCampaignId || !shouldStream) return;
    const unsub = subscribeToSmtpCampaign(activeCampaignId, (snap) => {
      setActiveCampaign(snap);
      if (
        snap.status === 'ready' ||
        snap.status === 'paused' ||
        snap.status === 'completed' ||
        snap.status === 'stopped' ||
        snap.status === 'failed'
      ) {
        void refreshCampaigns();
        if (snap.status === 'paused' || snap.status === 'completed' || snap.status === 'stopped') {
          void refreshExclusions('');
        }
      }
    });
    return unsub;
  }, [activeCampaignId, shouldStream, refreshCampaigns, refreshExclusions]);

  // Fetch paginated recipient queue whenever filters/page/progress bucket change
  const progressBucket = activeCampaign
    ? `${activeCampaign.status}:${activeCampaign.totalRecipients}:${Math.floor((activeCampaign.sentCount + activeCampaign.failedCount) / 10)}`
    : '';

  const loadQueuePage = useCallback(
    async (campaignId: string, page: number, status: string, lang: string, search: string) => {
      setLoadingQueue(true);
      try {
        const res = await fetchCampaignRecipients(campaignId, {
          page,
          pageSize: 50,
          status,
          language: lang,
          search,
        });
        setQueueItems(res.items);
        setQueueTotal(res.total);
        setQueuePage(res.page);
        setQueueTotalPages(res.totalPages);
      } catch {
        // ignore transient error while processing starts
      } finally {
        setLoadingQueue(false);
      }
    },
    []
  );

  useEffect(() => {
    if (step !== 'send' || !activeCampaignId || !activeCampaign || activeCampaign.totalRecipients === 0) {
      return;
    }
    const timer = setTimeout(() => {
      void loadQueuePage(activeCampaignId, queuePage, queueStatusFilter, queueLangFilter, queueSearch);
    }, queueSearch ? 220 : 0);
    return () => clearTimeout(timer);
  }, [step, activeCampaignId, queuePage, queueStatusFilter, queueLangFilter, queueSearch, progressBucket, loadQueuePage]);

  // Current body content based on mode
  const activeBody = bodyMode === 'html' ? htmlBody : plainBody;
  const setActiveBody = (val: string) => {
    if (bodyMode === 'html') setHtmlBody(val);
    else setPlainBody(val);
  };

  // Lightweight streaming fetch for Selected Cloud File leads preview table
  useEffect(() => {
    if (!selectedCloudFile?.id) {
      setUploadedCloudLeads([]);
      setUploadedCloudLeadsTruncated(false);
      setCloudLeadsRemovedSummary(null);
      return;
    }
    let cancelled = false;
    setLoadingCloudLeads(true);
    void fetchCloudFileLeadsPreview(selectedCloudFile.id, {
      limit: 80,
      nameOrder,
      skipRoleBased,
      skipFreeProviders,
      skipDeadDomains,
      excludePreviouslySent,
      excludeCustomList,
      customExcludedEmails: excludeCustomList ? parsedCustomExclusionEmails : [],
    })
      .then((res) => {
        if (cancelled) return;
        setUploadedCloudLeads(res.leads || []);
        setUploadedCloudLeadsTruncated(Boolean(res.truncated));
        setCloudLeadsRemovedSummary(res.removedSummary || null);
      })
      .catch(() => {
        if (!cancelled) {
          setUploadedCloudLeads([]);
          setUploadedCloudLeadsTruncated(false);
          setCloudLeadsRemovedSummary(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingCloudLeads(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    selectedCloudFile?.id,
    nameOrder,
    skipRoleBased,
    skipFreeProviders,
    skipDeadDomains,
    excludePreviouslySent,
    excludeCustomList,
    parsedCustomExclusionEmails,
  ]);

  // Lightweight browser preview parser for Paste Emails mode (capped at 80 rows)
  const { pastedPreviewLeads, pastedCustomExcludedCount } = useMemo<{
    pastedPreviewLeads: CloudRecipientRecord[];
    pastedCustomExcludedCount: number;
  }>(() => {
    if (selectedCloudFile || sourceMode !== 'paste' || !pasteText.trim()) {
      return { pastedPreviewLeads: [], pastedCustomExcludedCount: 0 };
    }
    const lines = pasteText.split(/\r?\n/);
    const seen = new Set<string>();
    const rows: CloudRecipientRecord[] = [];
    let excludedCount = 0;
    for (let i = 0; i < lines.length && rows.length < 80; i++) {
      const line = lines[i].trim();
      if (!line || !line.includes('@')) continue;
      const found = extractNormalizedEmailsFromText(line).emails;
      if (found.length === 0) continue;

      let rawName = '';
      let rawCompany = '';
      let rawCountry = '';
      if (found.length === 1 && (line.includes(',') || line.includes('\t') || line.includes(';'))) {
        const delim = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
        const nonEmailCols = line
          .split(delim)
          .map((c) => c.trim().replace(/^["']|["']$/g, ''))
          .filter((c) => c && !c.includes('@'));
        if (nonEmailCols[0] && !/^\+?\d[\d\s\-()]{5,}$/.test(nonEmailCols[0])) rawName = nonEmailCols[0];
        if (nonEmailCols[1]) rawCompany = nonEmailCols[1];
        if (nonEmailCols[2]) rawCountry = nonEmailCols[2];
      }

      for (const em of found) {
        const emailLower = em.toLowerCase().trim();
        if (!validateEmailForOutreach(emailLower).valid) continue;
        if (seen.has(emailLower)) continue;
        seen.add(emailLower);
        if (excludeCustomList && customExclusionSet.has(emailLower)) {
          excludedCount++;
          continue;
        }
        const domain = emailLower.split('@')[1] || '';
        if (skipRoleBased && isRoleBasedEmail(emailLower)) continue;
        if (skipFreeProviders && FREE_WEBMAIL_DOMAINS_SET.has(domain)) continue;

        const parsed = parseNameFromEmail(emailLower, rawName || undefined, nameOrder);
        let langInfo = detectCountryAndLanguage(emailLower, rawCountry || undefined);
        if (langInfo.country === 'International' && !rawCountry) {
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
          } catch {}
        }
        const role = isRoleBasedEmail(emailLower)
          ? (() => {
              const tok = (emailLower.split('@')[0] || '').replace(/\d+$/g, '').split(/[._\-+]+/).find(Boolean);
              return tok ? `Role (${tok})` : 'Role inbox';
            })()
          : 'Personal';

        const enrichedCompany =
          !rawCompany && domain && !FREE_WEBMAIL_DOMAINS_SET.has(domain)
            ? pastedEnrichedCompanies[domain]
            : undefined;
        rows.push({
          idx: rows.length,
          email: emailLower,
          role,
          firstName: parsed.firstName || '',
          lastName: parsed.lastName || '',
          fullName: parsed.fullName || '',
          company: rawCompany || enrichedCompany || generateCompanyFromDomain(emailLower),
          phone: '',
          country: langInfo.country || 'International',
          language: langInfo.language || 'English',
          status: 'pending',
        });
        if (rows.length >= 80) break;
      }
    }
    return { pastedPreviewLeads: rows, pastedCustomExcludedCount: excludedCount };
  }, [
    selectedCloudFile,
    sourceMode,
    pasteText,
    nameOrder,
    skipRoleBased,
    skipFreeProviders,
    excludeCustomList,
    customExclusionSet,
    pastedEnrichedCompanies,
  ]);

  useEffect(() => {
    if (selectedCloudFile || sourceMode !== 'paste' || !pasteText.trim()) return;
    const missingDomains = Array.from(
      new Set(
        pastedPreviewLeads
          .map((l) => (l.email.split('@')[1] || '').toLowerCase())
          .filter((d) => d && !FREE_WEBMAIL_DOMAINS_SET.has(d) && !pastedEnrichedCompanies[d])
      )
    ).slice(0, 20);
    if (missingDomains.length === 0) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      void safeFetchJson<{ results?: Array<{ domain: string; companyName?: string }> }>('/api/domain-intelligence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domains: missingDomains }),
      }).then(({ ok, data }) => {
        if (cancelled || !ok || !Array.isArray(data?.results)) return;
        setPastedEnrichedCompanies((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const item of data.results || []) {
            if (item?.domain && item?.companyName && next[item.domain] !== item.companyName) {
              next[item.domain] = item.companyName;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedCloudFile, sourceMode, pasteText, pastedPreviewLeads, pastedEnrichedCompanies]);

  const uploadedPreviewLeads = selectedCloudFile ? uploadedCloudLeads : pastedPreviewLeads;

  const filteredUploadedPreviewLeads = useMemo(() => {
    const q = uploadedLeadsSearch.trim().toLowerCase();
    if (!q) return uploadedPreviewLeads;
    return uploadedPreviewLeads.filter(
      (l) =>
        l.email.includes(q) ||
        (l.role || '').toLowerCase().includes(q) ||
        l.firstName.toLowerCase().includes(q) ||
        l.lastName.toLowerCase().includes(q) ||
        l.company.toLowerCase().includes(q) ||
        l.country.toLowerCase().includes(q)
    );
  }, [uploadedPreviewLeads, uploadedLeadsSearch]);

  // Live sample preview for Step 2 (uses real uploaded leads when available, otherwise sample profiles)
  const step2LeadPool = useMemo<Array<CloudRecipientRecord | { email: string; country: string; language: string; phone: string; firstName?: string; lastName?: string; fullName?: string; company?: string; role?: string }>>(() => {
    if (uploadedPreviewLeads.length > 0) {
      return uploadedPreviewLeads.slice(0, 30);
    }
    return SAMPLE_PREVIEW_PROFILES;
  }, [uploadedPreviewLeads]);

  const safePreviewIdx = previewSampleIdx >= 0 && previewSampleIdx < step2LeadPool.length ? previewSampleIdx : 0;

  const previewRendered = useMemo(() => {
    const profile = step2LeadPool[safePreviewIdx] || SAMPLE_PREVIEW_PROFILES[0];
    const [user, domain = ''] = profile.email.split('@');
    const parsed = parseNameFromEmail(profile.email, profile.fullName || undefined, nameOrder);
    const firstName = profile.firstName || parsed.firstName;
    const lastName = profile.lastName || parsed.lastName;
    const fullName = profile.fullName || parsed.fullName;
    const company = profile.company || generateCompanyFromDomain(profile.email);
    const senderName = headers.senderName || 'Alex Morgan';
    const senderOrg = headers.organization || 'Your Company';
    const senderFrom = headers.fromEmail || relays[0]?.fromEmail || relays[0]?.user || 'hello@yourdomain.com';
    const unsub = headers.listUnsubscribe || 'mailto:hello@yourdomain.com?subject=Unsubscribe';

    const renderTemplateForCurrentSample = (tpl: string): string => {
      if (!tpl) return '';
      let out = tpl;
      if (out.includes('[[')) {
        out = evaluateGMergeTemplate(out, {
          recipient: {
            email: profile.email,
            name: fullName || firstName,
            firstName,
            lastName,
            fullName,
            company,
            domain,
            user,
            country: profile.country,
            phone: profile.phone,
            language: profile.language,
            index: 1,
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
            country: profile.country,
            phone: profile.phone,
            language: profile.language,
          },
        }).output;
      }
      if (out.includes('{{')) {
        out = substituteTemplateVariables(out, {
          email: profile.email,
          firstName,
          lastName,
          fullName,
          name: fullName || firstName,
          company,
          country: profile.country,
          phone: profile.phone,
          senderName,
          senderOrganization: senderOrg,
          senderFrom,
          unsubscribeUrl: unsub,
        });
      }
      return out;
    };

    const renderedBody = renderTemplateForCurrentSample(activeBody || '');
    let previewBody = renderedBody;
    if (bodyMode === 'html' && attachments.some((a) => a.inline && a.cid)) {
      previewBody = renderedBody.replace(/cid:([a-zA-Z0-9_.@-]+)/gi, (full, cidName: string) => {
        const match = attachments.find(
          (a) => a.inline && a.cid && a.cid.toLowerCase() === cidName.toLowerCase()
        );
        if (!match) return full;
        const mime = match.contentType || 'image/png';
        return match.encoding === 'base64'
          ? `data:${mime};base64,${match.content}`
          : `data:${mime};charset=utf-8,${encodeURIComponent(match.content)}`;
      });
    }

    return {
      subject: renderTemplateForCurrentSample(subject || '(No Subject)'),
      body: renderedBody,
      previewBody,
      renderTemplate: renderTemplateForCurrentSample,
      meta: {
        email: profile.email,
        user,
        domain,
        role: profile.role || (isRoleBasedEmail(profile.email) ? 'Role inbox' : 'Personal'),
        firstName,
        lastName,
        fullName,
        company,
        country: profile.country,
        language: profile.language,
        phone: profile.phone,
      },
    };
  }, [subject, activeBody, bodyMode, attachments, headers, relays, nameOrder, step2LeadPool, safePreviewIdx]);

  // Active SMTP relay summary
  const activeRelays = useMemo(
    () => relays.filter((r) => r.status !== 'disabled' && r.host && r.user && r.pass),
    [relays]
  );

  const totalPoolCapacity = useMemo(
    () => activeRelays.reduce((sum, r) => sum + (r.dailyQuota || DEFAULT_DAILY_LIMIT), 0),
    [activeRelays]
  );

  const estimatedPastedLines = useMemo(() => {
    if (!pasteText.trim()) return 0;
    return pasteText.split(/\r?\n/).filter((l) => l.includes('@')).length;
  }, [pasteText]);

  const hasRecipientsReady = Boolean(selectedCloudFile) || estimatedPastedLines > 0;

  // Sorted languages for Step 4
  const sortedTranslations = useMemo(() => {
    if (!activeCampaign?.translations) return [];
    return (Object.values(activeCampaign.translations) as LanguageTranslationEntry[]).sort(
      (a, b) => b.recipientCount - a.recipientCount
    );
  }, [activeCampaign?.translations]);

  // Handlers: Step 1 Cloud Uploads
  const handleFileUpload = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (!/\.(txt|csv|tsv|xlsx|xls)$/i.test(lower)) {
      showToast('Please upload a .txt, .csv, .tsv, .xlsx, or .xls file.');
      return;
    }
    setIsUploading(true);
    setUploadPercent(5);
    try {
      const record = await uploadToCloudFiles(file, 'email-sender', (pct) => setUploadPercent(pct));
      setSelectedCloudFile(record);
      if (!campaignName.trim()) {
        setCampaignName(record.originalName.replace(/\.[^.]+$/, ''));
      }
      await refreshCloudFiles();
      showToast(`Saved "${record.originalName}" (${record.totalLines.toLocaleString()} lines) to cloud.`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to upload file to cloud.');
    } finally {
      setIsUploading(false);
      setUploadPercent(0);
    }
  };

  const normalizedFeedBatches = useMemo<TransferredLeadBatch[]>(() => {
    if (transferredBatches.length > 0) return transferredBatches;
    if (extractedLeads.length === 0) return [];
    return [
      {
        id: 'workspace_leads',
        label: `Workspace Leads (${extractedLeads.length.toLocaleString()})`,
        sourceTool: extractedLeads.find((l) => l.sourceTool)?.sourceTool || 'Workspace',
        createdAt: '',
        leads: extractedLeads,
      },
    ];
  }, [transferredBatches, extractedLeads]);

  useEffect(() => {
    if (activeFeedBatchFilter !== 'all' && !normalizedFeedBatches.some((b) => b.id === activeFeedBatchFilter)) {
      setActiveFeedBatchFilter('all');
    }
  }, [normalizedFeedBatches, activeFeedBatchFilter]);

  const makeFeedRowKey = (batchId: string, email: string) => `${batchId}::${email.toLowerCase()}`;

  const filteredFeedRows = useMemo(() => {
    const q = feedSearchQuery.trim().toLowerCase();
    const out: { batchId: string; batchLabel: string; sourceTool: string; lead: ExtractedEmail }[] = [];
    for (const batch of normalizedFeedBatches) {
      if (activeFeedBatchFilter !== 'all' && batch.id !== activeFeedBatchFilter) continue;
      for (const lead of batch.leads) {
        if (!lead?.email) continue;
        if (q) {
          const hay = `${lead.email} ${lead.companyName || ''} ${lead.country || ''} ${lead.feedGroup || ''} ${lead.role || ''} ${batch.sourceTool}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        out.push({
          batchId: batch.id,
          batchLabel: batch.label,
          sourceTool: lead.sourceTool || batch.sourceTool,
          lead,
        });
      }
    }
    return out;
  }, [normalizedFeedBatches, activeFeedBatchFilter, feedSearchQuery]);

  const checkedVisibleFeedRows = useMemo(
    () => filteredFeedRows.filter((row) => !excludedFeedRowKeys.has(makeFeedRowKey(row.batchId, row.lead.email))),
    [filteredFeedRows, excludedFeedRowKeys]
  );

  const checkedUniqueFeedLeads = useMemo(() => {
    const seen = new Set<string>();
    const out: ExtractedEmail[] = [];
    for (const batch of normalizedFeedBatches) {
      for (const lead of batch.leads) {
        if (!lead?.email) continue;
        if (excludedFeedRowKeys.has(makeFeedRowKey(batch.id, lead.email))) continue;
        const lower = lead.email.trim().toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        out.push(lead);
      }
    }
    return out;
  }, [normalizedFeedBatches, excludedFeedRowKeys]);

  const handleToggleFeedRow = (batchId: string, email: string) => {
    const key = makeFeedRowKey(batchId, email);
    setExcludedFeedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleBatchAll = (batch: TransferredLeadBatch) => {
    const allChecked = batch.leads.every((l) => !excludedFeedRowKeys.has(makeFeedRowKey(batch.id, l.email)));
    setExcludedFeedRowKeys((prev) => {
      const next = new Set(prev);
      for (const l of batch.leads) {
        const key = makeFeedRowKey(batch.id, l.email);
        if (allChecked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const handleSelectAllVisibleFeedRows = () => {
    setExcludedFeedRowKeys((prev) => {
      const next = new Set(prev);
      for (const row of filteredFeedRows) {
        next.delete(makeFeedRowKey(row.batchId, row.lead.email));
      }
      return next;
    });
  };

  const handleUncheckAllVisibleFeedRows = () => {
    setExcludedFeedRowKeys((prev) => {
      const next = new Set(prev);
      for (const row of filteredFeedRows) {
        next.add(makeFeedRowKey(row.batchId, row.lead.email));
      }
      return next;
    });
  };

  const handleSaveTransferredToCloud = async () => {
    if (checkedUniqueFeedLeads.length === 0 || savingTransferred) {
      if (normalizedFeedBatches.length > 0 && checkedUniqueFeedLeads.length === 0) {
        showToast('Select at least one transferred lead to load into your campaign.');
      }
      return;
    }
    setSavingTransferred(true);
    try {
      const lines = ['email,name,company,country,phone,role'];
      for (const lead of checkedUniqueFeedLeads) {
        if (!lead?.email) continue;
        const name = lead.fullName || [lead.firstName, lead.lastName].filter(Boolean).join(' ');
        const groupOrRole = lead.role || lead.feedGroup || lead.sourceTool || '';
        lines.push(
          [
            csvSafeCell(lead.email),
            csvSafeCell(name),
            csvSafeCell(lead.companyName),
            csvSafeCell(lead.country),
            csvSafeCell(lead.phone),
            csvSafeCell(groupOrRole),
          ].join(',')
        );
      }
      const fname = `transferred_leads_${new Date().toISOString().slice(0, 10)}.csv`;
      const record = await uploadTextToCloudFiles(lines.join('\n'), 'email-sender', fname);
      setSelectedCloudFile(record);
      setSourceMode('upload');
      if (!campaignName.trim()) {
        setCampaignName(`Transferred Leads (${checkedUniqueFeedLeads.length.toLocaleString()})`);
      }
      await refreshCloudFiles();
      showToast(`Loaded ${checkedUniqueFeedLeads.length.toLocaleString()} checked leads into campaign cloud file!`);
    } catch (err: any) {
      showToast(err?.message || 'Could not save transferred leads to cloud.');
    } finally {
      setSavingTransferred(false);
    }
  };

  const handleCombineAndLoadCloudFiles = async () => {
    const selectedIds: string[] = cloudFiles.filter((f) => checkedCloudFileIds.has(f.id)).map((f) => f.id);
    if (selectedIds.length === 0 || isMergingCloudFiles) {
      showToast('Check at least one sorted cloud file first.');
      return;
    }
    if (selectedIds.length === 1) {
      const single = cloudFiles.find((f) => f.id === selectedIds[0]);
      if (single) {
        setSelectedCloudFile(single);
        setConfirmDeleteSelectedFile(false);
        if (!campaignName.trim()) {
          setCampaignName(single.originalName.replace(/\.[^.]+$/, ''));
        }
        showToast(`Loaded "${single.originalName}" (${single.totalLines.toLocaleString()} lines).`);
      }
      return;
    }
    setIsMergingCloudFiles(true);
    try {
      const result = await mergeCloudFiles(selectedIds);
      setSelectedCloudFile(result.file);
      setConfirmDeleteSelectedFile(false);
      setCheckedCloudFileIds(new Set());
      if (!campaignName.trim()) {
        setCampaignName(`Combined Sorted Lists (${result.uniqueCount.toLocaleString()})`);
      }
      await refreshCloudFiles();
      showToast(
        `Combined ${result.mergedFileCount} files into "${result.file.originalName}" (${result.uniqueCount.toLocaleString()} unique leads, ${result.duplicatesRemoved.toLocaleString()} duplicates removed).`
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to merge checked cloud files.');
    } finally {
      setIsMergingCloudFiles(false);
    }
  };

  const handleContinueFromRecipients = async () => {
    if (sourceMode === 'paste' && pasteText.trim()) {
      setIsUploading(true);
      try {
        const fname = `${(campaignName.trim() || 'pasted_emails').replace(/[^a-zA-Z0-9_-]/g, '_')}.txt`;
        const record = await uploadTextToCloudFiles(pasteText, 'email-sender', fname);
        setSelectedCloudFile(record);
        if (!campaignName.trim()) {
          setCampaignName(`Campaign ${new Date().toISOString().slice(0, 10)}`);
        }
        setPasteText('');
        await refreshCloudFiles();
        showToast(`Saved ${record.totalLines.toLocaleString()} lines to cloud.`);
        setStep('message');
      } catch (err: any) {
        showToast(err?.message || 'Failed to save pasted emails to cloud.');
      } finally {
        setIsUploading(false);
      }
      return;
    }

    if (!selectedCloudFile) {
      showToast('Upload a file, select a cloud file, or paste at least one email address first.');
      return;
    }
    setStep('message');
  };

  // Handlers: Step 2 Message & Attachments (inserts into last-focused Subject or Body)
  const insertVariable = (token: string) => {
    if (lastFocusedFieldRef.current === 'subject') {
      const el = subjectInputRef.current;
      if (!el) {
        setSubject(subject + token);
        return;
      }
      const start = el.selectionStart ?? subject.length;
      const end = el.selectionEnd ?? subject.length;
      const next = subject.slice(0, start) + token + subject.slice(end);
      setSubject(next);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + token.length;
        el.setSelectionRange(pos, pos);
      });
      return;
    }

    const el = bodyTextareaRef.current;
    if (!el) {
      setActiveBody(activeBody + token);
      return;
    }
    const start = el.selectionStart ?? activeBody.length;
    const end = el.selectionEnd ?? activeBody.length;
    const next = activeBody.slice(0, start) + token + activeBody.slice(end);
    setActiveBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const isMergeableTextAttachment = (att: EmailAttachment): boolean => {
    if (att.inline || att.encoding === 'base64') return false;
    return (
      att.isHtml ||
      att.contentType.startsWith('text/') ||
      att.contentType.includes('svg') ||
      /\.(html?|htm|txt|csv|tsv|md|svg|xml|json)$/i.test(att.filename)
    );
  };

  const handleAddAttachments = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const currentTotal = attachments.reduce((s, a) => s + a.size, 0);
    let running = currentTotal;
    const added: EmailAttachment[] = [];

    for (const f of Array.from(files)) {
      if (running + f.size > 15 * 1024 * 1024) {
        showToast(`Skipped "${f.name}" — total attachments cannot exceed 15 MB.`);
        continue;
      }
      const isHtml = /\.(html?|htm)$/i.test(f.name) || f.type === 'text/html';
      const isText =
        isHtml ||
        f.type.startsWith('text/') ||
        f.type.includes('svg') ||
        /\.(txt|csv|tsv|md|svg|xml|json)$/i.test(f.name);
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Read error'));
        if (isText) {
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsText(f);
        } else {
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
          };
          reader.readAsDataURL(f);
        }
      });
      const isAlreadyZip = /\.zip$/i.test(f.name) || f.type === 'application/zip' || f.type === 'application/x-zip-compressed';
      added.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        filename: f.name,
        contentType: f.type || (isHtml ? 'text/html' : isText ? 'text/plain' : 'application/octet-stream'),
        content,
        size: f.size,
        isHtml,
        encoding: isText ? 'utf-8' : 'base64',
        processMergeTags: isText,
        encryptForRecipient: encryptAttachments,
        zipIfNotZipped: zipAttachments && !isAlreadyZip,
      });
      running += f.size;
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
      showToast(
        encryptAttachments
          ? `Attached ${added.length} file(s) with AES-256-GCM [[-Email-]] protection.`
          : zipAttachments
            ? `Attached ${added.length} file(s) (auto-ZIP enabled for non-zipped files).`
            : `Attached ${added.length} file(s).`
      );
    }
  };

  const insertHtmlSnippetAtCursor = (snippet: string) => {
    setBodyMode('html');
    const el = bodyTextareaRef.current;
    if (!el || bodyMode !== 'html') {
      setHtmlBody((prev) => (prev ? `${prev}\n${snippet}` : snippet));
      return;
    }
    const start = el.selectionStart ?? htmlBody.length;
    const end = el.selectionEnd ?? htmlBody.length;
    const next = htmlBody.slice(0, start) + snippet + htmlBody.slice(end);
    setHtmlBody(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleEmbedInlineImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const currentTotal = attachments.reduce((s, a) => s + a.size, 0);
    let running = currentTotal;
    const added: EmailAttachment[] = [];
    const snippets: string[] = [];

    for (const f of Array.from(files)) {
      if (!f.type.startsWith('image/') && !/\.(png|jpe?g|gif|webp)$/i.test(f.name)) {
        showToast(`Skipped "${f.name}" — choose a PNG, JPG, GIF, or WebP image to embed.`);
        continue;
      }
      if (running + f.size > 15 * 1024 * 1024) {
        showToast(`Skipped "${f.name}" — total attachments cannot exceed 15 MB.`);
        continue;
      }
      const b64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Read error'));
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
        };
        reader.readAsDataURL(f);
      });
      const cid = `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@smile`;
      const safeAlt = f.name.replace(/\.[^.]+$/, '').replace(/["<>]/g, '');
      added.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        filename: f.name,
        contentType: f.type || 'image/png',
        content: b64,
        size: f.size,
        isHtml: false,
        encoding: 'base64',
        inline: true,
        cid,
        processMergeTags: false,
      });
      snippets.push(
        `<img src="cid:${cid}" alt="${safeAlt}" style="max-width:100%;height:auto;border-radius:6px;display:block;margin:12px 0;" />`
      );
      running += f.size;
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
      insertHtmlSnippetAtCursor(snippets.join('\n'));
      showToast(`Embedded ${added.length} inline image(s) into HTML message.`);
    }
  };

  const handleUploadShareFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setUploadingShare(true);
    try {
      const created = await uploadSharedFile(file, {
        title: shareTitleInput.trim() || undefined,
        encryptForRecipient: shareEncryptForRecipient,
        zipIfNotZipped: shareZipIfNotZipped,
      });
      setShareTitleInput('');
      await refreshSharedFiles();
      showToast(
        created.encrypted
          ? `Encrypted & hosted "${created.originalName}" (locked to [[-Email-]] without password).`
          : `Hosted "${created.originalName}" — ready to insert share link.`
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to upload shared file.');
    } finally {
      setUploadingShare(false);
    }
  };

  const handleInsertShareIntoEmail = (share: SharedFileItem, style: 'card' | 'link') => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const isProtected = Boolean(share.encrypted || share.recipientBound);
    const targetPath = share.directPath || share.sharePath;
    const fullUrl = isProtected
      ? `${origin}${targetPath}?rcpt=[[-Email-]]`
      : `${origin}${targetPath}`;
    const safeTitle = (share.title || share.originalName).replace(/[<>&"]/g, '');
    const metaSubtitle = `Shared file · ${share.sizeFormatted}`;

    if (style === 'card' || bodyMode === 'html') {
      const snippet =
        style === 'card'
          ? `\n<div style="border:1px solid #d0d7de;border-radius:10px;padding:14px 16px;margin:14px 0;background:#f8fafc;font-family:Arial,sans-serif;max-width:460px;">\n  <div style="font-size:14px;font-weight:600;color:#0f172a;margin-bottom:4px;">${safeTitle}</div>\n  <div style="font-size:12px;color:#475569;margin-bottom:10px;">${metaSubtitle}</div>\n  <a href="${fullUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 14px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:6px;font-size:12px;font-weight:600;">Open File</a>\n</div>\n`
          : `<a href="${fullUrl}" target="_blank" rel="noopener noreferrer">${safeTitle}</a>`;
      insertHtmlSnippetAtCursor(snippet);
    } else {
      const textSnippet = `\n${share.title || share.originalName} (${share.sizeFormatted}): ${fullUrl}\n`;
      insertVariable(textSnippet);
    }
    setShareModalOpen(false);
    showToast(`Inserted ${isProtected ? 'encrypted [[-Email-]]-bound ' : ''}share ${style === 'card' ? 'card' : 'link'} for "${share.originalName}".`);
  };

  // Handlers: Step 3 SMTP
  const handlePresetChange = (presetId: string) => {
    const preset = SMTP_PRESETS.find((p) => p.id === presetId);
    setRelayForm((prev) => ({
      ...prev,
      preset: presetId,
      host: preset && preset.host ? preset.host : prev.host,
      port: preset ? preset.port : prev.port,
      secure: preset ? preset.secure : prev.secure,
    }));
    setTestResult(null);
  };

  const handleAutoDetectSmtp = async () => {
    if (!relayForm.user.includes('@')) {
      showToast('Enter your SMTP email/username first to auto-detect server settings.');
      return;
    }
    setIsAutoDetecting(true);
    setTestResult(null);
    try {
      const { ok, data } = await safeFetchJson<any>('/api/smtp/auto-detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: relayForm.user.trim() }),
      });
      if (ok && data?.host) {
        setRelayForm((prev) => ({
          ...prev,
          host: data.host,
          port: Number(data.port) || 587,
          secure: Boolean(data.secure) || Number(data.port) === 465,
        }));
        showToast(`Detected ${data.host}:${data.port || 587}`);
      } else {
        showToast(data?.error || 'Could not auto-detect host. Enter your SMTP host manually.');
      }
    } finally {
      setIsAutoDetecting(false);
    }
  };

  const testSmtpCredentials = async (cfg: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
  }): Promise<{ ok: boolean; message: string; latencyMs?: number }> => {
    const started = Date.now();
    const { ok, data, error } = await safeFetchJson<any>('/api/smtp/test-connection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    });
    const latencyMs = data?.latencyMs || Date.now() - started;
    if (ok && data?.success) {
      return { ok: true, message: `Connected and authenticated (${latencyMs} ms)`, latencyMs };
    }
    return {
      ok: false,
      message: data?.error || error || 'SMTP connection failed. Verify host, port, and password.',
    };
  };

  const handleTestRelayForm = async () => {
    if (!relayForm.host.trim() || !relayForm.user.trim() || !relayForm.pass) {
      showToast('Enter host, username, and password to test connection.');
      return;
    }
    setIsTestingConn(true);
    setTestResult(null);
    try {
      const res = await testSmtpCredentials({
        host: relayForm.host.trim(),
        port: Number(relayForm.port) || 587,
        secure: relayForm.secure || Number(relayForm.port) === 465,
        user: relayForm.user.trim(),
        pass: relayForm.pass,
      });
      setTestResult({ ok: res.ok, message: res.message });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleSaveRelayForm = () => {
    const host = relayForm.host.trim();
    const user = relayForm.user.trim();
    const port = Number(relayForm.port) || 587;
    if (!host || !user || !relayForm.pass) {
      showToast('Host, username, and password are required.');
      return;
    }
    const quota = Math.max(1, Math.min(250000, Number(relayForm.dailyQuota) || DEFAULT_DAILY_LIMIT));

    if (editingRelayId) {
      setRelays((prev) =>
        prev.map((r) =>
          r.id === editingRelayId
            ? {
                ...r,
                host,
                port,
                secure: relayForm.secure || port === 465,
                user,
                pass: relayForm.pass,
                dailyQuota: quota,
                fromEmail: relayForm.fromEmail.trim() || undefined,
                senderName: relayForm.senderName.trim() || undefined,
                status: testResult?.ok ? 'verified' : 'active',
                errorMessage: undefined,
              }
            : r
        )
      );
      setEditingRelayId(null);
      showToast(`Updated SMTP server ${host}.`);
    } else {
      const next: SmtpRelay = {
        id: `relay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: host,
        host,
        port,
        secure: relayForm.secure || port === 465,
        user,
        pass: relayForm.pass,
        dailyQuota: quota,
        sentCount: 0,
        errorCount: 0,
        fromEmail: relayForm.fromEmail.trim() || undefined,
        senderName: relayForm.senderName.trim() || undefined,
        status: testResult?.ok ? 'verified' : 'active',
      };
      setRelays((prev) => [...prev, next]);
      showToast(`Added SMTP server ${host}.`);
    }

    setRelayForm({
      preset: 'custom',
      host: '',
      port: 587,
      secure: false,
      user: '',
      pass: '',
      dailyQuota: DEFAULT_DAILY_LIMIT,
      fromEmail: '',
      senderName: '',
    });
    setTestResult(null);
  };

  const handleTestExistingRelay = async (relay: SmtpRelay) => {
    setTestingRelayId(relay.id);
    try {
      const res = await testSmtpCredentials({
        host: relay.host,
        port: relay.port,
        secure: relay.secure,
        user: relay.user,
        pass: relay.pass,
      });
      setRelays((prev) =>
        prev.map((r) =>
          r.id === relay.id
            ? {
                ...r,
                status: res.ok ? 'verified' : 'error',
                lastLatencyMs: res.latencyMs,
                lastTested: new Date().toISOString(),
                errorMessage: res.ok ? undefined : res.message,
              }
            : r
        )
      );
      showToast(res.ok ? `${relay.host}: ${res.message}` : `${relay.host}: ${res.message}`);
    } finally {
      setTestingRelayId(null);
    }
  };

  const hasFormSmtpCreds = Boolean(
    relayForm.host.trim() && relayForm.user.trim() && relayForm.pass
  );

  const openTestEmailModal = (preferredSourceId?: string) => {
    setTestEmailResult(null);
    if (preferredSourceId) {
      setTestRelaySourceId(preferredSourceId);
    } else if (hasFormSmtpCreds) {
      setTestRelaySourceId('__form__');
    } else if (activeRelays[0]) {
      setTestRelaySourceId(activeRelays[0].id);
    } else {
      setTestRelaySourceId('__form__');
    }
    setTestEmailModalOpen(true);
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = testRecipient.trim();
    if (!target.includes('@')) {
      showToast('Enter a valid recipient email address for the test.');
      return;
    }

    const formRelayCfg = hasFormSmtpCreds
      ? {
          host: relayForm.host.trim(),
          port: Number(relayForm.port) || 587,
          secure: relayForm.secure || Number(relayForm.port) === 465,
          user: relayForm.user.trim(),
          pass: relayForm.pass,
          fromEmail: relayForm.fromEmail.trim() || undefined,
          senderName: relayForm.senderName.trim() || undefined,
        }
      : null;

    const selectedSavedRelay =
      testRelaySourceId !== '__form__'
        ? activeRelays.find((r) => r.id === testRelaySourceId) || activeRelays[0]
        : null;

    const effectiveRelay =
      testRelaySourceId === '__form__'
        ? formRelayCfg || activeRelays[0]
        : selectedSavedRelay || formRelayCfg;

    if (dispatchMode === 'smtp' && !effectiveRelay) {
      showToast('Enter SMTP credentials in the form or save an active SMTP server first.');
      return;
    }

    setSendingTestEmail(true);
    setTestEmailResult(null);
    const started = Date.now();
    try {
      const fromEmail =
        headers.fromEmail || effectiveRelay?.fromEmail || effectiveRelay?.user || 'test@localhost';
      const senderDisplay = headers.senderName || effectiveRelay?.senderName || '';
      const fromFormatted = senderDisplay ? `"${senderDisplay}" <${fromEmail}>` : fromEmail;
      const preparedAttachments = attachments.map((att) => {
        const mergeable = isMergeableTextAttachment(att) && att.processMergeTags !== false;
        const renderedName =
          att.filename.includes('[[') || att.filename.includes('{{')
            ? previewRendered.renderTemplate(att.filename)
            : att.filename;
        return {
          ...att,
          filename: renderedName || att.filename,
          content: mergeable ? previewRendered.renderTemplate(att.content) : att.content,
        };
      });

      const { ok, data, error } = await safeFetchJson<any>('/api/smtp/send-one', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: dispatchMode,
          smtpConfig: effectiveRelay
            ? {
                host: effectiveRelay.host,
                port: effectiveRelay.port,
                secure: effectiveRelay.secure,
                user: effectiveRelay.user,
                pass: effectiveRelay.pass,
              }
            : undefined,
          email: {
            from: fromFormatted,
            to: target,
            replyTo: headers.replyTo || fromEmail,
            subject: `[Test] ${previewRendered.subject}`,
            text: bodyMode === 'plain' ? previewRendered.body : undefined,
            html: bodyMode === 'html' ? previewRendered.body : undefined,
            attachments: preparedAttachments.length > 0 ? preparedAttachments : undefined,
          },
        }),
      });
      const latencyMs = data?.latencyMs || Date.now() - started;
      if (ok && data?.success) {
        setTestEmailResult({
          ok: true,
          message: `Test email accepted for ${target}.`,
          messageId: data?.messageId,
          response: data?.response,
          latencyMs,
        });
        showToast(`Test email accepted for ${target}.`);
      } else {
        const errMsg = data?.error || error || 'Test email failed.';
        setTestEmailResult({
          ok: false,
          message: errMsg,
          response: data?.response,
          latencyMs,
        });
        showToast(errMsg);
      }
    } finally {
      setSendingTestEmail(false);
    }
  };

  // Launch cloud processing -> language translation -> optional auto 1-by-1 sending
  const handleLaunchCampaign = async () => {
    if (!selectedCloudFile && !pasteText.trim()) {
      showToast('Add recipients in Step 1 first.');
      setStep('recipients');
      return;
    }
    if (!subject.trim() && !activeBody.trim()) {
      showToast('Write a subject or email message in Step 2 first.');
      setStep('message');
      return;
    }

    // Include unsaved relay form automatically if user filled it out without clicking Save
    let relaysToUse = relays;
    if (dispatchMode === 'smtp' && activeRelays.length === 0) {
      if (relayForm.host.trim() && relayForm.user.trim() && relayForm.pass) {
        const inlineRelay: SmtpRelay = {
          id: `relay_${Date.now()}`,
          name: relayForm.host.trim(),
          host: relayForm.host.trim(),
          port: Number(relayForm.port) || 587,
          secure: relayForm.secure || Number(relayForm.port) === 465,
          user: relayForm.user.trim(),
          pass: relayForm.pass,
          dailyQuota: Number(relayForm.dailyQuota) || DEFAULT_DAILY_LIMIT,
          sentCount: 0,
          errorCount: 0,
          fromEmail: relayForm.fromEmail.trim() || undefined,
          senderName: relayForm.senderName.trim() || undefined,
          status: 'active',
        };
        relaysToUse = [...relays, inlineRelay];
        setRelays(relaysToUse);
      } else if (autoStartSend) {
        showToast('Add at least one SMTP server (or switch to Dry Run mode) to auto-start sending.');
        return;
      }
    }

    setIsLaunching(true);
    try {
      const campaign = await createSmtpCampaign({
        name: campaignName.trim() || selectedCloudFile?.originalName?.replace(/\.[^.]+$/, '') || 'Email Campaign',
        cloudFileId: selectedCloudFile?.id,
        cloudFileName: selectedCloudFile?.originalName,
        inlineText: !selectedCloudFile ? pasteText : undefined,
        subject: subject.trim(),
        body: activeBody,
        bodyMode,
        autoTranslate,
        skipRoleBased,
        skipFreeProviders,
        skipDeadDomains,
        excludePreviouslySent,
        excludeCustomList,
        customExcludedEmails: excludeCustomList ? parsedCustomExclusionEmails : [],
        nameOrder,
        headers,
        attachments,
        dispatchMode,
        rotationStrategy,
        delayMs,
        dailyLimit,
        autoStartSend,
        relays: relaysToUse.filter((r) => r.status !== 'disabled'),
        startProcessing: true,
      });
      setActiveCampaign(campaign);
      setQueuePage(1);
      setQueueStatusFilter('all');
      setQueueLangFilter('all');
      setQueueSearch('');
      setStep('send');
      await refreshCampaigns();
      showToast('Campaign saved to cloud. Processing list and assigning languages now.');
    } catch (err: any) {
      showToast(err?.message || 'Failed to launch cloud campaign.');
    } finally {
      setIsLaunching(false);
    }
  };

  // Step 4 Campaign Controls
  const handleStartOrResume = async () => {
    if (!activeCampaign || loadingAction) return;
    setLoadingAction(true);
    try {
      const updated = await startSmtpCampaign(activeCampaign.id, {
        relays: relays.filter((r) => r.status !== 'disabled'),
        dispatchMode,
        rotationStrategy,
        delayMs,
        dailyLimit,
        headers,
      });
      setActiveCampaign(updated);
      showToast('Started sequential one-by-one sending on cloud server.');
    } catch (err: any) {
      showToast(err?.message || 'Could not start sending.');
    } finally {
      setLoadingAction(false);
    }
  };

  const handlePause = async () => {
    if (!activeCampaign || loadingAction) return;
    setLoadingAction(true);
    try {
      const updated = await pauseSmtpCampaign(activeCampaign.id);
      setActiveCampaign(updated);
      showToast('Pausing after the current email finishes...');
    } catch (err: any) {
      showToast(err?.message || 'Could not pause campaign.');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleStop = async () => {
    if (!activeCampaign || loadingAction) return;
    setLoadingAction(true);
    try {
      const updated = await stopSmtpCampaign(activeCampaign.id);
      setActiveCampaign(updated);
      showToast('Stopping campaign...');
    } catch (err: any) {
      showToast(err?.message || 'Could not stop campaign.');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleRetryFailed = async () => {
    if (!activeCampaign || loadingAction) return;
    setLoadingAction(true);
    try {
      const res = await retryFailedRecipients(activeCampaign.id, {
        relays: relays.filter((r) => r.status !== 'disabled'),
        autoStart: true,
      });
      setActiveCampaign(res.campaign);
      showToast(`Re-queued ${res.resetCount.toLocaleString()} failed email(s) and resumed sending.`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to retry recipients.');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleReprocess = async () => {
    if (!activeCampaign || loadingAction) return;
    setLoadingAction(true);
    try {
      const updated = await processSmtpCampaign(activeCampaign.id, {
        subject: subject.trim() || activeCampaign.subject,
        body: activeBody || activeCampaign.body,
        bodyMode,
        autoTranslate,
        excludePreviouslySent,
        excludeCustomList,
        customExcludedEmails: excludeCustomList ? parsedCustomExclusionEmails : [],
        nameOrder,
        autoStartSend: false,
        dispatchMode,
        rotationStrategy,
        delayMs,
        dailyLimit,
        relays: relays.filter((r) => r.status !== 'disabled'),
        headers,
      });
      setActiveCampaign(updated);
      showToast('Re-processing cloud list and refreshing translations...');
    } catch (err: any) {
      showToast(err?.message || 'Could not re-process campaign.');
    } finally {
      setLoadingAction(false);
    }
  };

  const handleSaveEditedTranslation = async () => {
    if (!activeCampaign || !editingTranslation || savingTranslation) return;
    setSavingTranslation(true);
    try {
      const updated = await updateCampaignTranslation(
        activeCampaign.id,
        editingTranslation.language,
        editTransSubject,
        editTransBody
      );
      setActiveCampaign(updated);
      setEditingTranslation(null);
      showToast(`Saved ${editingTranslation.language} translation for ${editingTranslation.recipientCount.toLocaleString()} recipient(s).`);
    } catch (err: any) {
      showToast(err?.message || 'Could not save translation.');
    } finally {
      setSavingTranslation(false);
    }
  };

  const handleOpenRecipientPreview = async (rec: CloudRecipientRecord, forceTranslate = false) => {
    if (!activeCampaign) return;
    setPreviewSourceContext('campaign');
    setLoadingPreview(true);
    try {
      const preview = await fetchRecipientPreview(activeCampaign.id, rec.idx, forceTranslate);
      setRecipientPreview(preview);
      setPreviewViewMode(preview.translated ? 'translated' : 'original');
    } catch (err: any) {
      showToast(err?.message || 'Could not load email preview.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleOpenUploadedLeadPreview = async (
    lead: CloudRecipientRecord,
    autoTranslateLead = false
  ) => {
    setPreviewSourceContext('uploaded');
    const cacheKey = `${lead.email}|${lead.language}|${bodyMode}|${subject}|${activeBody}`;
    const cached = singleLeadTranslationCacheRef.current.get(cacheKey);
    if (cached && (!autoTranslateLead || cached.translated || lead.language === 'English')) {
      setRecipientPreview(cached);
      setPreviewViewMode(cached.translated ? 'translated' : 'original');
      return;
    }

    if (autoTranslateLead) setTranslatingSingleLead(true);
    else setLoadingPreview(true);
    try {
      const preview = await previewLeadTranslation({
        subject: subject || '(No Subject)',
        body: activeBody || '',
        bodyMode,
        targetLanguage: lead.language,
        translate: autoTranslateLead,
        recipient: lead,
        headers,
      });
      if (preview.translated) {
        singleLeadTranslationCacheRef.current.set(cacheKey, preview);
      }
      setRecipientPreview(preview);
      setPreviewViewMode(preview.translated ? 'translated' : 'original');
    } catch (err: any) {
      showToast(err?.message || 'Could not load preview for this lead.');
    } finally {
      setLoadingPreview(false);
      setTranslatingSingleLead(false);
    }
  };

  const handleLoadIndependentTranslation = async () => {
    if (!recipientPreview || translatingSingleLead) return;
    const rec = recipientPreview.recipient;
    setTranslatingSingleLead(true);
    try {
      if (previewSourceContext === 'campaign' && activeCampaign) {
        const preview = await fetchRecipientPreview(activeCampaign.id, rec.idx, true);
        setRecipientPreview(preview);
        setPreviewViewMode('translated');
      } else {
        const cacheKey = `${rec.email}|${rec.language}|${bodyMode}|${subject}|${activeBody}`;
        const preview = await previewLeadTranslation({
          subject: subject || '(No Subject)',
          body: activeBody || '',
          bodyMode,
          targetLanguage: rec.language,
          translate: true,
          recipient: rec,
          headers,
        });
        if (preview.translated) {
          singleLeadTranslationCacheRef.current.set(cacheKey, preview);
        }
        setRecipientPreview(preview);
        setPreviewViewMode('translated');
      }
    } catch (err: any) {
      showToast(err?.message || 'Could not translate this lead.');
    } finally {
      setTranslatingSingleLead(false);
    }
  };

  const previewNavList = previewSourceContext === 'campaign' ? queueItems : filteredUploadedPreviewLeads;
  const currentPreviewPos = recipientPreview
    ? previewNavList.findIndex((item) => item.idx === recipientPreview.recipient.idx && item.email === recipientPreview.recipient.email)
    : -1;

  const handleStepPreviewLead = (delta: -1 | 1) => {
    if (currentPreviewPos < 0) return;
    const target = previewNavList[currentPreviewPos + delta];
    if (!target) return;
    const keepTranslated = previewViewMode === 'translated' || previewViewMode === 'compare';
    if (previewSourceContext === 'campaign') {
      void handleOpenRecipientPreview(target, keepTranslated);
    } else {
      void handleOpenUploadedLeadPreview(target, keepTranslated);
    }
  };

  const handleExportCsv = async (status: 'all' | 'sent' | 'failed') => {
    if (!activeCampaign) return;
    try {
      await downloadCampaignReportCsv(activeCampaign.id, status, activeCampaign.name);
      showToast(`Downloaded ${status} recipients CSV report.`);
    } catch (err: any) {
      showToast(err?.message || 'Export failed.');
    }
  };

  const handleDeleteCloudFile = async (file: CloudFileRecord) => {
    setDeletingFileId(file.id);
    try {
      const ok = await deleteCloudFile(file.id);
      if (ok) {
        if (selectedCloudFile?.id === file.id) {
          setSelectedCloudFile(null);
          setConfirmDeleteSelectedFile(false);
        }
        setConfirmDeleteFileId(null);
        setCloudFiles((prev) => prev.filter((item) => item.id !== file.id));
        showToast(`Deleted "${file.originalName}" from cloud (freed ${file.sizeFormatted}).`);
      } else {
        showToast(`Could not delete "${file.originalName}".`);
      }
    } finally {
      setDeletingFileId(null);
    }
  };

  const handleDeleteAllCloudFiles = async () => {
    if (!confirmDeleteAllFiles) {
      setConfirmDeleteAllFiles(true);
      setTimeout(() => setConfirmDeleteAllFiles(false), 5000);
      return;
    }
    setConfirmDeleteAllFiles(false);
    setDeletingAllFiles(true);
    try {
      const res = await deleteAllCloudFiles();
      if (res?.success) {
        setSelectedCloudFile(null);
        setConfirmDeleteSelectedFile(false);
        setConfirmDeleteFileId(null);
        setCloudFiles([]);
        showToast(
          `Deleted ${res.deletedCount} cloud file${res.deletedCount === 1 ? '' : 's'} (freed ${res.freedFormatted}).`
        );
      } else {
        showToast('Could not delete saved cloud files.');
      }
    } finally {
      setDeletingAllFiles(false);
    }
  };

  const handleDeleteCampaign = async (id: string, removeSourceFile: boolean = alsoDeleteSourceFile) => {
    try {
      const res = await deleteSmtpCampaign(id, removeSourceFile);
      const removedCampaign = campaigns.find((c) => c.id === id) || (activeCampaign?.id === id ? activeCampaign : undefined);
      if (res.deletedCloudFile && removedCampaign?.cloudFileId && selectedCloudFile?.id === removedCampaign.cloudFileId) {
        setSelectedCloudFile(null);
      }
      if (activeCampaign?.id === id) {
        setActiveCampaign(null);
        setQueueItems([]);
        setQueueTotal(0);
        setConfirmDeleteActiveCampaign(false);
      }
      setConfirmDeleteCampaignId(null);
      await Promise.all([refreshCampaigns(), refreshCloudFiles()]);
      showToast(
        res.deletedCloudFile
          ? 'Deleted campaign and its source email file from cloud.'
          : 'Campaign deleted from cloud.'
      );
    } catch (err: any) {
      showToast(err?.message || 'Could not delete campaign.');
    }
  };

  const handleClearFinishedCampaigns = async () => {
    if (finishedCampaigns.length === 0 || clearingFinished) return;
    if (!confirmClearFinished) {
      setConfirmClearFinished(true);
      setTimeout(() => setConfirmClearFinished(false), 5000);
      return;
    }
    setConfirmClearFinished(false);
    setClearingFinished(true);
    try {
      let deletedCount = 0;
      let deletedFiles = 0;
      for (const c of finishedCampaigns) {
        try {
          const res = await deleteSmtpCampaign(c.id, alsoDeleteSourceFile);
          deletedCount++;
          if (res.deletedCloudFile) deletedFiles++;
          if (activeCampaign?.id === c.id) {
            setActiveCampaign(null);
            setQueueItems([]);
            setQueueTotal(0);
          }
          if (res.deletedCloudFile && selectedCloudFile?.id === c.cloudFileId) {
            setSelectedCloudFile(null);
          }
        } catch {
          // continue deleting remaining finished campaigns
        }
      }
      await Promise.all([refreshCampaigns(), refreshCloudFiles()]);
      showToast(
        deletedFiles > 0
          ? `Cleared ${deletedCount} campaign(s) and ${deletedFiles} source email file(s) from cloud.`
          : `Cleared ${deletedCount} campaign(s) from cloud.`
      );
    } finally {
      setClearingFinished(false);
    }
  };

  const handleResetNewCampaign = () => {
    setCampaignName('');
    setSelectedCloudFile(null);
    setPasteText('');
    setActiveCampaign(null);
    setQueueItems([]);
    setQueueTotal(0);
    setStep('recipients');
  };

  const stepsMeta: Array<{ key: StepKey; num: string; label: string; meta: string; done: boolean }> = [
    {
      key: 'recipients',
      num: '1',
      label: 'Recipients',
      meta: selectedCloudFile
        ? `${selectedCloudFile.totalLines.toLocaleString()} lines`
        : estimatedPastedLines > 0
        ? `${estimatedPastedLines.toLocaleString()} pasted`
        : 'Upload to cloud',
      done: hasRecipientsReady || Boolean(activeCampaign),
    },
    {
      key: 'message',
      num: '2',
      label: 'Message',
      meta: autoTranslate ? 'Auto-translate on' : 'Original only',
      done: Boolean(subject.trim() && activeBody.trim()),
    },
    {
      key: 'smtp',
      num: '3',
      label: 'SMTP',
      meta:
        dispatchMode === 'logger'
          ? 'Dry run'
          : activeRelays.length > 0
          ? `${activeRelays.length} server${activeRelays.length > 1 ? 's' : ''}`
          : 'Not set',
      done: dispatchMode === 'logger' || activeRelays.length > 0,
    },
    {
      key: 'send',
      num: '4',
      label: 'Send',
      meta: activeCampaign
        ? activeCampaign.status === 'sending'
          ? `${activeCampaign.sendPercent}% sent`
          : activeCampaign.status === 'processing' || activeCampaign.status === 'translating'
          ? `${activeCampaign.processPercent}%`
          : phaseLabel(activeCampaign.status).text
        : 'Queue & run',
      done: activeCampaign?.status === 'completed',
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-2 sm:px-4 py-4 space-y-6 text-slate-100">
      {/* Clean Workspace Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            SMTP Inbox Sender
          </h1>
          <p className="text-sm text-slate-400 tabular-nums">
            Up to {dailyLimit.toLocaleString()} emails/day
            <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
            Cloud list processing &amp; language translation
            <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
            Sequential one-by-one sending
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void refreshCampaigns();
              setIsHistoryOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-200 bg-slate-900 border border-slate-800 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 tabular-nums"
          >
            <History className="w-4 h-4 text-slate-400" />
            <span>Campaigns ({campaigns.length})</span>
          </button>
          <button
            type="button"
            onClick={handleResetNewCampaign}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Campaign</span>
          </button>
        </div>
      </div>

      {/* 4-Step Interactive Navigation Bar */}
      <nav aria-label="Campaign steps" className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {stepsMeta.map((item) => {
          const isActive = step === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setStep(item.key)}
              className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors ${
                isActive
                  ? 'bg-slate-900 border-blue-500/70 text-white'
                  : 'bg-slate-950/60 border-slate-800/90 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 tabular-nums ${
                    isActive
                      ? 'bg-blue-600 text-white'
                      : item.done
                      ? 'bg-emerald-500/20 text-emerald-400'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {item.done && !isActive ? <Check className="w-3.5 h-3.5" /> : item.num}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{item.label}</div>
                  <div className="text-xs text-slate-500 truncate tabular-nums">{item.meta}</div>
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* =================================================================== */}
      {/* STEP 1: RECIPIENTS (AUTO-SAVED TO CLOUD)                            */}
      {/* =================================================================== */}
      {step === 'recipients' && (
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">1. Upload recipients to cloud</h2>
              <p className="text-sm text-slate-400 mt-0.5">
                Files are stored directly on the server so large lists (50,000+ emails) clean, detect countries, and translate without slowing your browser.
              </p>
            </div>
            <div className="inline-flex p-1 bg-slate-950 border border-slate-800 rounded-lg shrink-0">
              {(['upload', 'cloud', 'paste'] as SourceMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setSourceMode(m);
                    if (m === 'cloud') void refreshCloudFiles();
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sourceMode === m
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m === 'upload' ? 'Upload File' : m === 'cloud' ? 'Cloud Files' : 'Paste Emails'}
                </button>
              ))}
            </div>
          </div>

          {/* Organized Transferred Workspace Feeds Queue */}
          {normalizedFeedBatches.length > 0 && (
            <div className="bg-slate-950/90 border border-blue-500/30 rounded-xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900/90 border-b border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white">
                      Workspace Transferred Feeds
                    </span>
                    <span className="px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs font-mono tabular-nums">
                      {checkedUniqueFeedLeads.length.toLocaleString()} checked unique
                    </span>
                    <span className="text-xs text-slate-400">
                      from {normalizedFeedBatches.length} feed{normalizedFeedBatches.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Select/uncheck individual emails or feed batches before loading them into your campaign recipients.
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowTransferredQueue((v) => !v)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
                  >
                    {showTransferredQueue ? 'Hide Queue' : 'Show Queue'}
                  </button>
                  {onClearTransferredBatches && transferredBatches.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onClearTransferredBatches();
                        setExcludedFeedRowKeys(new Set());
                      }}
                      className="px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:text-white bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/30 rounded-lg transition-colors"
                    >
                      Clear Queue
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingTransferred || checkedUniqueFeedLeads.length === 0}
                    onClick={handleSaveTransferredToCloud}
                    className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {savingTransferred ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cloud className="w-3.5 h-3.5" />}
                    <span>Load Checked to Campaign ({checkedUniqueFeedLeads.length.toLocaleString()})</span>
                  </button>
                </div>
              </div>

              {showTransferredQueue && (
                <div className="p-4 space-y-3">
                  {/* Feed Batch Pills (check/uncheck whole group, filter, or remove) */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveFeedBatchFilter('all')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        activeFeedBatchFilter === 'all'
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-600'
                      }`}
                    >
                      All Feeds ({normalizedFeedBatches.length})
                    </button>
                    {normalizedFeedBatches.map((batch) => {
                      const batchCheckedCount = batch.leads.filter(
                        (l) => !excludedFeedRowKeys.has(makeFeedRowKey(batch.id, l.email))
                      ).length;
                      const allBatchChecked = batch.leads.length > 0 && batchCheckedCount === batch.leads.length;
                      const isActiveFilter = activeFeedBatchFilter === batch.id;
                      return (
                        <div
                          key={batch.id}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border transition-colors ${
                            isActiveFilter
                              ? 'bg-blue-950/70 border-blue-500 text-white'
                              : 'bg-slate-900 border-slate-700 text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={allBatchChecked}
                            onChange={() => handleToggleBatchAll(batch)}
                            title={allBatchChecked ? `Uncheck all in ${batch.label}` : `Select all in ${batch.label}`}
                            className="rounded border-slate-600 bg-slate-950 text-blue-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => setActiveFeedBatchFilter(isActiveFilter ? 'all' : batch.id)}
                            className="text-left font-medium hover:text-white truncate max-w-[200px]"
                            title={`Filter by ${batch.label}`}
                          >
                            {batch.label}
                          </button>
                          <span className="text-[11px] font-mono text-blue-300">
                            {batchCheckedCount}/{batch.leads.length}
                          </span>
                          {onRemoveTransferredBatch && batch.id !== 'workspace_leads' && (
                            <button
                              type="button"
                              onClick={() => onRemoveTransferredBatch(batch.id)}
                              className="text-slate-500 hover:text-rose-400 ml-0.5"
                              title={`Remove ${batch.label} from queue`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Search + Select All / Uncheck All Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={feedSearchQuery}
                        onChange={(e) => setFeedSearchQuery(e.target.value)}
                        placeholder="Search transferred email, category, company, country..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-900 border border-slate-700 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-400 font-mono">
                        {checkedVisibleFeedRows.length.toLocaleString()} / {filteredFeedRows.length.toLocaleString()} shown checked
                      </span>
                      <button
                        type="button"
                        onClick={handleSelectAllVisibleFeedRows}
                        className="px-2.5 py-1 rounded bg-blue-900/40 hover:bg-blue-800 text-blue-300 border border-blue-700/50 text-[11px] font-semibold transition"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={handleUncheckAllVisibleFeedRows}
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-[11px] font-semibold transition"
                      >
                        Uncheck All
                      </button>
                    </div>
                  </div>

                  {/* Organized Preview Table */}
                  <div className="max-h-64 overflow-auto border border-slate-800 rounded-lg bg-slate-900/60">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-950/95 text-slate-400 uppercase font-mono text-[10px] border-b border-slate-800">
                        <tr>
                          <th className="py-2 px-3 w-9">
                            <input
                              type="checkbox"
                              checked={filteredFeedRows.length > 0 && checkedVisibleFeedRows.length === filteredFeedRows.length}
                              onChange={() =>
                                checkedVisibleFeedRows.length === filteredFeedRows.length
                                  ? handleUncheckAllVisibleFeedRows()
                                  : handleSelectAllVisibleFeedRows()
                              }
                              className="rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                            />
                          </th>
                          <th className="py-2 px-3">Email</th>
                          <th className="py-2 px-3">Category / Group</th>
                          <th className="py-2 px-3">Company</th>
                          <th className="py-2 px-3">Country</th>
                          <th className="py-2 px-3">Source Feed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredFeedRows.slice(0, 200).map((row, idx) => {
                          const checked = !excludedFeedRowKeys.has(makeFeedRowKey(row.batchId, row.lead.email));
                          return (
                            <tr
                              key={`${row.batchId}-${row.lead.email}-${idx}`}
                              className={`hover:bg-slate-800/40 transition-colors ${!checked ? 'opacity-50' : ''}`}
                            >
                              <td className="py-1.5 px-3 w-9">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleFeedRow(row.batchId, row.lead.email)}
                                  className="rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                                />
                              </td>
                              <td className="py-1.5 px-3 font-mono text-blue-300 truncate max-w-[220px]">
                                {row.lead.email}
                              </td>
                              <td className="py-1.5 px-3 text-slate-300 truncate max-w-[160px]">
                                {row.lead.feedGroup || row.lead.role || '—'}
                              </td>
                              <td className="py-1.5 px-3 text-slate-300 truncate max-w-[160px]">
                                {row.lead.companyName || '—'}
                              </td>
                              <td className="py-1.5 px-3 text-slate-400 truncate max-w-[110px]">
                                {row.lead.country && row.lead.country !== 'N/A' ? row.lead.country : '—'}
                              </td>
                              <td className="py-1.5 px-3 text-slate-400 truncate max-w-[140px]">
                                {row.sourceTool}
                              </td>
                            </tr>
                          );
                        })}
                        {filteredFeedRows.length > 200 && (
                          <tr>
                            <td colSpan={6} className="py-2 px-3 text-center text-[11px] text-slate-400 font-mono bg-slate-950/60">
                              Showing first 200 of {filteredFeedRows.length.toLocaleString()} rows · All {checkedUniqueFeedLeads.length.toLocaleString()} checked leads will load when clicked.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Campaign Name */}
          <div className="max-w-md">
            <label htmlFor="cmp-name" className="block text-sm font-medium text-slate-300 mb-1.5">
              Campaign name
            </label>
            <input
              id="cmp-name"
              type="text"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              placeholder="e.g. Europe B2B Outreach — December"
              className="w-full px-3.5 py-2.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          {/* Source Mode A: File Upload Dropzone */}
          {sourceMode === 'upload' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleFileUpload(f);
              }}
              className={`border border-dashed rounded-xl p-10 text-center transition-colors ${
                isDragging
                  ? 'border-blue-500 bg-blue-500/5'
                  : 'border-slate-700 bg-slate-950/60 hover:border-slate-600'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,.tsv,.xlsx,.xls"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileUpload(f);
                  e.target.value = '';
                }}
              />
              {isUploading ? (
                <div className="max-w-sm mx-auto space-y-3">
                  <Loader2 className="w-7 h-7 text-blue-400 animate-spin mx-auto" />
                  <div className="text-sm font-medium text-white tabular-nums">
                    Uploading to cloud… {uploadPercent}%
                  </div>
                  <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 transition-transform origin-left duration-150"
                      style={{ transform: `scaleX(${Math.max(0.05, uploadPercent / 100)})` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <Upload className="w-8 h-8 text-slate-400 mx-auto" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-white">
                      Drop your email list here, or choose a file
                    </p>
                    <p className="text-xs text-slate-400">
                      Supports TXT, CSV, TSV, XLSX, XLS · Optional columns: email, name, company, country, phone
                    </p>
                  </div>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
                    >
                      <FileText className="w-4 h-4" />
                      <span>Choose File</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Source Mode B: Existing Cloud Files */}
          {sourceMode === 'cloud' && (
            <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/60">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800">
                <span className="text-xs font-medium text-slate-400 tabular-nums">
                  {cloudFiles.length} saved file{cloudFiles.length === 1 ? '' : 's'} in cloud storage
                  {totalCloudFileBytes > 0 && (
                    <>
                      <span className="mx-1.5 text-slate-600">·</span>
                      <span className="text-slate-300">{formatBytes(totalCloudFileBytes)} used</span>
                    </>
                  )}
                </span>
                <div className="flex items-center gap-2.5 flex-wrap">
                  {cloudFiles.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCheckedCloudFileIds(new Set(cloudFiles.map((f) => f.id)))}
                        className="px-2 py-1 text-[11px] font-medium text-blue-300 bg-blue-900/30 hover:bg-blue-900/50 border border-blue-700/40 rounded transition-colors whitespace-nowrap"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setCheckedCloudFileIds(new Set())}
                        className="px-2 py-1 text-[11px] font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded transition-colors whitespace-nowrap"
                      >
                        Uncheck All
                      </button>
                      {checkedCloudFileIds.size > 0 && (
                        <button
                          type="button"
                          disabled={isMergingCloudFiles}
                          onClick={() => void handleCombineAndLoadCloudFiles()}
                          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          {isMergingCloudFiles ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Cloud className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {checkedCloudFileIds.size === 1
                              ? 'Load Checked File'
                              : `Combine & Load (${checkedCloudFileIds.size})`}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                  {cloudFiles.length > 0 && (
                    <button
                      type="button"
                      disabled={deletingAllFiles}
                      onClick={() => void handleDeleteAllCloudFiles()}
                      className={`inline-flex items-center gap-1.5 text-xs transition-colors whitespace-nowrap disabled:opacity-50 ${
                        confirmDeleteAllFiles
                          ? 'text-rose-300 font-semibold'
                          : 'text-slate-400 hover:text-rose-400'
                      }`}
                    >
                      {deletingAllFiles ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>{confirmDeleteAllFiles ? 'Confirm delete all' : 'Delete all'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void refreshCloudFiles()}
                    className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingCloudFiles ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>
              {cloudFiles.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">
                  No cloud files saved yet. Switch to Upload File to add your email list.
                </div>
              ) : (
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80">
                  {cloudFiles.map((f) => {
                    const isSelected = selectedCloudFile?.id === f.id;
                    const isCheckedForMerge = checkedCloudFileIds.has(f.id);
                    const isConfirming = confirmDeleteFileId === f.id;
                    const isDeleting = deletingFileId === f.id;
                    return (
                      <div
                        key={f.id}
                        className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
                          isSelected ? 'bg-blue-600/15 text-white' : isCheckedForMerge ? 'bg-slate-900/90 text-white' : 'hover:bg-slate-900 text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isCheckedForMerge}
                          onChange={() => {
                            setCheckedCloudFileIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(f.id)) next.delete(f.id);
                              else next.add(f.id);
                              return next;
                            });
                          }}
                          title="Check file to combine & load multiple sorted lists"
                          className="rounded border-slate-600 bg-slate-950 text-blue-500 focus:ring-0 w-4 h-4 cursor-pointer shrink-0"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCloudFile(f);
                            setConfirmDeleteSelectedFile(false);
                            if (!campaignName.trim()) {
                              setCampaignName(f.originalName.replace(/\.[^.]+$/, ''));
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-sm font-medium truncate">{f.originalName}</div>
                          <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                            {f.totalLines.toLocaleString()} lines
                            <span className="mx-1.5 text-slate-600">·</span>
                            {f.sizeFormatted}
                            <span className="mx-1.5 text-slate-600">·</span>
                            {new Date(f.createdAt).toLocaleDateString()}
                          </div>
                        </button>
                        <div className="flex items-center gap-3 shrink-0">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteCloudFile(f)}
                                className="px-2 py-1 text-xs font-medium text-white bg-rose-600 hover:bg-rose-500 rounded transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                {isDeleting ? 'Deleting…' : 'Confirm delete'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteFileId(null)}
                                className="text-xs text-slate-400 hover:text-white whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCloudFile(f);
                                  setConfirmDeleteSelectedFile(false);
                                  if (!campaignName.trim()) {
                                    setCampaignName(f.originalName.replace(/\.[^.]+$/, ''));
                                  }
                                }}
                                className={`text-xs font-medium whitespace-nowrap ${
                                  isSelected ? 'text-blue-400' : 'text-slate-400 hover:text-white'
                                }`}
                              >
                                {isSelected ? 'Selected' : 'Select'}
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteFileId(f.id)}
                                title={`Delete ${f.originalName} from cloud (${f.sizeFormatted})`}
                                aria-label={`Delete ${f.originalName} from cloud`}
                                className="p-1.5 text-slate-500 hover:text-rose-400 rounded transition-colors disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Source Mode C: Paste Emails */}
          {sourceMode === 'paste' && (
            <div className="space-y-2">
              <textarea
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'Paste one email per line, or CSV rows:\nanna.schmidt@nordic-tools.de, Anna Schmidt, Nordic Tools, Germany\njean.dupont@atelier-lyon.fr, Jean Dupont, Atelier Lyon, France'}
                className="w-full px-3.5 py-3 text-sm font-mono bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
              <div className="text-xs text-slate-400 tabular-nums">
                {estimatedPastedLines.toLocaleString()} line{estimatedPastedLines === 1 ? '' : 's'} with emails · Automatically saved to cloud when you continue.
              </div>
            </div>
          )}

          {/* Selected Cloud File Header */}
          {selectedCloudFile && (
            <div className="pt-4 border-t border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-sm font-medium text-white truncate">
                    {selectedCloudFile.originalName}
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                    {selectedCloudFile.totalLines.toLocaleString()} lines · {selectedCloudFile.sizeFormatted} · Saved in cloud
                  </span>
                </div>
                <div className="flex items-center gap-3 self-start sm:self-auto shrink-0">
                  {confirmDeleteSelectedFile ? (
                    <>
                      <button
                        type="button"
                        disabled={deletingFileId === selectedCloudFile.id}
                        onClick={() => void handleDeleteCloudFile(selectedCloudFile)}
                        className="px-2 py-1 text-xs font-medium text-white bg-rose-600 hover:bg-rose-500 rounded transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        {deletingFileId === selectedCloudFile.id ? 'Deleting…' : 'Confirm delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSelectedFile(false)}
                        className="text-xs text-slate-400 hover:text-white whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setSelectedCloudFile(null)}
                        className="text-xs text-slate-400 hover:text-white whitespace-nowrap"
                      >
                        Unselect
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSelectedFile(true)}
                        className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-rose-400 whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete from cloud</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Small Scrollable Uploaded Leads Session Table */}
          {(selectedCloudFile || uploadedPreviewLeads.length > 0) && (
            <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/60">
              <div className="px-4 py-2.5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300 tabular-nums">
                  <span className="font-medium text-white">Uploaded leads</span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-slate-400">
                    {loadingCloudLeads
                      ? 'Reading & verifying preview…'
                      : `${filteredUploadedPreviewLeads.length.toLocaleString()} shown${
                          uploadedCloudLeadsTruncated && selectedCloudFile
                            ? ` of ${selectedCloudFile.totalLines.toLocaleString()} lines`
                            : ''
                        }`}
                  </span>
                  {!loadingCloudLeads &&
                    selectedCloudFile &&
                    cloudLeadsRemovedSummary &&
                    (cloudLeadsRemovedSummary.bots > 0 ||
                      cloudLeadsRemovedSummary.deadDomains > 0 ||
                      cloudLeadsRemovedSummary.invalid > 0 ||
                      (cloudLeadsRemovedSummary.previouslySent || 0) > 0 ||
                      (cloudLeadsRemovedSummary.customExcluded || 0) > 0) && (
                      <>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="text-slate-500">
                          Excluded{' '}
                          {[
                            (cloudLeadsRemovedSummary.customExcluded || 0) > 0
                              ? `${cloudLeadsRemovedSummary.customExcluded} on exclusion list`
                              : '',
                            (cloudLeadsRemovedSummary.previouslySent || 0) > 0
                              ? `${cloudLeadsRemovedSummary.previouslySent} already sent`
                              : '',
                            cloudLeadsRemovedSummary.deadDomains > 0
                              ? `${cloudLeadsRemovedSummary.deadDomains} dead domain`
                              : '',
                            cloudLeadsRemovedSummary.bots > 0
                              ? `${cloudLeadsRemovedSummary.bots} bot`
                              : '',
                            cloudLeadsRemovedSummary.invalid > 0
                              ? `${cloudLeadsRemovedSummary.invalid} invalid`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        </span>
                      </>
                    )}
                  {!selectedCloudFile && excludeCustomList && pastedCustomExcludedCount > 0 && (
                    <>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className="text-slate-500">
                        Excluded {pastedCustomExcludedCount} on exclusion list
                      </span>
                    </>
                  )}
                </div>
                <div className="relative sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={uploadedLeadsSearch}
                    onChange={(e) => setUploadedLeadsSearch(e.target.value)}
                    placeholder="Filter role, name, company, country…"
                    className="w-full pl-8 pr-2.5 py-1 text-xs bg-slate-900 border border-slate-800 rounded-md text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="max-h-64 overflow-y-auto overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-950 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="text-right font-medium px-3 py-2 w-10">#</th>
                      <th className="text-left font-medium px-3 py-2">Role</th>
                      <th className="text-left font-medium px-3 py-2">First name</th>
                      <th className="text-left font-medium px-3 py-2">Last name</th>
                      <th className="text-left font-medium px-3 py-2">Company</th>
                      <th className="text-left font-medium px-3 py-2">Email</th>
                      <th className="text-left font-medium px-3 py-2">Country</th>
                      <th className="text-right font-medium px-3 py-2">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {loadingCloudLeads && uploadedPreviewLeads.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                          <Loader2 className="w-4 h-4 animate-spin inline-block mr-2 text-blue-400" />
                          Loading leads…
                        </td>
                      </tr>
                    ) : filteredUploadedPreviewLeads.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                          No leads match this filter.
                        </td>
                      </tr>
                    ) : (
                      filteredUploadedPreviewLeads.map((lead) => (
                        <tr key={`${lead.idx}-${lead.email}`} className="hover:bg-slate-900/80">
                          <td className="px-3 py-2 text-right font-mono text-slate-500 tabular-nums">
                            {lead.idx + 1}
                          </td>
                          <td
                            className={`px-3 py-2 whitespace-nowrap truncate max-w-[130px] ${
                              (lead.role || '').startsWith('Role') ? 'text-amber-300' : 'text-slate-300'
                            }`}
                            title={lead.role || 'Personal'}
                          >
                            {lead.role || 'Personal'}
                          </td>
                          <td className="px-3 py-2 text-slate-200 whitespace-nowrap truncate max-w-[120px]">
                            {lead.firstName || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-200 whitespace-nowrap truncate max-w-[120px]">
                            {lead.lastName || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-300 whitespace-nowrap truncate max-w-[150px]">
                            {lead.company || '—'}
                          </td>
                          <td className="px-3 py-2 font-mono text-white whitespace-nowrap truncate max-w-[200px]">
                            {lead.email}
                          </td>
                          <td className="px-3 py-2 text-slate-400 whitespace-nowrap">
                            {lead.country}
                            {lead.language && lead.language !== 'English' ? (
                              <span className="text-slate-500"> · {lead.language}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleOpenUploadedLeadPreview(lead, false)}
                              className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" />
                              <span>View / Translate</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Name Arrangement & Optional Filters */}
          <div className="pt-4 border-t border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-200">Username name arrangement</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Automatically arranges <span className="font-mono text-slate-300">firstname.lastname@</span>,{' '}
                  <span className="font-mono text-slate-300">lastname.firstname@</span>, and{' '}
                  <span className="font-mono text-slate-300">initial.lastname@</span>, and generates company names from the domain.
                </p>
              </div>
              <div className="inline-flex p-1 bg-slate-950 border border-slate-800 rounded-lg shrink-0 self-start sm:self-auto">
                {(
                  [
                    { key: 'auto', label: 'Auto-detect' },
                    { key: 'first_last', label: 'First.Last' },
                    { key: 'last_first', label: 'Last.First' },
                  ] as Array<{ key: NameOrderMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setNameOrder(opt.key)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      nameOrder === opt.key
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-4 items-center text-sm text-slate-300">
              <div className="inline-flex items-center gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludePreviouslySent}
                    onChange={(e) => setExcludePreviouslySent(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    Exclude previously sent receipts (optional){' '}
                    <span className="text-xs text-slate-500 tabular-nums">
                      ({excludedTotalCount.toLocaleString()} in history)
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    void refreshExclusions(exclusionsSearch);
                    setExclusionsModalOpen(true);
                  }}
                  className="text-xs text-blue-400 hover:text-blue-300 underline ml-1 whitespace-nowrap"
                >
                  Manage list
                </button>
              </div>
              <div className="inline-flex items-center gap-2">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeCustomList}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setExcludeCustomList(next);
                      if (next) setShowCustomExclusionBox(true);
                    }}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
                  />
                  <span>
                    Exclude pasted email list{' '}
                    <span className="text-xs text-slate-500 tabular-nums">
                      ({parsedCustomExclusionEmails.length.toLocaleString()})
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowCustomExclusionBox((v) => !v)}
                  className="text-xs text-blue-400 hover:text-blue-300 underline ml-1 whitespace-nowrap"
                >
                  {showCustomExclusionBox ? 'Hide box' : 'Edit list'}
                </button>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDeadDomains}
                  onChange={(e) => setSkipDeadDomains(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
                />
                <span>Skip dead domains (verify live DNS MX)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipRoleBased}
                  onChange={(e) => setSkipRoleBased(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
                />
                <span>Skip generic role addresses (info@, support@, sales@)</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipFreeProviders}
                  onChange={(e) => setSkipFreeProviders(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
                />
                <span>Skip free webmail (gmail, yahoo, outlook)</span>
              </label>
            </div>

            {(excludeCustomList || showCustomExclusionBox) && (
              <div className="mt-3 border border-slate-800 bg-slate-950/70 rounded-xl p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-300">
                    <span className="font-medium text-white">Exclusion list</span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span className="text-slate-400 tabular-nums">
                      {parsedCustomExclusionEmails.length.toLocaleString()} address
                      {parsedCustomExclusionEmails.length === 1 ? '' : 'es'} detected
                    </span>
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span className={excludeCustomList ? 'text-emerald-400' : 'text-amber-400'}>
                      {excludeCustomList
                        ? 'Active — excluded from preview & campaigns'
                        : 'Paused — check "Exclude pasted email list" to block sending'}
                    </span>
                  </div>
                  {customExclusionText.trim() && (
                    <button
                      type="button"
                      onClick={() => setCustomExclusionText('')}
                      className="text-xs text-slate-400 hover:text-rose-400"
                    >
                      Clear box
                    </button>
                  )}
                </div>
                <textarea
                  value={customExclusionText}
                  onChange={(e) => setCustomExclusionText(e.target.value)}
                  rows={4}
                  placeholder={
                    'Paste emails to suppress when checked (one per line, comma, or semicolon separated):\nblocked@company.com\nJohn Doe <skip@domain.org>'
                  }
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-900 border border-slate-800 rounded-lg text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
          </div>

          {/* Step Footer */}
          <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-4">
            <span className="text-xs text-slate-500">
              Duplicates, bot usernames (noreply, mailer-daemon), dead domains, and wrong/typo emails are filtered automatically.
            </span>
            <button
              type="button"
              disabled={!hasRecipientsReady || isUploading}
              onClick={() => void handleContinueFromRecipients()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              <span>Continue to Message</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* STEP 2: MESSAGE & AUTO-TRANSLATION                                  */}
      {/* =================================================================== */}
      {step === 'message' && (
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">2. Compose message &amp; languages</h2>
              <p className="text-sm text-slate-400 mt-0.5">
                Write your master email once in English. When cloud processing runs, each recipient&apos;s country language is translated and assigned automatically.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <select
                aria-label="Load starter template"
                defaultValue=""
                onChange={(e) => {
                  const tpl = EMAIL_TEMPLATES.find((t) => t.id === e.target.value);
                  if (!tpl) return;
                  setSubject(tpl.subject);
                  setBodyMode(tpl.bodyMode);
                  if (tpl.bodyMode === 'html') setHtmlBody(tpl.content);
                  else setPlainBody(tpl.content);
                  e.target.value = '';
                  showToast(`Loaded "${tpl.name}" template.`);
                }}
                className="px-3 py-2 text-xs font-medium bg-slate-950 border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="" disabled>Load template…</option>
                {EMAIL_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <div className="inline-flex p-1 bg-slate-950 border border-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setBodyMode('plain')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    bodyMode === 'plain' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Plain Text
                </button>
                <button
                  type="button"
                  onClick={() => setBodyMode('html')}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    bodyMode === 'html' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  HTML
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left: Editor */}
            <div className="lg:col-span-7 space-y-4">
              <div>
                <label htmlFor="email-subject" className="block text-sm font-medium text-slate-300 mb-1.5">
                  Subject line
                </label>
                <input
                  ref={subjectInputRef}
                  id="email-subject"
                  type="text"
                  value={subject}
                  onFocus={() => {
                    lastFocusedFieldRef.current = 'subject';
                  }}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Partnership inquiry for [[-Company-]]"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* G-Merge & Variable Shortcode Insert Bar */}
              <div className="p-3 bg-slate-950 border border-slate-800 rounded-xl space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    Insert shortcode into Subject or Message
                  </span>
                  <div className="inline-flex p-0.5 bg-slate-900 border border-slate-800 rounded-md">
                    <button
                      type="button"
                      onClick={() => setMergeSyntax('gmerge')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        mergeSyntax === 'gmerge' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      G-Merge [[-...-]]
                    </button>
                    <button
                      type="button"
                      onClick={() => setMergeSyntax('curly')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                        mergeSyntax === 'curly' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Curly {'{{...}}'}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(mergeSyntax === 'gmerge' ? GMERGE_SHORTCODES : CURLY_SHORTCODES).map((v) => (
                    <button
                      key={v.token}
                      type="button"
                      onClick={() => insertVariable(v.token)}
                      title={v.hint}
                      className="px-2 py-1 text-[11px] font-mono text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 rounded transition-colors whitespace-nowrap"
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">
                  Both <span className="font-mono text-slate-400">[[-...-]]</span> and{' '}
                  <span className="font-mono text-slate-400">{'{{...}}'}</span> codes work automatically in Subject, Body, and HTML attachments. Use{' '}
                  <span className="font-mono text-slate-400">[[-Field-:Fallback]]</span> for defaults.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label htmlFor="email-body" className="text-sm font-medium text-slate-300">
                    {bodyMode === 'html' ? 'HTML source' : 'Email message'}
                  </label>
                </div>
                <textarea
                  ref={bodyTextareaRef}
                  id="email-body"
                  rows={12}
                  value={activeBody}
                  onFocus={() => {
                    lastFocusedFieldRef.current = 'body';
                  }}
                  onChange={(e) => setActiveBody(e.target.value)}
                  placeholder={bodyMode === 'html' ? '<!DOCTYPE html>...' : 'Hi [[-FirstName-:Partner]],\n\nWe are reaching out to [[-Company-]] ([[-Domain-]])...'}
                  className={`w-full px-3.5 py-3 text-sm bg-slate-950 border border-slate-800 rounded-xl text-slate-100 placeholder-slate-500 focus:outline-none focus:border-blue-500 leading-relaxed ${
                    bodyMode === 'html' ? 'font-mono text-xs' : ''
                  }`}
                />
              </div>

              {/* Attachments, Embedded Images & Online File Share */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={attachmentInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleAddAttachments(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={embeddedImageInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp,image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleEmbedInlineImages(e.target.files);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => attachmentInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors"
                  >
                    <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                    <span>Add attachment</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => embeddedImageInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-blue-400" />
                    <span>Embed image</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void refreshSharedFiles();
                      setShareModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Online File Share</span>
                  </button>
                  <span className="text-xs text-slate-500">Max 15 MB attached · 250 MB hosted</span>
                </div>
                <div className="w-full flex flex-col gap-1.5">
                  <label className="w-full inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={encryptAttachments}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setEncryptAttachments(next);
                        setAttachments((prev) =>
                          prev.map((a) => (a.inline ? a : { ...a, encryptForRecipient: next }))
                        );
                      }}
                      className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
                    />
                    <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>
                      Encrypt all attachments (AES-256-GCM + SHA-256 · auto-opens only for <span className="font-mono text-slate-200">[[-Email-]]</span>, no password)
                    </span>
                  </label>
                  <label className="w-full inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={zipAttachments}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setZipAttachments(next);
                        setAttachments((prev) =>
                          prev.map((a) =>
                            a.inline || /\.zip$/i.test(a.filename) || a.contentType === 'application/zip'
                              ? a
                              : { ...a, zipIfNotZipped: next }
                          )
                        );
                      }}
                      className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-blue-500 focus:ring-blue-500"
                    />
                    <Archive className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                    <span>
                      Zip non-zipped attachments automatically (<span className="font-mono text-slate-200">.zip</span>)
                    </span>
                  </label>
                </div>
                {attachments.length > 0 && (
                  <div className="w-full divide-y divide-slate-800/80 border border-slate-800 rounded-lg bg-slate-950/60">
                    {attachments.map((att) => {
                      const canMerge = isMergeableTextAttachment(att);
                      const isZip = /\.zip$/i.test(att.filename) || att.contentType === 'application/zip';
                      return (
                        <div key={att.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                          <span className="text-slate-200 truncate min-w-0">
                            {att.filename}
                            <span className="text-slate-500 ml-2 tabular-nums">
                              {formatBytes(att.size)}
                              {att.inline && att.cid ? ` · Embedded image (cid:${att.cid})` : ''}
                              {canMerge && att.processMergeTags !== false ? ' · G-Merge active' : ''}
                              {!att.inline && att.encryptForRecipient ? ' · Encrypted ([[-Email-]])' : ''}
                              {!att.inline && !isZip && att.zipIfNotZipped ? ' · Auto-ZIP (.zip)' : ''}
                            </span>
                          </span>
                          <div className="flex items-center gap-2.5 shrink-0">
                            {att.inline && att.cid && (
                              <button
                                type="button"
                                onClick={() =>
                                  insertHtmlSnippetAtCursor(
                                    `<img src="cid:${att.cid}" alt="${att.filename.replace(/["<>]/g, '')}" style="max-width:100%;height:auto;border-radius:6px;display:block;margin:12px 0;" />`
                                  )
                                }
                                className="text-[11px] text-blue-400 hover:text-blue-300 whitespace-nowrap"
                              >
                                Insert &lt;img&gt;
                              </button>
                            )}
                            {!att.inline && (
                              <>
                                {!isZip ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAttachments((prev) =>
                                        prev.map((a) =>
                                          a.id === att.id
                                            ? { ...a, zipIfNotZipped: !a.zipIfNotZipped }
                                            : a
                                        )
                                      )
                                    }
                                    className={`text-[11px] inline-flex items-center gap-1 whitespace-nowrap ${
                                      att.zipIfNotZipped
                                        ? 'text-blue-400 hover:text-blue-300'
                                        : 'text-slate-400 hover:text-white'
                                    }`}
                                  >
                                    <Archive className="w-3 h-3" />
                                    <span>{att.zipIfNotZipped ? 'ZIP: On' : 'ZIP: Off'}</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-500 whitespace-nowrap">Already .zip</span>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAttachments((prev) =>
                                      prev.map((a) =>
                                        a.id === att.id
                                          ? { ...a, encryptForRecipient: !a.encryptForRecipient }
                                          : a
                                      )
                                    )
                                  }
                                  className={`text-[11px] inline-flex items-center gap-1 whitespace-nowrap ${
                                    att.encryptForRecipient
                                      ? 'text-emerald-400 hover:text-emerald-300'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>{att.encryptForRecipient ? 'Encrypted: On' : 'Encrypted: Off'}</span>
                                </button>
                              </>
                            )}
                            {canMerge && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPreviewAttachmentModal(att)}
                                  className="text-[11px] text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>Preview merged</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAttachments((prev) =>
                                      prev.map((a) =>
                                        a.id === att.id
                                          ? { ...a, processMergeTags: a.processMergeTags === false }
                                          : a
                                      )
                                    )
                                  }
                                  className="text-[11px] text-slate-400 hover:text-white whitespace-nowrap"
                                >
                                  {att.processMergeTags !== false ? 'Merge: On' : 'Merge: Off'}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                              className="text-slate-500 hover:text-rose-400"
                              aria-label={`Remove ${att.filename}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Optional Sender Identity & Headers (Collapsible) */}
              <div className="border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setShowHeaderSettings((v) => !v)}
                  className="flex items-center justify-between w-full text-left text-sm font-medium text-slate-300 hover:text-white"
                >
                  <span>Sender identity &amp; reply headers (optional)</span>
                  {showHeaderSettings ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </button>
                {showHeaderSettings && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">From name</label>
                      <input
                        type="text"
                        value={headers.senderName}
                        onChange={(e) => setHeaders({ ...headers, senderName: e.target.value })}
                        placeholder="e.g. Alex Morgan"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">From email (defaults to SMTP user)</label>
                      <input
                        type="email"
                        value={headers.fromEmail}
                        onChange={(e) => setHeaders({ ...headers, fromEmail: e.target.value })}
                        placeholder="sales@yourdomain.com"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Reply-To email</label>
                      <input
                        type="email"
                        value={headers.replyTo}
                        onChange={(e) => setHeaders({ ...headers, replyTo: e.target.value })}
                        placeholder="replies@yourdomain.com"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Organization</label>
                      <input
                        type="text"
                        value={headers.organization}
                        onChange={(e) => setHeaders({ ...headers, organization: e.target.value })}
                        placeholder="Your Company Ltd."
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-400 mb-1">List-Unsubscribe (email or URL)</label>
                      <input
                        type="text"
                        value={headers.listUnsubscribe}
                        onChange={(e) => setHeaders({ ...headers, listUnsubscribe: e.target.value })}
                        placeholder="mailto:unsubscribe@yourdomain.com or https://yourdomain.com/unsubscribe"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right: Auto-Translation + Live Preview */}
            <div className="lg:col-span-5 space-y-4">
              <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-2.5">
                <label className="flex items-start justify-between gap-3 cursor-pointer">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-sm font-medium text-white">
                      <Languages className="w-4 h-4 text-blue-400 shrink-0" />
                      <span>Auto-translate by recipient language</span>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Translates each detected language once on the cloud server (no AI API needed) and preserves all merge codes like{' '}
                      <span className="font-mono text-slate-300">[[-Company-]]</span> and{' '}
                      <span className="font-mono text-slate-300">{'{{company}}'}</span> untouched.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoTranslate}
                    onChange={(e) => setAutoTranslate(e.target.checked)}
                    className="mt-1 w-4 h-4 rounded border-slate-700 bg-slate-900 text-blue-600 focus:ring-blue-500 shrink-0"
                  />
                </label>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <span className="font-medium text-slate-200 whitespace-nowrap">Live preview</span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Choose recipient lead"
                      value={safePreviewIdx}
                      onChange={(e) => setPreviewSampleIdx(Number(e.target.value) || 0)}
                      className="max-w-[190px] px-2 py-1 text-[11px] font-mono bg-slate-900 border border-slate-800 rounded text-slate-200 focus:outline-none focus:border-blue-500"
                    >
                      {step2LeadPool.map((p, idx) => (
                        <option key={`${p.email}-${idx}`} value={idx}>
                          {p.email}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const selectedLead: CloudRecipientRecord = {
                          idx: safePreviewIdx,
                          email: previewRendered.meta.email,
                          role: previewRendered.meta.role,
                          firstName: previewRendered.meta.firstName,
                          lastName: previewRendered.meta.lastName,
                          fullName: previewRendered.meta.fullName,
                          company: previewRendered.meta.company,
                          phone: previewRendered.meta.phone,
                          country: previewRendered.meta.country,
                          language: previewRendered.meta.language,
                          status: 'pending',
                        };
                        void handleOpenUploadedLeadPreview(
                          selectedLead,
                          previewRendered.meta.language.toLowerCase() !== 'english'
                        );
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-400 hover:text-blue-300 bg-slate-900 border border-slate-800 rounded whitespace-nowrap"
                    >
                      <Languages className="w-3 h-3" />
                      <span>Translate / Previous</span>
                    </button>
                  </div>
                </div>
                <div className="px-4 py-2 border-b border-slate-800 bg-slate-900/40 text-[11px] text-slate-400 truncate">
                  <span>
                    Role: <span className="text-slate-200">{previewRendered.meta.role}</span>
                  </span>
                  <span className="mx-1.5 text-slate-600">·</span>
                  <span>
                    Name: <span className="text-slate-200">{previewRendered.meta.fullName || '(empty)'}</span>
                  </span>
                  <span className="mx-1.5 text-slate-600">·</span>
                  <span>
                    Company: <span className="text-slate-200">{previewRendered.meta.company || '(webmail)'}</span>
                  </span>
                  <span className="mx-1.5 text-slate-600">·</span>
                  <span className="text-slate-300">{previewRendered.meta.country}</span>
                </div>
                <div className="px-4 py-2.5 border-b border-slate-800 text-xs">
                  <span className="text-slate-500 mr-2">Subject:</span>
                  <span className="text-white font-medium">{previewRendered.subject}</span>
                </div>
                {bodyMode === 'html' ? (
                  <iframe
                    sandbox=""
                    title="HTML email preview"
                    srcDoc={previewRendered.previewBody}
                    className="w-full h-[320px] bg-white"
                  />
                ) : (
                  <pre className="p-4 text-xs text-slate-200 whitespace-pre-wrap font-sans leading-relaxed max-h-[320px] overflow-y-auto">
                    {previewRendered.body || 'Your message preview appears here.'}
                  </pre>
                )}
              </div>
            </div>
          </div>

          {/* Step Footer */}
          <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep('recipients')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-300 hover:text-white bg-slate-950 border border-slate-800 rounded-lg transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <button
              type="button"
              disabled={!subject.trim() && !activeBody.trim()}
              onClick={() => setStep('smtp')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <span>Continue to SMTP</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* STEP 3: SMTP SETUP (50,000/DAY READY) & LAUNCH                      */}
      {/* =================================================================== */}
      {step === 'smtp' && (
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">3. Connect SMTP &amp; sending pace</h2>
              <p className="text-sm text-slate-400 mt-0.5 tabular-nums">
                Load one or multiple SMTP servers with individual send limits (default 50,000/day). The sender automatically switches servers as limits are reached.
              </p>
            </div>
            <div className="inline-flex p-1 bg-slate-950 border border-slate-800 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setDispatchMode('smtp')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  dispatchMode === 'smtp' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Live SMTP Relay
              </button>
              <button
                type="button"
                onClick={() => setDispatchMode('logger')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  dispatchMode === 'logger' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Dry Run (Log Only)
              </button>
            </div>
          </div>

          {dispatchMode === 'logger' ? (
            <div className="p-5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-slate-300 space-y-1">
              <div className="font-medium text-white">Dry run mode active</div>
              <p className="text-xs text-slate-400">
                Your list will still be saved to cloud, cleaned, translated, and dispatched one by one into the campaign report without actually delivering emails over SMTP.
              </p>
            </div>
          ) : (
            <>
              {/* Add / Edit SMTP Server Form */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">
                    {editingRelayId ? 'Edit SMTP server' : 'Add SMTP server'}
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsBulkSmtpOpen(true)}
                      className="text-xs font-medium text-slate-300 hover:text-white px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg transition-colors"
                    >
                      Bulk import
                    </button>
                    <button
                      type="button"
                      disabled={!hasFormSmtpCreds && activeRelays.length === 0}
                      onClick={() => openTestEmailModal()}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-200 hover:text-white px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Send className="w-3.5 h-3.5 text-blue-400" />
                      <span>Send test email</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Provider preset</label>
                    <select
                      value={relayForm.preset}
                      onChange={(e) => handlePresetChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-slate-900 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="custom">Marketing / Custom SMTP</option>
                      {SMTP_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="lg:col-span-2">
                    <label className="block text-xs text-slate-400 mb-1">SMTP host</label>
                    <input
                      type="text"
                      value={relayForm.host}
                      onChange={(e) => setRelayForm({ ...relayForm, host: e.target.value })}
                      placeholder="smtp.yourprovider.com"
                      className="w-full px-3 py-2 text-sm bg-slate-900 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Port</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={relayForm.port}
                        onChange={(e) => {
                          const p = parseInt(e.target.value, 10) || 587;
                          setRelayForm({ ...relayForm, port: p, secure: p === 465 });
                        }}
                        className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-900 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                      />
                      <label className="inline-flex items-center gap-1 text-xs text-slate-400 whitespace-nowrap cursor-pointer">
                        <input
                          type="checkbox"
                          checked={relayForm.secure}
                          onChange={(e) => setRelayForm({ ...relayForm, secure: e.target.checked })}
                          className="rounded border-slate-700 bg-slate-900 text-blue-600"
                        />
                        SSL
                      </label>
                    </div>
                  </div>

                  <div className="lg:col-span-2">
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-400">Username / login</label>
                      <button
                        type="button"
                        disabled={isAutoDetecting || !relayForm.user.includes('@')}
                        onClick={() => void handleAutoDetectSmtp()}
                        className="text-xs text-blue-400 hover:text-blue-300 disabled:opacity-40"
                      >
                        {isAutoDetecting ? 'Detecting…' : 'Auto-detect host'}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={relayForm.user}
                      onChange={(e) => setRelayForm({ ...relayForm, user: e.target.value })}
                      placeholder="sender@yourdomain.com or apikey"
                      className="w-full px-3 py-2 text-sm bg-slate-900 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Password / SMTP key</label>
                    <div className="relative">
                      <input
                        type={showRelayPass ? 'text' : 'password'}
                        value={relayForm.pass}
                        onChange={(e) => setRelayForm({ ...relayForm, pass: e.target.value })}
                        placeholder="••••••••••••"
                        className="w-full px-3 py-2 pr-9 text-sm bg-slate-900 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowRelayPass((v) => !v)}
                        aria-label={showRelayPass ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        {showRelayPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Server daily limit</label>
                    <input
                      type="number"
                      min={1}
                      max={250000}
                      value={relayForm.dailyQuota}
                      onChange={(e) =>
                        setRelayForm({ ...relayForm, dailyQuota: parseInt(e.target.value, 10) || DEFAULT_DAILY_LIMIT })
                      }
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-900 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="text-xs">
                    {testResult ? (
                      <span className={`inline-flex items-center gap-1.5 ${testResult.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {testResult.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                        {testResult.message}
                      </span>
                    ) : (
                      <span className="text-slate-500">
                        Passwords stay in server memory only during active runs — never saved to campaign files.
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {editingRelayId && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRelayId(null);
                          setRelayForm({
                            preset: 'custom',
                            host: '',
                            port: 587,
                            secure: false,
                            user: '',
                            pass: '',
                            dailyQuota: DEFAULT_DAILY_LIMIT,
                            fromEmail: '',
                            senderName: '',
                          });
                          setTestResult(null);
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isTestingConn}
                      onClick={() => void handleTestRelayForm()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors disabled:opacity-50"
                    >
                      {isTestingConn ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Server className="w-3.5 h-3.5" />}
                      <span>Test connection</span>
                    </button>
                    <button
                      type="button"
                      disabled={!hasFormSmtpCreds && activeRelays.length === 0}
                      onClick={() => openTestEmailModal(hasFormSmtpCreds ? '__form__' : activeRelays[0]?.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-200 bg-blue-950/60 hover:bg-blue-900/60 border border-blue-500/40 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Send className="w-3.5 h-3.5 text-blue-400" />
                      <span>Send test email</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveRelayForm}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{editingRelayId ? 'Update server' : 'Save server'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Saved SMTP Servers Table */}
              <div className="border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 bg-slate-950/60 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
                  <span>
                    Saved SMTP servers ({relays.length})
                    {activeRelays.length > 0 && (
                      <>
                        <span className="mx-2 text-slate-600">·</span>
                        Combined active limit:{' '}
                        <span className="text-slate-200 font-medium">{totalPoolCapacity.toLocaleString()}/day</span>
                      </>
                    )}
                  </span>
                  {relays.length > 0 && (
                    <div className="inline-flex items-center gap-2 self-start sm:self-auto">
                      <span className="text-slate-500 whitespace-nowrap">Multi-SMTP mode:</span>
                      <div className="inline-flex p-0.5 bg-slate-900 border border-slate-800 rounded-md">
                        {(
                          [
                            { key: 'quota_fill', label: 'Fill to limit' },
                            { key: 'round_robin', label: 'Round-robin' },
                            { key: 'least_used', label: 'Least used' },
                          ] as Array<{ key: RotationStrategy; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => setRotationStrategy(opt.key)}
                            className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                              rotationStrategy === opt.key
                                ? 'bg-slate-800 text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                {relays.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-400">
                    No SMTP server saved yet. Add one above or use <span className="text-slate-200">Bulk import</span> to load multiple servers with per-server limits.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-xs text-slate-400 border-b border-slate-800 bg-slate-950/40">
                        <tr>
                          <th className="text-left font-medium px-4 py-2.5">Server</th>
                          <th className="text-left font-medium px-4 py-2.5">Username</th>
                          <th className="text-right font-medium px-4 py-2.5">Send limit</th>
                          <th className="text-left font-medium px-4 py-2.5">Status</th>
                          <th className="text-right font-medium px-4 py-2.5">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {relays.map((r) => {
                          const isDisabled = r.status === 'disabled';
                          return (
                            <tr key={r.id} className={isDisabled ? 'opacity-50' : 'hover:bg-slate-800/30'}>
                              <td className="px-4 py-3 font-mono text-xs text-white whitespace-nowrap tabular-nums">
                                {r.host}:{r.port}
                                {r.secure ? <span className="text-slate-500 ml-1.5">SSL</span> : null}
                              </td>
                              <td className="px-4 py-3 text-xs text-slate-300 truncate max-w-[220px]">
                                {r.user}
                              </td>
                              <td className="px-4 py-2 text-right whitespace-nowrap">
                                <input
                                  type="number"
                                  min={1}
                                  max={250000}
                                  aria-label={`Daily send limit for ${r.host}`}
                                  value={r.dailyQuota || DEFAULT_DAILY_LIMIT}
                                  onChange={(e) => {
                                    const nextLimit = Math.max(
                                      1,
                                      Math.min(250000, parseInt(e.target.value, 10) || 1)
                                    );
                                    setRelays((prev) =>
                                      prev.map((x) => (x.id === r.id ? { ...x, dailyQuota: nextLimit } : x))
                                    );
                                  }}
                                  className="w-24 px-2 py-1 text-right font-mono text-xs tabular-nums bg-slate-950 border border-slate-800 hover:border-slate-700 focus:border-blue-500 rounded text-white focus:outline-none"
                                />
                              </td>
                              <td className="px-4 py-3 text-xs whitespace-nowrap">
                                {r.status === 'verified' ? (
                                  <span className="text-emerald-400">
                                    Verified{r.lastLatencyMs ? ` · ${r.lastLatencyMs} ms` : ''}
                                  </span>
                                ) : r.status === 'error' ? (
                                  <span className="text-rose-400" title={r.errorMessage}>
                                    Connection error
                                  </span>
                                ) : isDisabled ? (
                                  <span className="text-slate-500">Disabled</span>
                                ) : (
                                  <span className="text-slate-300">Ready</span>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap space-x-3 text-xs">
                                <button
                                  type="button"
                                  disabled={isDisabled}
                                  onClick={() => openTestEmailModal(r.id)}
                                  className="text-blue-400 hover:text-blue-300 disabled:opacity-40"
                                >
                                  Send test
                                </button>
                                <button
                                  type="button"
                                  disabled={testingRelayId === r.id}
                                  onClick={() => void handleTestExistingRelay(r)}
                                  className="text-slate-300 hover:text-white disabled:opacity-40"
                                >
                                  {testingRelayId === r.id ? 'Testing…' : 'Test'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingRelayId(r.id);
                                    setRelayForm({
                                      preset: r.preset || 'custom',
                                      host: r.host,
                                      port: r.port,
                                      secure: r.secure,
                                      user: r.user,
                                      pass: r.pass,
                                      dailyQuota: r.dailyQuota || DEFAULT_DAILY_LIMIT,
                                      fromEmail: r.fromEmail || '',
                                      senderName: r.senderName || '',
                                    });
                                    setTestResult(null);
                                  }}
                                  className="text-slate-300 hover:text-white"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRelays((prev) =>
                                      prev.map((x) =>
                                        x.id === r.id
                                          ? { ...x, status: x.status === 'disabled' ? 'active' : 'disabled' }
                                          : x
                                      )
                                    )
                                  }
                                  className="text-slate-400 hover:text-white"
                                >
                                  {isDisabled ? 'Enable' : 'Disable'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRelays((prev) => prev.filter((x) => x.id !== r.id))}
                                  className="text-slate-500 hover:text-rose-400"
                                >
                                  Remove
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Sending Pace & Daily Cap */}
          <div className="pt-4 border-t border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-5 items-end">
            <div className="lg:col-span-7 space-y-2">
              <label className="block text-sm font-medium text-slate-300">
                Delay between emails (one-by-one dispatch)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {DELAY_PRESETS.map((p) => (
                  <button
                    key={p.ms}
                    type="button"
                    onClick={() => setDelayMs(p.ms)}
                    className={`px-3 py-1.5 text-xs rounded-lg border transition-colors tabular-nums whitespace-nowrap ${
                      delayMs === p.ms
                        ? 'bg-blue-600/20 border-blue-500 text-white font-medium'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p.label} <span className="text-slate-500 ml-1">{p.rate}</span>
                  </button>
                ))}
                <div className="inline-flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={60000}
                    step={50}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Math.max(0, parseInt(e.target.value, 10) || 0))}
                    aria-label="Custom delay in milliseconds"
                    className="w-24 px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-950 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                  />
                  <span className="text-xs text-slate-500">ms</span>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="daily-cap" className="block text-sm font-medium text-slate-300">
                  Daily campaign cap
                </label>
                {dispatchMode === 'smtp' && totalPoolCapacity > 0 && totalPoolCapacity !== dailyLimit && (
                  <button
                    type="button"
                    onClick={() => setDailyLimit(Math.min(250000, totalPoolCapacity))}
                    className="text-xs text-blue-400 hover:text-blue-300 tabular-nums whitespace-nowrap"
                  >
                    Match pool total ({Math.min(250000, totalPoolCapacity).toLocaleString()})
                  </button>
                )}
              </div>
              <input
                id="daily-cap"
                type="number"
                min={1}
                max={250000}
                step={500}
                value={dailyLimit}
                onChange={(e) =>
                  setDailyLimit(Math.max(1, Math.min(250000, parseInt(e.target.value, 10) || DEFAULT_DAILY_LIMIT)))
                }
                className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-slate-950 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <label className="inline-flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStartSend}
              onChange={(e) => setAutoStartSend(e.target.checked)}
              className="w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
            />
            <span>Start sending one by one automatically as soon as cloud processing &amp; translation complete</span>
          </label>

          {/* Step Footer */}
          <div className="pt-4 border-t border-slate-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep('message')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-300 hover:text-white bg-slate-950 border border-slate-800 rounded-lg transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <button
              type="button"
              disabled={isLaunching}
              onClick={() => void handleLaunchCampaign()}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isLaunching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>
                {autoStartSend ? 'Process in Cloud & Start Sending' : 'Process & Translate in Cloud'}
              </span>
            </button>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* STEP 4: LIVE CLOUD QUEUE & ONE-BY-ONE DISPATCH                      */}
      {/* =================================================================== */}
      {step === 'send' && (
        <div className="space-y-6">
          {!activeCampaign ? (
            <section className="bg-slate-900 border border-slate-800 rounded-xl p-12 text-center space-y-4">
              <Cloud className="w-9 h-9 text-slate-500 mx-auto" />
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-white">No active cloud campaign</h2>
                <p className="text-sm text-slate-400 max-w-md mx-auto">
                  Upload a recipient list, compose your email, connect your SMTP server, and launch from Step 3 — or open a saved campaign from history.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep('recipients')}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
                >
                  Start a campaign
                </button>
                {campaigns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsHistoryOpen(true)}
                    className="px-4 py-2 text-sm font-medium text-slate-200 bg-slate-950 border border-slate-800 hover:bg-slate-800 rounded-lg transition-colors"
                  >
                    Open saved ({campaigns.length})
                  </button>
                )}
              </div>
            </section>
          ) : (
            <>
              {/* Overview & Pipeline Control Surface */}
              <section className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h2 className="text-lg font-semibold text-white truncate">
                        {activeCampaign.name}
                      </h2>
                      <span className="text-slate-600" aria-hidden="true">·</span>
                      <span className={`text-sm font-medium ${phaseLabel(activeCampaign.status).tone}`}>
                        {phaseLabel(activeCampaign.status).text}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 tabular-nums truncate">
                      {activeCampaign.cloudFileName}
                      <span className="mx-1.5 text-slate-600">·</span>
                      {activeCampaign.dispatchMode === 'logger'
                        ? 'Dry run (log only)'
                        : `${activeCampaign.relays.length || 1} SMTP server${activeCampaign.relays.length === 1 ? '' : 's'}${
                            activeCampaign.relays.length > 1
                              ? ` (${
                                  activeCampaign.rotationStrategy === 'round_robin'
                                    ? 'round-robin'
                                    : activeCampaign.rotationStrategy === 'least_used'
                                    ? 'least used'
                                    : 'fill to limit'
                                })`
                              : ''
                          }`}
                      <span className="mx-1.5 text-slate-600">·</span>
                      Delay {activeCampaign.delayMs} ms
                      <span className="mx-1.5 text-slate-600">·</span>
                      Today {activeCampaign.dailySentToday.toLocaleString()} / {activeCampaign.dailyLimit.toLocaleString()}
                    </p>
                  </div>

                  {/* Primary Action Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {(activeCampaign.status === 'ready' ||
                      activeCampaign.status === 'paused' ||
                      activeCampaign.status === 'stopped') &&
                      activeCampaign.pendingCount > 0 && (
                        <button
                          type="button"
                          disabled={loadingAction}
                          onClick={() => void handleStartOrResume()}
                          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <Play className="w-4 h-4" />
                          <span>{activeCampaign.sentCount > 0 ? 'Resume Sending' : 'Start Sending'}</span>
                        </button>
                      )}

                    {activeCampaign.status === 'sending' && (
                      <button
                        type="button"
                        disabled={loadingAction}
                        onClick={() => void handlePause()}
                        className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <Pause className="w-4 h-4" />
                        <span>Pause</span>
                      </button>
                    )}

                    {isRunningCampaign && (
                      <button
                        type="button"
                        disabled={loadingAction}
                        onClick={() => void handleStop()}
                        className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-200 bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                      >
                        <Square className="w-3.5 h-3.5" />
                        <span>Stop</span>
                      </button>
                    )}

                    {!isRunningCampaign && activeCampaign.failedCount > 0 && (
                      <button
                        type="button"
                        disabled={loadingAction}
                        onClick={() => void handleRetryFailed()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-200 bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap tabular-nums"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retry Failed ({activeCampaign.failedCount.toLocaleString()})</span>
                      </button>
                    )}

                    {!isRunningCampaign && activeCampaign.status !== 'completed' && (
                      <button
                        type="button"
                        disabled={loadingAction}
                        onClick={() => void handleReprocess()}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-300 hover:text-white bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Re-process</span>
                      </button>
                    )}

                    {activeCampaign.totalRecipients > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleExportCsv('all')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-200 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export CSV</span>
                      </button>
                    )}

                    {!isRunningCampaign && (
                      confirmDeleteActiveCampaign ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteCampaign(activeCampaign.id, true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-white bg-rose-600 hover:bg-rose-500 rounded-lg transition-colors whitespace-nowrap"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Confirm delete</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteActiveCampaign(false)}
                            className="px-2.5 py-2 text-xs text-slate-400 hover:text-white whitespace-nowrap"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteActiveCampaign(true)}
                          title="Delete campaign and its unused source email file to save space"
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-400 hover:text-rose-400 bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Missing credentials notice (e.g. after server restart) */}
                {!isRunningCampaign &&
                  activeCampaign.dispatchMode === 'smtp' &&
                  activeCampaign.pendingCount > 0 &&
                  !activeCampaign.hasRelayCredentialsInMemory &&
                  activeRelays.length === 0 && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-slate-950 border border-amber-500/40 rounded-lg text-xs text-amber-300">
                      <span className="inline-flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        Add your SMTP server credentials in Step 3 before starting delivery.
                      </span>
                      <button
                        type="button"
                        onClick={() => setStep('smtp')}
                        className="text-white underline hover:text-amber-200 shrink-0 self-start sm:self-auto"
                      >
                        Go to SMTP setup
                      </button>
                    </div>
                  )}

                {/* Error callout if failed */}
                {activeCampaign.status === 'failed' && activeCampaign.error && (
                  <div className="px-4 py-3 bg-slate-950 border border-rose-500/40 rounded-lg text-xs text-rose-300 flex items-center gap-2">
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>{activeCampaign.error}</span>
                  </div>
                )}

                {/* Two-Stage Progress Bars */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-800">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        Phase 1 · Cloud processing &amp; translation
                      </span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {activeCampaign.processPercent}%
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                      <div
                        className="h-full bg-sky-500 transition-transform origin-left duration-200"
                        style={{ transform: `scaleX(${activeCampaign.processPercent / 100})` }}
                      />
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {activeCampaign.languagesTranslated} / {Math.max(1, activeCampaign.languagesDetected)} language
                      {activeCampaign.languagesDetected === 1 ? '' : 's'} ready
                      {activeCampaign.currentLanguage ? ` · Translating ${activeCampaign.currentLanguage}` : ''}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-200">
                        Phase 2 · One-by-one sending
                      </span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {activeCampaign.sendPercent}%
                      </span>
                    </div>
                    <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                      <div
                        className="h-full bg-emerald-500 transition-transform origin-left duration-200"
                        style={{ transform: `scaleX(${activeCampaign.sendPercent / 100})` }}
                      />
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {activeCampaign.status === 'sending' ? (
                        <>
                          {activeCampaign.ratePerMin.toLocaleString()} emails/min
                          <span className="mx-1.5 text-slate-600">·</span>
                          ETA {formatDuration(activeCampaign.etaSeconds)}
                        </>
                      ) : (
                        activeCampaign.statusText
                      )}
                    </div>
                  </div>
                </div>

                {/* 4-Column Flat KPI Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-800 border-t border-b border-slate-800 py-4">
                  <div className="pb-3 sm:pb-0 sm:pr-5">
                    <div className="text-xs text-slate-400">Cloud recipients</div>
                    <div className="text-2xl font-semibold text-white font-mono tabular-nums mt-0.5">
                      {activeCampaign.totalRecipients.toLocaleString()}
                    </div>
                  </div>
                  <div className="pb-3 sm:pb-0 sm:px-5">
                    <div className="text-xs text-slate-400">Sent</div>
                    <div className="text-2xl font-semibold text-emerald-400 font-mono tabular-nums mt-0.5">
                      {activeCampaign.sentCount.toLocaleString()}
                    </div>
                  </div>
                  <div className="pt-3 sm:pt-0 sm:px-5">
                    <div className="text-xs text-slate-400">Pending</div>
                    <div className="text-2xl font-semibold text-slate-100 font-mono tabular-nums mt-0.5">
                      {activeCampaign.pendingCount.toLocaleString()}
                    </div>
                  </div>
                  <div className="pt-3 sm:pt-0 sm:pl-5">
                    <div className="text-xs text-slate-400">Failed</div>
                    <div className="text-2xl font-semibold text-rose-400 font-mono tabular-nums mt-0.5">
                      {activeCampaign.failedCount.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Quiet Inline Current Activity + Expandable Recent Events */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="truncate tabular-nums">
                    {activeCampaign.currentEmail ? (
                      <>
                        <span className="text-slate-200 font-medium">Current:</span>{' '}
                        <span className="font-mono text-white">{activeCampaign.currentEmail}</span>
                        {activeCampaign.currentLanguage ? ` (${activeCampaign.currentLanguage})` : ''}
                      </>
                    ) : (
                      <>
                        {activeCampaign.duplicatesSkipped.toLocaleString()} duplicates removed
                        <span className="mx-1.5 text-slate-600">·</span>
                        {activeCampaign.invalidSkipped.toLocaleString()} invalid skipped
                        {(activeCampaign.deadDomainsSkipped || 0) > 0 && (
                          <>
                            {' '}({activeCampaign.deadDomainsSkipped!.toLocaleString()} dead domain)
                          </>
                        )}
                        {(activeCampaign.botsSkipped || 0) > 0 && (
                          <>
                            <span className="mx-1.5 text-slate-600">·</span>
                            {activeCampaign.botsSkipped!.toLocaleString()} bots blocked
                          </>
                        )}
                        {(activeCampaign.previouslySentSkipped || 0) > 0 && (
                          <>
                            <span className="mx-1.5 text-slate-600">·</span>
                            {activeCampaign.previouslySentSkipped!.toLocaleString()} previously sent excluded
                            {!isRunningCampaign && (
                              <button
                                type="button"
                                disabled={loadingAction}
                                onClick={async () => {
                                  if (!activeCampaign || loadingAction) return;
                                  setExcludePreviouslySent(false);
                                  setLoadingAction(true);
                                  try {
                                      const updated = await processSmtpCampaign(activeCampaign.id, {
                                        subject: subject.trim() || activeCampaign.subject,
                                        body: activeBody || activeCampaign.body,
                                        bodyMode,
                                        autoTranslate,
                                        excludePreviouslySent: false,
                                        excludeCustomList,
                                        customExcludedEmails: excludeCustomList ? parsedCustomExclusionEmails : [],
                                        nameOrder,
                                        autoStartSend: false,
                                        dispatchMode,
                                        rotationStrategy,
                                        delayMs,
                                        dailyLimit,
                                        relays: relays.filter((r) => r.status !== 'disabled'),
                                        headers,
                                      });
                                      setActiveCampaign(updated);
                                      showToast('Included previously sent recipients and re-processed campaign.');
                                    } catch (err: any) {
                                      showToast(err?.message || 'Could not re-process campaign.');
                                    } finally {
                                      setLoadingAction(false);
                                    }
                                  }}
                                className="ml-1.5 text-xs text-blue-400 hover:text-blue-300 underline disabled:opacity-40"
                              >
                                Include &amp; resend
                              </button>
                            )}
                          </>
                        )}
                        {(activeCampaign.customExcludedSkipped || 0) > 0 && (
                          <>
                            <span className="mx-1.5 text-slate-600">·</span>
                            {activeCampaign.customExcludedSkipped!.toLocaleString()} in pasted exclusion list
                          </>
                        )}
                        {activeCampaign.filteredSkipped >
                          ((activeCampaign.botsSkipped || 0) +
                            (activeCampaign.previouslySentSkipped || 0) +
                            (activeCampaign.customExcludedSkipped || 0)) && (
                          <>
                            <span className="mx-1.5 text-slate-600">·</span>
                            {(
                              activeCampaign.filteredSkipped -
                              (activeCampaign.botsSkipped || 0) -
                              (activeCampaign.previouslySentSkipped || 0) -
                              (activeCampaign.customExcludedSkipped || 0)
                            ).toLocaleString()}{' '}
                            filtered out
                          </>
                        )}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowActivityLog((v) => !v)}
                    className="text-slate-300 hover:text-white inline-flex items-center gap-1 shrink-0 self-start sm:self-auto"
                  >
                    <span>{showActivityLog ? 'Hide recent activity' : 'Recent activity'}</span>
                    {showActivityLog ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {showActivityLog && activeCampaign.liveFeed.length > 0 && (
                  <div className="max-h-52 overflow-y-auto border border-slate-800 rounded-lg bg-slate-950 divide-y divide-slate-800/70 text-xs">
                    {activeCampaign.liveFeed.slice(0, 30).map((evt) => (
                      <div key={evt.seq} className="px-3.5 py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0 truncate">
                          {evt.email && (
                            <span className="font-mono text-slate-200 mr-2">{evt.email}</span>
                          )}
                          <span
                            className={
                              evt.tone === 'good'
                                ? 'text-emerald-400'
                                : evt.tone === 'bad'
                                ? 'text-rose-400'
                                : evt.tone === 'warn'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                            }
                          >
                            {evt.message}
                          </span>
                        </div>
                        <span className="text-slate-500 font-mono tabular-nums shrink-0">
                          {new Date(evt.ts).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Live Per-SMTP Usage Table */}
              {activeCampaign.dispatchMode === 'smtp' && activeCampaign.relays.length > 0 && (
                <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        SMTP server usage ({activeCampaign.relays.length})
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                        Mode:{' '}
                        {activeCampaign.rotationStrategy === 'round_robin'
                          ? 'Rotate round-robin per email'
                          : activeCampaign.rotationStrategy === 'least_used'
                          ? 'Least used server first'
                          : 'Fill each server to its limit, then move to the next'}
                      </p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-xs text-slate-400 border-b border-slate-800 bg-slate-950/40">
                        <tr>
                          <th className="text-left font-medium px-6 py-2.5">Server</th>
                          <th className="text-left font-medium px-4 py-2.5">Username</th>
                          <th className="text-left font-medium px-4 py-2.5 w-52">Quota used</th>
                          <th className="text-right font-medium px-4 py-2.5">Errors</th>
                          <th className="text-left font-medium px-6 py-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {activeCampaign.relays.map((r) => {
                          const quota = Math.max(1, r.dailyQuota || DEFAULT_DAILY_LIMIT);
                          const pct = Math.min(100, Math.round((r.sentCount / quota) * 100));
                          return (
                            <tr key={r.id} className="hover:bg-slate-800/30">
                              <td className="px-6 py-2.5 font-mono text-xs text-white whitespace-nowrap tabular-nums">
                                {r.host}:{r.port}
                              </td>
                              <td className="px-4 py-2.5 text-xs text-slate-300 truncate max-w-[220px]">
                                {r.user}
                              </td>
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-2.5">
                                  <div className="flex-1 h-1.5 bg-slate-950 border border-slate-800 rounded-full overflow-hidden">
                                    <div
                                      className={`h-full transition-transform origin-left duration-200 ${
                                        r.status === 'exhausted' ? 'bg-amber-500' : 'bg-emerald-500'
                                      }`}
                                      style={{ transform: `scaleX(${pct / 100})` }}
                                    />
                                  </div>
                                  <span className="font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                                    {r.sentCount.toLocaleString()} / {quota.toLocaleString()}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-slate-400">
                                {r.errorCount > 0 ? (
                                  <span className="text-rose-400">{r.errorCount.toLocaleString()}</span>
                                ) : (
                                  '0'
                                )}
                              </td>
                              <td className="px-6 py-2.5 text-xs whitespace-nowrap" title={r.lastError || ''}>
                                {r.status === 'exhausted' ? (
                                  <span className="text-amber-400">Limit reached</span>
                                ) : r.status === 'cooling_down' ? (
                                  <span className="text-amber-400">Cooling down</span>
                                ) : r.status === 'error' ? (
                                  <span className="text-rose-400">Error</span>
                                ) : r.status === 'disabled' ? (
                                  <span className="text-slate-500">Disabled</span>
                                ) : (
                                  <span className="text-emerald-400">Active</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Assigned Languages Table */}
              {sortedTranslations.length > 0 && (
                <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        Assigned languages ({sortedTranslations.length})
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Each recipient automatically receives the message written in their assigned language.
                      </p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="text-xs text-slate-400 border-b border-slate-800 bg-slate-950/40">
                        <tr>
                          <th className="text-left font-medium px-6 py-2.5">Language</th>
                          <th className="text-right font-medium px-4 py-2.5">Recipients</th>
                          <th className="text-left font-medium px-4 py-2.5">Status</th>
                          <th className="text-left font-medium px-4 py-2.5">Assigned subject</th>
                          <th className="text-right font-medium px-6 py-2.5">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {sortedTranslations.map((t) => (
                          <tr key={t.language} className="hover:bg-slate-800/30">
                            <td className="px-6 py-3 font-medium text-white whitespace-nowrap">
                              {t.language}
                            </td>
                            <td className="px-4 py-3 text-right font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                              {t.recipientCount.toLocaleString()}
                            </td>
                            <td className="px-4 py-3 text-xs whitespace-nowrap">
                              {t.status === 'translated' ? (
                                <span className="text-emerald-400">Translated</span>
                              ) : t.status === 'edited' ? (
                                <span className="text-sky-400">Edited</span>
                              ) : t.status === 'translating' ? (
                                <span className="text-sky-400">Translating…</span>
                              ) : t.status === 'original' ? (
                                <span className="text-slate-400">Original</span>
                              ) : t.status === 'failed' ? (
                                <span className="text-amber-400">Original fallback</span>
                              ) : (
                                <span className="text-slate-500">Queued</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-300 truncate max-w-[340px]">
                              {t.subject}
                            </td>
                            <td className="px-6 py-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTranslation(t);
                                  setEditTransSubject(t.subject);
                                  setEditTransBody(t.body);
                                }}
                                className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                              >
                                <Edit2 className="w-3 h-3" />
                                <span>Review / Edit</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Paginated Cloud Recipient Queue (max 50 rows mounted) */}
              <section className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex p-1 bg-slate-950 border border-slate-800 rounded-lg">
                      {(['all', 'pending', 'sent', 'failed'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            setQueueStatusFilter(st);
                            setQueuePage(1);
                          }}
                          className={`px-3 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                            queueStatusFilter === st
                              ? 'bg-slate-800 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>

                    {sortedTranslations.length > 1 && (
                      <select
                        aria-label="Filter by assigned language"
                        value={queueLangFilter}
                        onChange={(e) => {
                          setQueueLangFilter(e.target.value);
                          setQueuePage(1);
                        }}
                        className="px-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-200 focus:outline-none focus:border-blue-500"
                      >
                        <option value="all">All languages</option>
                        {sortedTranslations.map((t) => (
                          <option key={t.language} value={t.language}>
                            {t.language} ({t.recipientCount.toLocaleString()})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="relative flex-1 sm:w-64">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={queueSearch}
                        onChange={(e) => {
                          setQueueSearch(e.target.value);
                          setQueuePage(1);
                        }}
                        placeholder="Search email, company, country…"
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    {activeCampaign.sentCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleExportCsv('sent')}
                        className="text-xs text-slate-400 hover:text-white whitespace-nowrap"
                      >
                        Sent CSV
                      </button>
                    )}
                    {activeCampaign.failedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleExportCsv('failed')}
                        className="text-xs text-rose-400 hover:text-rose-300 whitespace-nowrap"
                      >
                        Failed CSV
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-[420px] overflow-y-auto overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 z-10 text-xs text-slate-400 border-b border-slate-800 bg-slate-950">
                      <tr>
                        <th className="text-right font-medium px-3 py-2.5 w-12">#</th>
                        <th className="text-left font-medium px-3 py-2.5">Role</th>
                        <th className="text-left font-medium px-3 py-2.5">First name</th>
                        <th className="text-left font-medium px-3 py-2.5">Last name</th>
                        <th className="text-left font-medium px-3 py-2.5">Company</th>
                        <th className="text-left font-medium px-3 py-2.5">Email</th>
                        <th className="text-left font-medium px-3 py-2.5">Country</th>
                        <th className="text-left font-medium px-3 py-2.5">Language</th>
                        <th className="text-left font-medium px-3 py-2.5">Status</th>
                        <th className="text-right font-medium px-5 py-2.5">Message</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {activeCampaign.totalRecipients === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-6 py-10 text-center text-sm text-slate-400">
                            {activeCampaign.status === 'processing'
                              ? 'Reading and cleaning your cloud list…'
                              : 'No recipients prepared yet.'}
                          </td>
                        </tr>
                      ) : queueItems.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="px-6 py-10 text-center text-sm text-slate-400">
                            {loadingQueue ? 'Loading page…' : 'No recipients match the current filter.'}
                          </td>
                        </tr>
                      ) : (
                        queueItems.map((rec) => {
                          const roleLabel = rec.role || (isRoleBasedEmail(rec.email) ? 'Role inbox' : 'Personal');
                          return (
                            <tr key={rec.idx} className="hover:bg-slate-800/30">
                              <td className="px-3 py-2.5 text-right font-mono text-xs text-slate-500 tabular-nums">
                                {(rec.idx + 1).toLocaleString()}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-xs whitespace-nowrap truncate max-w-[120px] ${
                                  roleLabel.startsWith('Role') ? 'text-amber-300' : 'text-slate-300'
                                }`}
                                title={roleLabel}
                              >
                                {roleLabel}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-200 truncate max-w-[110px]">
                                {rec.firstName || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-200 truncate max-w-[110px]">
                                {rec.lastName || '—'}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-300 truncate max-w-[150px]">
                                {rec.company || '—'}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-xs text-white whitespace-nowrap">
                                {rec.email}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-400 whitespace-nowrap">
                                {rec.country}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-200 whitespace-nowrap">
                                {rec.language}
                              </td>
                              <td className="px-3 py-2.5 text-xs whitespace-nowrap" title={rec.error || rec.response || ''}>
                                {rec.status === 'sent' ? (
                                  <span className="text-emerald-400 tabular-nums">
                                    Sent{rec.latencyMs !== undefined ? ` · ${rec.latencyMs} ms` : ''}
                                  </span>
                                ) : rec.status === 'failed' ? (
                                  <span className="text-rose-400">
                                    Failed{rec.error ? ` · ${rec.error.slice(0, 32)}` : ''}
                                  </span>
                                ) : rec.status === 'sending' ? (
                                  <span className="text-sky-400">Sending…</span>
                                ) : (
                                  <span className="text-slate-500">Pending</span>
                                )}
                              </td>
                              <td className="px-5 py-2.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => void handleOpenRecipientPreview(rec)}
                                  className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
                                >
                                  <Mail className="w-3.5 h-3.5" />
                                  <span>Preview</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                {queueTotal > 0 && (
                  <div className="px-6 py-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400 tabular-nums">
                    <span>
                      Showing {((queuePage - 1) * 50 + 1).toLocaleString()}–
                      {Math.min(queuePage * 50, queueTotal).toLocaleString()} of {queueTotal.toLocaleString()}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={queuePage <= 1}
                        onClick={() => setQueuePage((p) => Math.max(1, p - 1))}
                        className="px-2.5 py-1 bg-slate-950 border border-slate-800 rounded hover:bg-slate-800 text-slate-200 disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <span>
                        Page {queuePage} of {queueTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={queuePage >= queueTotalPages}
                        onClick={() => setQueuePage((p) => Math.min(queueTotalPages, p + 1))}
                        className="px-2.5 py-1 bg-slate-950 border border-slate-800 rounded hover:bg-slate-800 text-slate-200 disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* SLIDE-OVER: SAVED CLOUD CAMPAIGNS HISTORY                           */}
      {/* =================================================================== */}
      {isHistoryOpen && (
        <div
          className="fixed inset-0 z-[110] bg-black/60 flex justify-end"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsHistoryOpen(false);
          }}
        >
          <div className="w-full max-w-md bg-slate-900 border-l border-slate-800 h-full flex flex-col">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-white">Cloud Campaigns</h3>
              <div className="flex items-center gap-3">
                {finishedCampaigns.length > 0 && (
                  <button
                    type="button"
                    disabled={clearingFinished}
                    onClick={() => void handleClearFinishedCampaigns()}
                    className={`text-xs transition-colors whitespace-nowrap disabled:opacity-50 ${
                      confirmClearFinished
                        ? 'text-rose-300 font-semibold'
                        : 'text-slate-400 hover:text-rose-400'
                    }`}
                  >
                    {clearingFinished
                      ? 'Clearing…'
                      : confirmClearFinished
                      ? `Confirm (${finishedCampaigns.length})`
                      : 'Clear finished'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsHistoryOpen(false)}
                  aria-label="Close campaigns drawer"
                  className="p-1 text-slate-400 hover:text-white rounded"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            {campaigns.length > 0 && (
              <div className="px-5 py-2.5 border-b border-slate-800 bg-slate-950/60">
                <label className="inline-flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoDeleteSourceFile}
                    onChange={(e) => setAlsoDeleteSourceFile(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-900 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Also delete unused saved email file to free space</span>
                </label>
              </div>
            )}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
              {campaigns.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">
                  No cloud campaigns yet.
                </div>
              ) : (
                campaigns.map((c) => {
                  const p = phaseLabel(c.status);
                  const isCurrent = activeCampaign?.id === c.id;
                  const isConfirming = confirmDeleteCampaignId === c.id;
                  return (
                    <div
                      key={c.id}
                      className={`px-5 py-4 flex items-start justify-between gap-3 ${
                        isCurrent ? 'bg-blue-600/10' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCampaign(c);
                          setQueuePage(1);
                          setQueueStatusFilter('all');
                          setQueueLangFilter('all');
                          setQueueSearch('');
                          setConfirmDeleteActiveCampaign(false);
                          setStep('send');
                          setIsHistoryOpen(false);
                        }}
                        className="text-left min-w-0 flex-1 space-y-1"
                      >
                        <div className="text-sm font-medium text-white truncate">{c.name}</div>
                        <div className="text-xs text-slate-400 tabular-nums">
                          <span className={p.tone}>{p.text}</span>
                          <span className="mx-1.5 text-slate-600">·</span>
                          {c.sentCount.toLocaleString()} / {c.totalRecipients.toLocaleString()} sent
                          <span className="mx-1.5 text-slate-600">·</span>
                          {c.languagesDetected} lang
                        </div>
                        <div className="text-xs text-slate-500">
                          {new Date(c.createdAt).toLocaleString()}
                        </div>
                      </button>
                      {isConfirming ? (
                        <div className="flex items-center gap-2 shrink-0 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteCampaign(c.id, alsoDeleteSourceFile)}
                            className="px-2 py-1 text-[11px] font-medium text-white bg-rose-600 hover:bg-rose-500 rounded whitespace-nowrap"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCampaignId(null)}
                            className="text-[11px] text-slate-400 hover:text-white whitespace-nowrap"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCampaignId(c.id)}
                          aria-label={`Delete ${c.name}`}
                          title="Delete campaign from cloud"
                          className="p-1.5 text-slate-500 hover:text-rose-400 rounded shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: REVIEW / EDIT ASSIGNED LANGUAGE TRANSLATION                  */}
      {/* =================================================================== */}
      {editingTranslation && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingTranslation(null);
          }}
        >
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {editingTranslation.language} message
                </h3>
                <p className="text-xs text-slate-400 tabular-nums">
                  Assigned to {editingTranslation.recipientCount.toLocaleString()} recipient
                  {editingTranslation.recipientCount === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTranslation(null)}
                aria-label="Close"
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Subject</label>
                <input
                  type="text"
                  value={editTransSubject}
                  onChange={(e) => setEditTransSubject(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Body</label>
                <textarea
                  rows={11}
                  value={editTransBody}
                  onChange={(e) => setEditTransBody(e.target.value)}
                  className="w-full px-3.5 py-3 text-sm bg-slate-950 border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500 leading-relaxed"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTranslation(null)}
                className="px-4 py-2 text-sm text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingTranslation}
                onClick={() => void handleSaveEditedTranslation()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg disabled:opacity-50"
              >
                {savingTranslation && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save translation</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: INDEPENDENT PER-LEAD TRANSLATION & PREVIOUS PREVIEW          */}
      {/* =================================================================== */}
      {(recipientPreview || loadingPreview) && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setRecipientPreview(null);
          }}
        >
          <div
            className={`w-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden transition-all ${
              previewViewMode === 'compare' ? 'max-w-5xl' : 'max-w-2xl'
            }`}
          >
            {loadingPreview && !recipientPreview ? (
              <div className="p-10 text-center text-sm text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-400" />
                Loading personalized email…
              </div>
            ) : recipientPreview ? (
              <>
                <div className="px-6 py-4 border-b border-slate-800 flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h3 className="text-sm font-semibold text-white font-mono truncate">
                        {recipientPreview.recipient.email}
                      </h3>
                      {recipientPreview.recipient.role && (
                        <>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-xs text-amber-300">{recipientPreview.recipient.role}</span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      {[recipientPreview.recipient.firstName, recipientPreview.recipient.lastName].filter(Boolean).join(' ') || 'No personal name'}
                      {recipientPreview.recipient.company ? ` · ${recipientPreview.recipient.company}` : ''}
                      <span className="mx-1.5 text-slate-600">·</span>
                      {recipientPreview.recipient.country} ({recipientPreview.assignedLanguage})
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {currentPreviewPos >= 0 && (
                      <>
                        <button
                          type="button"
                          disabled={currentPreviewPos <= 0 || loadingPreview || translatingSingleLead}
                          onClick={() => handleStepPreviewLead(-1)}
                          aria-label="Previous lead"
                          className="p-1.5 text-slate-400 hover:text-white bg-slate-950 border border-slate-800 rounded disabled:opacity-40"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={currentPreviewPos >= previewNavList.length - 1 || loadingPreview || translatingSingleLead}
                          onClick={() => handleStepPreviewLead(1)}
                          aria-label="Next lead"
                          className="p-1.5 text-slate-400 hover:text-white bg-slate-950 border border-slate-800 rounded disabled:opacity-40"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setRecipientPreview(null)}
                      aria-label="Close preview"
                      className="text-slate-400 hover:text-white p-1.5"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Format Switcher: Translated vs Previous (Original) vs Side-by-side */}
                <div className="px-6 py-2.5 border-b border-slate-800 bg-slate-950/70 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex p-0.5 bg-slate-900 border border-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          !recipientPreview.translated &&
                          recipientPreview.assignedLanguage.toLowerCase() !== 'english'
                        ) {
                          void handleLoadIndependentTranslation();
                        } else {
                          setPreviewViewMode('translated');
                        }
                      }}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        previewViewMode === 'translated'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Translated ({recipientPreview.assignedLanguage})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewViewMode('original')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        previewViewMode === 'original'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Previous (Original)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          !recipientPreview.translated &&
                          recipientPreview.assignedLanguage.toLowerCase() !== 'english'
                        ) {
                          void handleLoadIndependentTranslation().then(() => setPreviewViewMode('compare'));
                        } else {
                          setPreviewViewMode('compare');
                        }
                      }}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        previewViewMode === 'compare'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Compare
                    </button>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    {recipientPreview.assignedLanguage.toLowerCase() === 'english' ? (
                      <span className="text-slate-400">English recipient (uses original)</span>
                    ) : translatingSingleLead ? (
                      <span className="inline-flex items-center gap-1.5 text-sky-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Translating {recipientPreview.assignedLanguage}…</span>
                      </span>
                    ) : !recipientPreview.translated ? (
                      <button
                        type="button"
                        onClick={() => void handleLoadIndependentTranslation()}
                        className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Languages className="w-3.5 h-3.5" />
                        <span>Load {recipientPreview.assignedLanguage} translation</span>
                      </button>
                    ) : (
                      <span className="text-emerald-400">
                        {recipientPreview.note || `Loaded ${recipientPreview.assignedLanguage} format`}
                      </span>
                    )}
                  </div>
                </div>

                {previewViewMode === 'compare' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800">
                    {/* Left: Previous (Original) */}
                    <div className="flex flex-col">
                      <div className="px-5 py-2 border-b border-slate-800 text-[11px] font-medium text-slate-400 bg-slate-950/40">
                        Previous (Original English)
                      </div>
                      <div className="px-5 py-2.5 border-b border-slate-800 text-xs">
                        <span className="text-slate-500 mr-1.5">Subject:</span>
                        <span className="text-slate-200 font-medium">
                          {recipientPreview.original?.subject || recipientPreview.subject}
                        </span>
                      </div>
                      {recipientPreview.bodyMode === 'html' && (recipientPreview.original?.html || recipientPreview.html) ? (
                        <iframe
                          sandbox=""
                          title="Previous original preview"
                          srcDoc={recipientPreview.original?.html || recipientPreview.html}
                          className="w-full h-[360px] bg-white"
                        />
                      ) : (
                        <pre className="p-5 text-xs text-slate-300 whitespace-pre-wrap font-sans leading-relaxed max-h-[360px] overflow-y-auto bg-slate-950/30">
                          {recipientPreview.original?.text ?? recipientPreview.text ?? ''}
                        </pre>
                      )}
                    </div>

                    {/* Right: Translated */}
                    <div className="flex flex-col">
                      <div className="px-5 py-2 border-b border-slate-800 text-[11px] font-medium text-sky-400 bg-slate-950/40">
                        Translated ({recipientPreview.assignedLanguage})
                      </div>
                      <div className="px-5 py-2.5 border-b border-slate-800 text-xs">
                        <span className="text-slate-500 mr-1.5">Subject:</span>
                        <span className="text-white font-medium">{recipientPreview.subject}</span>
                      </div>
                      {recipientPreview.bodyMode === 'html' && recipientPreview.html ? (
                        <iframe
                          sandbox=""
                          title="Translated preview"
                          srcDoc={recipientPreview.html}
                          className="w-full h-[360px] bg-white"
                        />
                      ) : (
                        <pre className="p-5 text-xs text-slate-100 whitespace-pre-wrap font-sans leading-relaxed max-h-[360px] overflow-y-auto bg-slate-950/30">
                          {recipientPreview.text || ''}
                        </pre>
                      )}
                    </div>
                  </div>
                ) : previewViewMode === 'original' && recipientPreview.original ? (
                  <>
                    <div className="px-6 py-3 border-b border-slate-800 text-xs bg-slate-950/60">
                      <span className="text-slate-500 mr-2">Subject (Original):</span>
                      <span className="text-white font-medium">{recipientPreview.original.subject}</span>
                    </div>
                    {recipientPreview.bodyMode === 'html' && recipientPreview.original.html ? (
                      <iframe
                        sandbox=""
                        title="Previous original email preview"
                        srcDoc={recipientPreview.original.html}
                        className="w-full h-[380px] bg-white"
                      />
                    ) : (
                      <pre className="p-6 text-sm text-slate-200 whitespace-pre-wrap font-sans leading-relaxed max-h-[380px] overflow-y-auto bg-slate-950/40">
                        {recipientPreview.original.text || ''}
                      </pre>
                    )}
                  </>
                ) : (
                  <>
                    <div className="px-6 py-3 border-b border-slate-800 text-xs bg-slate-950/60">
                      <span className="text-slate-500 mr-2">Subject:</span>
                      <span className="text-white font-medium">{recipientPreview.subject}</span>
                    </div>
                    {recipientPreview.bodyMode === 'html' && recipientPreview.html ? (
                      <iframe
                        sandbox=""
                        title="Personalized recipient preview"
                        srcDoc={recipientPreview.html}
                        className="w-full h-[380px] bg-white"
                      />
                    ) : (
                      <pre className="p-6 text-sm text-slate-200 whitespace-pre-wrap font-sans leading-relaxed max-h-[380px] overflow-y-auto bg-slate-950/40">
                        {recipientPreview.text || ''}
                      </pre>
                    )}
                  </>
                )}
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: SEND TEST EMAIL                                              */}
      {/* =================================================================== */}
      {testEmailModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTestEmailModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSendTestEmail(e)}
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Send test email</h3>
              <button
                type="button"
                onClick={() => setTestEmailModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Dispatches one live test message with your current subject, body, and attachments to verify inbox delivery.
            </p>
            {dispatchMode === 'smtp' && (hasFormSmtpCreds || activeRelays.length > 0) && (
              <div>
                <label className="block text-xs text-slate-400 mb-1">SMTP server to send with</label>
                <select
                  value={testRelaySourceId}
                  onChange={(e) => setTestRelaySourceId(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-950 border border-slate-800 rounded-lg text-white focus:outline-none focus:border-blue-500"
                >
                  {hasFormSmtpCreds && (
                    <option value="__form__">
                      Current form: {relayForm.host}:{relayForm.port} ({relayForm.user})
                    </option>
                  )}
                  {activeRelays.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.host}:{r.port} ({r.user})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs text-slate-400 mb-1">Test recipient email</label>
              <input
                type="email"
                required
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder="you@yourdomain.com"
                className="w-full px-3.5 py-2 text-sm bg-slate-950 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>
            {testEmailResult && (
              <div
                className={`p-3 rounded-lg border text-xs space-y-1 ${
                  testEmailResult.ok
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-950/40 border-rose-500/40 text-rose-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    {testEmailResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span>{testEmailResult.message}</span>
                  </span>
                  {testEmailResult.latencyMs !== undefined && (
                    <span className="text-[11px] font-mono opacity-80 shrink-0">
                      {testEmailResult.latencyMs} ms
                    </span>
                  )}
                </div>
                {testEmailResult.response && (
                  <div className="font-mono text-[11px] opacity-90 break-all">
                    Response: {testEmailResult.response}
                  </div>
                )}
                {testEmailResult.messageId && (
                  <div className="font-mono text-[11px] opacity-80 break-all">
                    Message-ID: {testEmailResult.messageId}
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTestEmailModalOpen(false)}
                className="px-4 py-2 text-sm text-slate-300 hover:text-white"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={sendingTestEmail}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg disabled:opacity-50"
              >
                {sendingTestEmail ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>Send test</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: SENT RECEIPT EXCLUSIONS LIST                                 */}
      {/* =================================================================== */}
      {exclusionsModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setExclusionsModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-base font-semibold text-white">Sent receipt exclusions</h3>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {excludedTotalCount.toLocaleString()} email address{excludedTotalCount === 1 ? '' : 'es'} in history. Only skipped when &ldquo;Exclude previously sent receipts (optional)&rdquo; is checked.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExclusionsModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-800 bg-slate-950/60 space-y-3">
              <label className="flex items-start gap-2.5 text-xs text-slate-300 cursor-pointer p-2.5 rounded-lg bg-slate-900/70 border border-slate-800">
                <input
                  type="checkbox"
                  checked={persistExclusionsAcrossRestarts}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setPersistExclusionsAcrossRestarts(next);
                    try {
                      const res = await updateExclusionSettings(next);
                      setPersistExclusionsAcrossRestarts(res.persistAcrossRestarts);
                      showToast(
                        res.persistAcrossRestarts
                          ? 'Exclusion history will stay saved across server restarts.'
                          : 'Exclusion history is session-only and will clear when the server restarts.'
                      );
                    } catch (err: any) {
                      setPersistExclusionsAcrossRestarts(!next);
                      showToast(err?.message || 'Could not update retention setting.');
                    }
                  }}
                  className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-slate-950 text-blue-600 focus:ring-blue-500"
                />
                <span>
                  <span className="font-medium text-slate-200 block">
                    Keep exclusion list saved across server restarts
                  </span>
                  <span className="text-slate-400">
                    When unchecked (default), restarting or refreshing the server automatically clears this list so you can resend to any email cleanly.
                  </span>
                </span>
              </label>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={manualExclusionText}
                  onChange={(e) => setManualExclusionText(e.target.value)}
                  placeholder="Add emails manually (comma or space separated)…"
                  className="flex-1 px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  disabled={addingExclusions || !manualExclusionText.trim()}
                  onClick={async () => {
                    const tokens = manualExclusionText
                      .split(/[\s,;]+/)
                      .map((s) => s.trim())
                      .filter((s) => s.includes('@'));
                    if (tokens.length === 0) {
                      showToast('Enter at least one valid email address.');
                      return;
                    }
                    setAddingExclusions(true);
                    try {
                      const res = await addSentExclusions(tokens);
                      setManualExclusionText('');
                      await refreshExclusions(exclusionsSearch);
                      showToast(`Added ${res.added} address(es) to exclusions.`);
                    } catch (err: any) {
                      showToast(err?.message || 'Could not add exclusions.');
                    } finally {
                      setAddingExclusions(false);
                    }
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg disabled:opacity-40 whitespace-nowrap"
                >
                  {addingExclusions ? 'Adding…' : 'Add to exclusions'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={exclusionsSearch}
                    onChange={(e) => {
                      setExclusionsSearch(e.target.value);
                      void refreshExclusions(e.target.value);
                    }}
                    placeholder="Search excluded emails…"
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-900 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
                {excludedTotalCount > 0 && (
                  confirmClearExclusions ? (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await clearSentExclusions();
                          setConfirmClearExclusions(false);
                          await refreshExclusions('');
                          showToast('Cleared all sent receipt exclusions.');
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium text-white bg-rose-600 hover:bg-rose-500 rounded-lg"
                      >
                        Confirm clear all
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearExclusions(false)}
                        className="text-xs text-slate-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClearExclusions(true);
                        setTimeout(() => setConfirmClearExclusions(false), 5000);
                      }}
                      className="text-xs text-slate-400 hover:text-rose-400"
                    >
                      Clear all
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
              {loadingExclusions ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin inline-block mr-2" />
                  Loading exclusion list…
                </div>
              ) : exclusionsList.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No excluded receipts recorded yet. Live SMTP deliveries are added here automatically.
                </div>
              ) : (
                exclusionsList.map((item) => (
                  <div key={item.email} className="px-5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-slate-800/30">
                    <div className="min-w-0">
                      <div className="font-mono text-white truncate">{item.email}</div>
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        {item.campaignName || 'Sent campaign'}
                        <span className="mx-1.5 text-slate-600">·</span>
                        {new Date(item.lastSentAt).toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await removeSentExclusion(item.email);
                        await refreshExclusions(exclusionsSearch);
                        showToast(`Removed ${item.email} from exclusions.`);
                      }}
                      className="text-slate-500 hover:text-rose-400 p-1 shrink-0"
                      title="Remove from exclusion list"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: PREVIEW G-MERGED ATTACHMENT                                  */}
      {/* =================================================================== */}
      {previewAttachmentModal && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPreviewAttachmentModal(null);
          }}
        >
          <div className="w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white truncate">
                  Merged filename:{' '}
                  <span className="font-mono text-emerald-400">
                    {previewRendered.renderTemplate(previewAttachmentModal.filename)}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 truncate mt-0.5">
                  Previewing attachment for {previewRendered.meta.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAttachmentModal(null)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewAttachmentModal.isHtml ? (
              <iframe
                sandbox=""
                title="Merged HTML attachment preview"
                srcDoc={
                  previewAttachmentModal.processMergeTags !== false
                    ? previewRendered.renderTemplate(previewAttachmentModal.content)
                    : previewAttachmentModal.content
                }
                className="w-full h-[420px] bg-white"
              />
            ) : (
              <pre className="p-5 text-xs font-mono text-slate-200 whitespace-pre-wrap max-h-[420px] overflow-y-auto bg-slate-950/60">
                {previewAttachmentModal.processMergeTags !== false
                  ? previewRendered.renderTemplate(previewAttachmentModal.content)
                  : previewAttachmentModal.content}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: ONLINE FILE SHARE (DRIVE-STYLE PUBLIC HOSTING)               */}
      {/* =================================================================== */}
      {shareModalOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/70 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShareModalOpen(false);
          }}
        >
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <Share2 className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-base font-semibold text-white">Online File Share</h3>
                  <p className="text-xs text-slate-400">
                    Host brochures, PDFs, quotes, or large files (up to 250 MB) on your server and insert a Google Drive-style link or card.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-800 bg-slate-950/60 space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={shareTitleInput}
                  onChange={(e) => setShareTitleInput(e.target.value)}
                  placeholder="Optional display title (e.g. Q1 Product Brochure.pdf)…"
                  className="flex-1 px-3 py-2 text-xs bg-slate-900 border border-slate-800 rounded-lg text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
                <input
                  ref={shareUploadInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    void handleUploadShareFile(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingShare}
                  onClick={() => shareUploadInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg disabled:opacity-50 whitespace-nowrap"
                >
                  {uploadingShare ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploadingShare ? 'Uploading…' : 'Upload file to share'}</span>
                </button>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareEncryptForRecipient}
                  onChange={(e) => setShareEncryptForRecipient(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
                />
                <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Encrypt on server &amp; lock to <span className="font-mono text-slate-200">[[-Email-]]</span> (protects from malware tampering · auto-opens only for recipient, no password)
                </span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareZipIfNotZipped}
                  onChange={(e) => setShareZipIfNotZipped(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-950 text-blue-500 focus:ring-blue-500"
                />
                <Archive className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span>
                  Zip uploaded file automatically if not already <span className="font-mono text-slate-200">.zip</span>
                </span>
              </label>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/80">
              {loadingShares ? (
                <div className="p-8 text-center text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin inline-block mr-2" />
                  Loading shared files…
                </div>
              ) : sharedFiles.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  No shared files hosted yet. Upload any document above to generate a public or encrypted recipient-bound link.
                </div>
              ) : (
                sharedFiles.map((s) => {
                  const isProtected = Boolean(s.encrypted || s.recipientBound);
                  const targetPath = s.directPath || s.sharePath;
                  const templateUrl =
                    typeof window !== 'undefined'
                      ? `${window.location.origin}${targetPath}${isProtected ? '?rcpt=[[-Email-]]' : ''}`
                      : `${targetPath}${isProtected ? '?rcpt=[[-Email-]]' : ''}`;
                  const previewHref = s.ownerDirectUrl || s.ownerPreviewUrl || targetPath;
                  return (
                    <div key={s.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-slate-800/30">
                      <div className="min-w-0">
                        <div className="font-medium text-white truncate">{s.title || s.originalName}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums mt-0.5 truncate">
                          {s.originalName}
                          <span className="mx-1.5 text-slate-600">·</span>
                          {s.sizeFormatted}
                          <span className="mx-1.5 text-slate-600">·</span>
                          {s.views} views
                          <span className="mx-1.5 text-slate-600">·</span>
                          {s.downloads} downloads
                          {isProtected && (
                            <>
                              <span className="mx-1.5 text-slate-600">·</span>
                              <span className="text-emerald-400 font-medium">Encrypted ([[-Email-]])</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleInsertShareIntoEmail(s, 'card')}
                          className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 hover:bg-blue-500 rounded whitespace-nowrap"
                        >
                          Insert card
                        </button>
                        <button
                          type="button"
                          onClick={() => handleInsertShareIntoEmail(s, 'link')}
                          className="px-2.5 py-1 text-[11px] font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded whitespace-nowrap"
                        >
                          Insert link
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(templateUrl);
                              setCopiedShareId(s.id);
                              setTimeout(() => setCopiedShareId(null), 1800);
                              showToast(
                                isProtected
                                  ? 'Copied [[-Email-]]-bound share template link.'
                                  : 'Copied public share URL.'
                              );
                            } catch {
                              showToast(templateUrl);
                            }
                          }}
                          className="p-1.5 text-slate-400 hover:text-white rounded"
                          title="Copy share link"
                        >
                          {copiedShareId === s.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <a
                          href={previewHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 text-slate-400 hover:text-white rounded"
                          title="Open share preview"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteSharedFile(s.id);
                            await refreshSharedFiles();
                            showToast(`Deleted "${s.originalName}".`);
                          }}
                          className="p-1.5 text-slate-500 hover:text-rose-400 rounded"
                          title="Delete shared file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk SMTP Import Modal */}
      <BulkSmtpModal
        isOpen={isBulkSmtpOpen}
        onClose={() => setIsBulkSmtpOpen(false)}
        onImportBulk={(imported) => {
          const normalized = imported.map((r) => ({
            ...r,
            dailyQuota: r.dailyQuota && r.dailyQuota >= 1000 ? r.dailyQuota : DEFAULT_DAILY_LIMIT,
          }));
          setRelays((prev) => [...prev, ...normalized]);
          setIsBulkSmtpOpen(false);
          showToast(`Imported ${normalized.length} SMTP server(s).`);
        }}
        showToast={showToast}
      />
    </div>
  );
};
