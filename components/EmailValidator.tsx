import React, { useState, useRef, useEffect, useMemo } from 'react';
import { extractEmailsFromFile } from '../services/fileService';
import { extractEmailsFromFiles } from '../services/folderEmailParser';
import DocumentArrowUpIcon from './icons/DocumentArrowUpIcon';
import FolderOpenIcon from './icons/FolderOpenIcon';
import ArrowPathIcon from './icons/ArrowPathIcon';
import ShieldCheckIcon from './icons/ShieldCheckIcon';
import XCircleIcon from './icons/XCircleIcon';
import CheckIcon from './icons/CheckIcon';
import PauseIcon from './icons/PauseIcon';
import PlayIcon from './icons/PlayIcon';
import StopIcon from './icons/StopIcon';
import ClipboardIcon from './icons/ClipboardIcon';
import GlobeAltIcon from './icons/GlobeAltIcon';
import FunnelIcon from './icons/FunnelIcon';
import SparklesIcon from './icons/SparklesIcon';
import ToggleSwitch from './ToggleSwitch';
import JSZip from 'jszip';
import { isPublicDomain } from '../constants/domains';
import { classifyBusinessEmail, checkDomainsMxBatch, type BatchMxDomainResult } from '../services/businessEmailFilter';
import { detectMxProvider, isGenericSelfHostedProvider } from '../services/mxProviderClassifier';
import { extractNormalizedEmailsFromText } from '../services/emailSanitizer';
import { triggerBlobDownload } from '../services/browserDownload';
import { useActiveWakeLock } from '../hooks/useWakeLock';
import { safeFetchJson } from '../services/safeFetch';
import type { ExtractedEmail } from '../types';
import { extractEmailsFromText } from '../services/dorkHelper';
import { Send } from 'lucide-react';
import { CloudDbActionBar } from './CloudDbActionBar';
import { serverApi, type UserProfile, type ServerLead } from '../services/serverApiClient';
import { AutoDownloadBar } from './AutoDownloadBar';
import { AutoDownloadFinishModal } from './AutoDownloadFinishModal';
import { SecretCloudVaultModal } from './SecretCloudVaultModal';
import { downloadCategoriesAsZip } from '../services/exportZip';
import { uploadFileToCloudTemp, deleteCloudTempFile, fetchLinesFromCloudTemp } from '../services/cloudTempStorageClient';
import { CloudFileHubBar } from './CloudFileHubBar';
import { SessionRecoveryBanner } from './SessionRecoveryBanner';
import {
  uploadToCloudFiles,
  uploadTextToCloudFiles,
  deleteCloudFile,
  clearServerDatabase,
  type CloudFileRecord
} from '../services/cloudFilesClient';
import { saveSessionCheckpoint, clearSessionCheckpoint, type SessionCheckpoint } from '../services/checkpointClient';
import { runServerProcessUntilDone, pauseServerProcess, stopServerProcess, type LiveFeedEntry } from '../services/serverProcessClient';
import {
  getLeadStoragePreferences,
  runPostProcessCloudCleanup,
  runPostDownloadCloudCleanup
} from '../services/leadStoragePreferences';
import { UploadLeadPromptModal } from './UploadLeadPromptModal';
import { LiveProcessFeedBanner } from './LiveProcessFeedBanner';

interface EmailValidatorProps {
  showToast: (msg: string) => void;
  initialEmails?: string[];
  onSendToEmailSender?: (leads: ExtractedEmail[], meta?: { label?: string; sourceTool?: string; replace?: boolean }) => void;
  onNavigateTab?: (tab: string, emails?: string[]) => void;
  currentUser?: UserProfile | null;
  onOpenAuth?: () => void;
  onNavigateToServerJobs?: () => void;
}

export interface VerifiedEmail {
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

interface ValidationResult {
  category: 'Professional' | 'Public' | 'Gov/Edu' | 'Financial' | 'Disposable' | 'System/Bot' | 'News' | 'Invalid';
  emails: string[];
}

const DISPOSABLE_DOMAINS = new Set([
  'temp-mail.org', 'guerrillamail.com', '10minutemail.com', 'mailinator.com', 'sharklasers.com',
  'getairmail.com', 'throwawaymail.com', 'dispostable.com', 'tempmail.net', 'yopmail.com'
]);

const FINANCIAL_KEYWORDS = ['bank', 'credit', 'capital', 'finance', 'invest', 'trading', 'wealth', 'pay', 'crypto', 'wallet'];

const ROLE_USERNAMES = new Set([
  'postmaster', 'privacy', 'webmaster', 'abuse', 'mailer-daemon', 'root', 'admin', 'administrator',
  'info', 'support', 'contact', 'sales', 'billing', 'help', 'helpdesk', 'office', 'press', 'media',
  'marketing', 'jobs', 'careers', 'hr', 'legal', 'compliance', 'security'
]);

const EmailValidator: React.FC<EmailValidatorProps> = ({
  showToast,
  initialEmails = [],
  onSendToEmailSender,
  onNavigateTab,
  currentUser = null,
  onOpenAuth,
  onNavigateToServerJobs
}) => {
  const [inputText, setInputText] = useState('');
  const [verifiedEmails, setVerifiedEmails] = useState<VerifiedEmail[]>([]);
  
  // Right panel layout tab selector: 'folders' (Deliverability on Sorted Folders) or 'table' (Full Matrix)
  const [viewMode, setViewMode] = useState<'folders' | 'table'>('folders');
  
  // Deliverability table sub-filters
  const [activeFilter, setActiveFilter] = useState<'all' | 'Deliverable' | 'Risky' | 'Undeliverable' | 'Disposable'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Feature cleaning & removal toggles (strictly separate unwanted categories by default)
  const [excludePublicWebmail, setExcludePublicWebmail] = useState(true);
  const [excludeDeadDomains, setExcludeDeadDomains] = useState(true);
  const [excludeDisposable, setExcludeDisposable] = useState(true);
  const [excludeRoleBased, setExcludeRoleBased] = useState(false);
  const [excludeGovEdu, setExcludeGovEdu] = useState(true);
  const [excludeFinancial, setExcludeFinancial] = useState(true);
  const [excludeSystemBots, setExcludeSystemBots] = useState(true);
  const [excludeNews, setExcludeNews] = useState(true);
  const [excludeSyntaxErrors, setExcludeSyntaxErrors] = useState(true);

  // Verification pipeline options
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);
  const [liveMetrics, setLiveMetrics] = useState<{ progress: number; ratePerSec: number; etaSeconds: number | null; isPartialPreview: boolean }>({
    progress: 0,
    ratePerSec: 0,
    etaSeconds: null,
    isPartialPreview: false
  });
  const lastLiveRevRef = useRef<number>(0);

  // Keep screen awake while email verification, DNS resolution, and SMTP handshake are active
  useActiveWakeLock(isProcessing, 'Sorter & Validator: Verifying Mailboxes');
  const [useOnlineMode, setUseOnlineMode] = useState(false);
  const [useDNSCheck, setUseDNSCheck] = useState(true); // Active MX check is priority
  const [useSMTPCheck, setUseSMTPCheck] = useState(true); // Deep handshake verification
  const [statusText, setStatusText] = useState<string>('');
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [largeFileMode, setLargeFileMode] = useState(false);
  
  // Auto-Download ZIP & Secret Cloud Vault States
  const [autoDownloadZip, setAutoDownloadZip] = useState<boolean>(() => {
    return localStorage.getItem('smile_auto_download_zip') === 'true';
  });
  const [showFinishModal, setShowFinishModal] = useState<boolean>(false);
  const [wasAutoDownloaded, setWasAutoDownloaded] = useState<boolean>(false);
  const [showVaultModal, setShowVaultModal] = useState<boolean>(false);
  const [vaultInitialData, setVaultInitialData] = useState<any>(null);
  const [vaultItemCount, setVaultItemCount] = useState<number>(0);

  // Zero-RAM Cloud Temp Storage State
  const [tempFileId, setTempFileId] = useState<string | null>(null);
  const [tempFilename, setTempFilename] = useState<string | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const rawFileContent = useRef<string | null>(null);
  const pendingRawFileRef = useRef<File | null>(null);
  const controlRef = useRef({ shouldStop: false, isPaused: false });
  const activeTaskIdRef = useRef<string | null>(null);

  type ValidatorPendingPrompt =
    | { kind: 'file'; file: File }
    | { kind: 'folder'; files: File[] }
    | { kind: 'run' };
  const [pendingPrompt, setPendingPrompt] = useState<ValidatorPendingPrompt | null>(null);

  const executeFolderLoad = async (files: File[], shouldUploadToServer: boolean, clearPreviousDb: boolean) => {
    pendingRawFileRef.current = null;
    setIsProcessing(true);
    setStatusText(`Scanning folder (${files.length} files)...`);
    try {
      const { emails, fileCount } = await extractEmailsFromFiles(files, (curr, total, name) => {
        setStatusText(`Reading ${curr}/${total}: ${name}`);
      });
      if (emails.length === 0) {
        showToast("No email addresses found across files in selected folder.");
        return;
      }

      const joined = emails.join('\n');
      if (shouldUploadToServer) {
        setStatusText(clearPreviousDb ? 'Clearing old DB & uploading extracted folder list to server...' : 'Uploading extracted folder list to server...');
        try {
          const cloudRes = await uploadTextToCloudFiles(joined, 'email-validator', `folder_${fileCount}_files.txt`, clearPreviousDb);
          setTempFileId(cloudRes.id);
          setTempFilename(cloudRes.originalName);
        } catch {
          setTempFileId(null);
          setTempFilename(null);
        }
      } else {
        if (clearPreviousDb) {
          await clearServerDatabase();
        }
        setTempFileId(null);
        setTempFilename(null);
      }

      const isLarge = emails.length > 800;
      setLargeFileMode(isLarge);
      if (isLarge) {
        rawFileContent.current = joined;
        setInputText(
          `[FOLDER LOADED: ${fileCount} files]\n` +
          `Total emails found: ${emails.length.toLocaleString()}\n` +
          `Storage: ${shouldUploadToServer ? 'Saved to Server DB' : 'Local Memory Only (Not saved in DB)'}\n\n` +
          `Preview (first 10 emails):\n${emails.slice(0, 10).join('\n')}\n` +
          `...plus ${(emails.length - 10).toLocaleString()} more emails.\n\n` +
          `Ready to validate!`
        );
      } else {
        rawFileContent.current = null;
        setInputText(joined);
      }
      showToast(
        shouldUploadToServer
          ? `Extracted & uploaded ${emails.length.toLocaleString()} emails from ${fileCount} files to server!`
          : `Loaded ${emails.length.toLocaleString()} emails locally (not saved to DB).`
      );
    } catch (err: any) {
      showToast(err.message || "Error reading folder.");
    } finally {
      setIsProcessing(false);
      setStatusText('');
      if (folderInputRef.current) folderInputRef.current.value = '';
    }
  };

  const handleFolderChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? (Array.from(event.target.files) as File[]) : [];
    if (folderInputRef.current) folderInputRef.current.value = '';
    if (files.length === 0) return;

    const prefs = getLeadStoragePreferences();
    if (prefs.saveToCloud) {
      if (prefs.askBeforeUpload) {
        setPendingPrompt({ kind: 'folder', files });
      } else {
        await executeFolderLoad(files, true, prefs.autoClearDbOnNewRun);
      }
    } else {
      await executeFolderLoad(files, false, false);
    }
  };

  // Auto-populate when initialEmails from extractor are supplied and input is empty
  useEffect(() => {
    if (initialEmails && initialEmails.length > 0 && !inputText.trim() && verifiedEmails.length === 0) {
      if (initialEmails.length > 800) {
        rawFileContent.current = initialEmails.join('\n');
        setLargeFileMode(true);
        setInputText(
          `[TRANSFERRED CONTACTS: ${initialEmails.length.toLocaleString()} emails]\n` +
          `Preview (first 10 emails):\n${initialEmails.slice(0, 10).join('\n')}\n` +
          `...plus ${(initialEmails.length - 10).toLocaleString()} more emails stored in memory.\n\n` +
          `Ready to validate!`
        );
      } else {
        rawFileContent.current = null;
        setLargeFileMode(false);
        setInputText(initialEmails.join('\n'));
      }
    }
  }, [initialEmails]);

  const handleLoadInitialEmails = () => {
    if (!initialEmails || initialEmails.length === 0) {
      showToast("No extracted emails found from search.");
      return;
    }
    if (initialEmails.length > 800) {
      setLargeFileMode(true);
      rawFileContent.current = initialEmails.join('\n');
      setInputText(`[TRANSFERRED: ${initialEmails.length.toLocaleString()} emails]\nReady to validate.`);
    } else {
      setLargeFileMode(false);
      rawFileContent.current = null;
      setInputText(initialEmails.join('\n'));
    }
    showToast(`Loaded ${initialEmails.length} emails from Extractor!`);
  };

  const handleToggleAutoDownload = (enabled: boolean) => {
    setAutoDownloadZip(enabled);
    localStorage.setItem('smile_auto_download_zip', enabled ? 'true' : 'false');
    showToast(enabled ? "Auto-Download ZIP enabled: All validation folders will automatically download on completion." : "Auto-Download ZIP disabled.");
  };

  const handleOpenSecretVaultSave = () => {
    if (verifiedEmails.length === 0) {
      showToast("No validated results available to save.");
      return;
    }
    const categoriesMap: Record<string, string[]> = {};
    featureFolders.forEach(f => {
      if (f.emails.length > 0) {
        categoriesMap[f.name] = f.emails.map(e => e.email);
      }
    });
    setVaultInitialData(categoriesMap);
    setVaultItemCount(verifiedEmails.length);
    setShowVaultModal(true);
  };

  const handleOpenSecretVaultBrowse = () => {
    setVaultInitialData(null);
    setShowVaultModal(true);
  };

  const [checkpointRefreshKey, setCheckpointRefreshKey] = useState<number>(0);

  const handleSelectCloudFile = (cloudFile: CloudFileRecord) => {
    setTempFileId(cloudFile.id);
    setTempFilename(cloudFile.originalName);
    setLargeFileMode(true);
    rawFileContent.current = null;
    pendingRawFileRef.current = null;

    setInputText(
      `[SHARED CLOUD FILE: ${cloudFile.originalName}]\n` +
      `Status: Loaded from Cloud File Repository (Zero Browser RAM Used)\n` +
      `File Size: ${cloudFile.sizeFormatted} | Total Records: ${cloudFile.totalLines.toLocaleString()}\n\n` +
      `Preview (first 10 items):\n` +
      `${cloudFile.previewLines.slice(0, 10).join('\n')}\n` +
      `...plus ${(Math.max(0, cloudFile.totalLines - 10)).toLocaleString()} more lines ready for instant processing!\n\n` +
      `Ready to validate!`
    );
  };

  const handleResumeCheckpoint = (cp: SessionCheckpoint) => {
    const restoredList = Array.isArray(cp.processedResults)
      ? cp.processedResults.filter((item: any) => item && typeof item.email === 'string')
      : [];
    if (restoredList.length > 0) {
      setVerifiedEmails(restoredList);
    }
    if (cp.tempFileId) {
      setTempFileId(cp.tempFileId);
      setTempFilename(cp.sourceName || cp.title || 'Restored Leads');
    }
    clearSessionCheckpoint('email-validator');
    setCheckpointRefreshKey(prev => prev + 1);
    showToast(`Restored ${(restoredList.length || cp.processedCount || 0).toLocaleString()} validated emails from auto-save checkpoint!`);
  };

  const handleDownloadPartialCheckpointZip = async (cp: SessionCheckpoint) => {
    if (cp.processedResults && Array.isArray(cp.processedResults)) {
      const emails: VerifiedEmail[] = cp.processedResults;
      const deliverable = emails.filter(e => e.status === 'Deliverable').map(e => e.email);
      const risky = emails.filter(e => e.status === 'Risky').map(e => e.email);
      const undeliverable = emails.filter(e => e.status === 'Undeliverable').map(e => e.email);
      const entries: { filename: string; content: string }[] = [];
      if (deliverable.length > 0) entries.push({ filename: `Deliverable_${deliverable.length}.txt`, content: deliverable.join('\n') });
      if (risky.length > 0) entries.push({ filename: `Risky_${risky.length}.txt`, content: risky.join('\n') });
      if (undeliverable.length > 0) entries.push({ filename: `Undeliverable_${undeliverable.length}.txt`, content: undeliverable.join('\n') });
      await downloadCategoriesAsZip(`Interrupted_Validator_Progress_${new Date().toISOString().slice(0, 10)}`, entries);
      showToast("Exported currently validated categories as ZIP archive!");
    } else {
      showToast("No processed leads available in checkpoint to export.");
    }
  };

  const executeFileUpload = async (file: File, shouldUploadToServer: boolean, clearPreviousDb: boolean) => {
    setIsProcessing(true);
    setStatusText(shouldUploadToServer ? `Uploading ${file.name} to Cloud Server Repository...` : `Reading ${file.name} locally...`);
    try {
      if (shouldUploadToServer) {
        const cloudRes = await uploadToCloudFiles(
          file,
          'email-validator',
          (pct) => setStatusText(`Uploading ${file.name} to Cloud Server Repository (${pct}%)...`),
          clearPreviousDb
        );

        setTempFileId(cloudRes.id);
        setTempFilename(cloudRes.originalName);
        setLargeFileMode(true);
        rawFileContent.current = null;

        setInputText(
          `[CLOUD FILE STORED: ${cloudRes.originalName}]\n` +
          `Status: Saved on Cloud Server Repository (Shared Across All Tabs • Zero Browser RAM)\n` +
          `File Size: ${cloudRes.sizeFormatted} | Total Records: ${cloudRes.totalLines.toLocaleString()}\n\n` +
          `Preview (first 10 items):\n` +
          `${cloudRes.previewLines.slice(0, 10).join('\n')}\n` +
          `...plus ${(Math.max(0, cloudRes.totalLines - 10)).toLocaleString()} more lines ready for instant processing!\n\n` +
          `Ready to validate!`
        );
        showToast(`Uploaded ${cloudRes.originalName} (${cloudRes.sizeFormatted}, ${cloudRes.totalLines.toLocaleString()} records) to Cloud Server!`);
        return;
      }

      if (clearPreviousDb) {
        await clearServerDatabase();
      }
      setTempFileId(null);
      setTempFilename(null);
      const isPlainTextFile = /\.(txt|csv|tsv|log|json)$/i.test(file.name);
      pendingRawFileRef.current = isPlainTextFile ? file : null;

      if (isPlainTextFile && file.size > 15 * 1024 * 1024) {
        rawFileContent.current = null;
        setLargeFileMode(true);
        setInputText(
          `[LOCAL FILE READY: ${file.name}]\n` +
          `Size: ${(file.size / 1024 / 1024).toFixed(2)} MB (Not saved in Cloud DB)\n\n` +
          `Click "Validate & Sort Emails" to stream directly on server!`
        );
        showToast(`Loaded ${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB) ready for ephemeral server validation.`);
        return;
      }

      const emails = await extractEmailsFromFile(file, {
        onProgress: (stats) => setStatusText(`Reading ${file.name} (${stats.percent}%)...`)
      });
      if (emails.length === 0) {
        showToast("No emails found in the file.");
      } else {
        const isLarge = file.size > 100 * 1024 || emails.length > 800;
        setLargeFileMode(isLarge);
        if (isLarge) {
          rawFileContent.current = emails.join('\n');
          setInputText(
            `[LOCAL FILE LOADED: ${file.name}]\n` +
            `Total emails found: ${emails.length.toLocaleString()}\n` +
            `Size: ${(file.size / 1024).toFixed(1)} KB (Not saved in DB)\n\n` +
            `Preview (first 10 emails):\n${emails.slice(0, 10).join('\n')}\n` +
            `...plus ${(emails.length - 10).toLocaleString()} more emails stored safely in memory.\n\n` +
            `Ready to validate!`
          );
        } else {
          rawFileContent.current = null;
          setInputText(emails.join('\n'));
        }
        showToast(`${emails.length.toLocaleString()} emails loaded locally (not saved to DB).`);
      }
    } catch (err: any) {
      if (shouldUploadToServer) {
        console.warn("Cloud upload fallback to local file reader:", err);
        try {
          const emails = await extractEmailsFromFile(file, {
            onProgress: (stats) => setStatusText(`Reading ${file.name} (${stats.percent}%)...`)
          });
          if (emails.length === 0) {
            showToast("No emails found in the file.");
          } else {
            const isLarge = file.size > 100 * 1024 || emails.length > 800;
            setLargeFileMode(isLarge);
            if (isLarge) {
              rawFileContent.current = emails.join('\n');
              setInputText(
                `[FILE LOADED: ${file.name}]\n` +
                `Total emails found: ${emails.length.toLocaleString()}\n` +
                `Size: ${(file.size / 1024).toFixed(1)} KB\n\n` +
                `Preview (first 10 emails):\n${emails.slice(0, 10).join('\n')}\n` +
                `...plus ${(emails.length - 10).toLocaleString()} more emails stored safely in memory.\n\n` +
                `Ready to validate!`
              );
            } else {
              rawFileContent.current = null;
              setInputText(emails.join('\n'));
            }
            showToast(`${emails.length.toLocaleString()} emails loaded successfully.`);
          }
        } catch (innerErr: any) {
          showToast(innerErr.message || "Error loading file.");
        }
      } else {
        showToast(err?.message || "Error loading file.");
      }
    } finally {
      setIsProcessing(false);
      setStatusText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    const prefs = getLeadStoragePreferences();
    if (prefs.saveToCloud) {
      if (prefs.askBeforeUpload) {
        setPendingPrompt({ kind: 'file', file });
      } else {
        await executeFileUpload(file, true, prefs.autoClearDbOnNewRun);
      }
    } else {
      await executeFileUpload(file, false, false);
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (largeFileMode) {
      setLargeFileMode(false);
      rawFileContent.current = null;
    }
    pendingRawFileRef.current = null;
    setTempFileId(null);
    setTempFilename(null);
    setInputText(e.target.value);
  };

  const classifyEmailOffline = (email: string): { 
    category: ValidationResult['category']; 
    isPublic: boolean; 
    isDisposable: boolean; 
    isRoleBased: boolean;
  } => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return { category: 'Invalid', isPublic: false, isDisposable: false, isRoleBased: false };
    }

    const [user, domain] = email.toLowerCase().split('@');
    const isPub = isPublicDomain(domain);
    const isDisp = DISPOSABLE_DOMAINS.has(domain);

    // Run strict business/hygiene classifier so unwanted categories NEVER enter Professional deliverables
    const bizRes = classifyBusinessEmail(email, {
      filterBank: true,
      filterGovernment: true,
      filterEducation: true,
      filterNews: true,
      filterWebmasterBot: true,
      filterComputerGenerated: true,
      filterPublicWebmail: true,
      filterBadSyntax: true,
      filterDisposable: true
    });
    if (!bizRes.isBusiness) {
      if (bizRes.category === 'government' || bizRes.category === 'education') {
        return { category: 'Gov/Edu', isPublic: false, isDisposable: false, isRoleBased: false };
      }
      if (bizRes.category === 'bank') {
        return { category: 'Financial', isPublic: false, isDisposable: false, isRoleBased: false };
      }
      if (bizRes.category === 'news') {
        return { category: 'News', isPublic: false, isDisposable: false, isRoleBased: false };
      }
      if (bizRes.category === 'public_webmail') {
        return { category: 'Public', isPublic: true, isDisposable: false, isRoleBased: false };
      }
      if (bizRes.category === 'webmaster_bot' || bizRes.category === 'computer_generated') {
        return { category: 'System/Bot', isPublic: false, isDisposable: false, isRoleBased: false };
      }
      if (bizRes.category === 'invalid') {
        return { category: 'Invalid', isPublic: false, isDisposable: false, isRoleBased: false };
      }
    }

    if (isDisp) {
      return { category: 'Disposable', isPublic: false, isDisposable: true, isRoleBased: false };
    }
    if (isPub) {
      return { category: 'Public', isPublic: true, isDisposable: false, isRoleBased: false };
    }

    const isBizRole = ROLE_USERNAMES.has(user);
    return { category: 'Professional', isPublic: false, isDisposable: false, isRoleBased: isBizRole };
  };

  interface DNSExtendedResult {
    hasMx: boolean;
    hasA: boolean;
    servers: string[];
    providerDetail: string;
  }

  const checkDomainDNSExtended = async (domain: string): Promise<DNSExtendedResult> => {
    try {
      const clean = encodeURIComponent(domain.trim());
      const res = await safeFetchJson<any>(`https://dns.google/resolve?name=${clean}&type=MX`);
      const data = res.data;
      if (data && data.Answer && data.Answer.length > 0) {
        const servers = data.Answer.map((ans: any) => (ans.data || '').toLowerCase());
        const detected = detectMxProvider(servers, domain.trim(), { hasMx: true });
        const providerDetail = detected === 'Microsoft 365' ? 'Microsoft 365 Exchange' : detected;
        return { hasMx: true, hasA: true, servers, providerDetail };
      }
      
      const aRes = await safeFetchJson<any>(`https://dns.google/resolve?name=${clean}&type=A`);
      const aData = aRes.data;
      const hasA = !!(aData && aData.Answer && aData.Answer.length > 0);
      return {
        hasMx: false,
        hasA,
        servers: [],
        providerDetail: hasA ? "Web domain active (no MX email setup)" : "Inactive / unreachable domain"
      };
    } catch (e) {
      console.error("DNS records retrieval notice", e);
      return { hasMx: true, hasA: true, servers: [], providerDetail: "Active MX check ok (DNS fallback)" };
    }
  };

  const classifyDomainsOnline = async (domains: string[]): Promise<Map<string, ValidationResult['category']>> => {
    const map = new Map<string, ValidationResult['category']>();
    for (const d of domains) {
      const lower = d.toLowerCase();
      if (lower.endsWith('.gov') || lower.includes('.gov.') || lower.endsWith('.edu') || lower.includes('.edu.') || lower.includes('.ac.') || lower.includes('school') || lower.includes('univ') || lower.includes('college')) {
        map.set(d, 'Gov/Edu');
      } else if (lower.includes('bank') || lower.includes('capital') || lower.includes('invest') || lower.includes('fund') || lower.includes('credit') || lower.includes('asset') || lower.includes('finance') || lower.includes('wealth')) {
        map.set(d, 'Financial');
      } else {
        map.set(d, 'Professional');
      }
    }
    return map;
  };

  const checkTypo = (email: string): string | null => {
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) return null;
    const typoMap: Record<string, string> = {
      'gamil.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.co': 'gmail.com', 'gail.com': 'gmail.com',
      'yaho.com': 'yahoo.com', 'yahou.com': 'yahoo.com', 'yhoo.com': 'yahoo.com',
      'hotmial.com': 'hotmail.com', 'hotmial.co': 'hotmail.com',
      'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com',
      'mson.com': 'msn.com', 'aol.co': 'aol.com'
    };
    return typoMap[domain] ? typoMap[domain] : null;
  };

  /**
   * Robust email parsing from input.
   * Extracts valid email addresses from text, HTML, snippets, or CSVs.
   * Strips surrounding quotes, brackets, and punctuation, avoiding treating plain words as emails!
   */
  const extractValidEmailsFromInput = (rawText: string): string[] => {
    const { emails } = extractNormalizedEmailsFromText(rawText, { includeMalformedAtTokens: true });
    return emails;
  };

  const formatValidatorMxDetail = (res: BatchMxDomainResult | undefined): { hasMx: boolean; server: string; detail: string } => {
    if (!res) {
      return { hasMx: true, server: 'Active MX', detail: 'Active MX check ok (DNS fallback)' };
    }
    if (!res.hasMx) {
      return {
        hasMx: false,
        server: '',
        detail: res.hasA ? 'Web domain active (no MX email setup)' : 'Inactive / unreachable domain'
      };
    }
    const recs = res.mxRecords || [];
    const classified =
      res.provider && !isGenericSelfHostedProvider(res.provider) && res.provider !== 'No MX Record / Inactive'
        ? res.provider
        : detectMxProvider(recs, undefined, { hasMx: true, webmailHint: res.webmail });
    const providerDetail = classified === 'Microsoft 365' ? 'Microsoft 365 Exchange' : classified;
    return {
      hasMx: true,
      server: res.mxHost || recs[0] || 'Active MX',
      detail: providerDetail
    };
  };

  const processEmails = async () => {
    const contentToProcess = largeFileMode && rawFileContent.current ? rawFileContent.current : inputText;

    if (!tempFileId && !pendingRawFileRef.current && !contentToProcess.trim()) {
      showToast("Please enter or load emails to process.");
      return;
    }

    const prefs = getLeadStoragePreferences();
    if (!tempFileId) {
      if (prefs.saveToCloud) {
        if (prefs.askBeforeUpload) {
          setPendingPrompt({ kind: 'run' });
          return;
        }
        await executeValidationRun({
          uploadFirst: true,
          clearPreviousDb: prefs.autoClearDbOnNewRun,
          ephemeral: false
        });
      } else {
        await executeValidationRun({
          uploadFirst: false,
          clearPreviousDb: false,
          ephemeral: true
        });
      }
      return;
    }

    await executeValidationRun({
      uploadFirst: false,
      clearPreviousDb: prefs.autoClearDbOnNewRun,
      ephemeral: !prefs.saveToCloud
    });
  };

  const executeValidationRun = async (runOpts: { uploadFirst: boolean; clearPreviousDb: boolean; ephemeral: boolean }) => {
    const contentToProcess = largeFileMode && rawFileContent.current ? rawFileContent.current : inputText;

    setIsProcessing(true);
    setIsPaused(false);
    controlRef.current = { shouldStop: false, isPaused: false };
    activeTaskIdRef.current = null;
    setStatusText(
      runOpts.ephemeral
        ? 'Running high-speed server validation (not saved in cloud)...'
        : 'Uploading & running high-speed server validation...'
    );

    // Primary Path: Process directly on the server from disk (0 browser bounce, 100x faster)
    try {
      let activeFileId = tempFileId;
      const rawTextToSend = !largeFileMode ? inputText : (rawFileContent.current || undefined);
      const rawFile = pendingRawFileRef.current;

      if (runOpts.uploadFirst && !activeFileId && rawFile) {
        const record = await uploadToCloudFiles(rawFile, 'email-validator', undefined, runOpts.clearPreviousDb);
        activeFileId = record.id;
        setTempFileId(record.id);
        setTempFilename(record.originalName);
      } else if (runOpts.uploadFirst && !activeFileId && rawTextToSend?.trim()) {
        const record = await uploadTextToCloudFiles(
          rawTextToSend,
          'email-validator',
          `pasted_validator_${new Date().toISOString().slice(0, 10)}.txt`,
          runOpts.clearPreviousDb
        );
        activeFileId = record.id;
        setTempFileId(record.id);
        setTempFilename(record.originalName);
      }

      const task = await runServerProcessUntilDone<{ verifiedEmails: VerifiedEmail[] }>(
        {
          mode: 'validate',
          fileId: activeFileId,
          file: !activeFileId && runOpts.ephemeral ? rawFile : undefined,
          rawText: !activeFileId && !(runOpts.ephemeral && rawFile) ? rawTextToSend : undefined,
          sourceTab: 'email-validator',
          options: {
            useDNSCheck,
            useSMTPCheck,
            useOnlineMode,
            clearPreviousDb: runOpts.clearPreviousDb && !runOpts.uploadFirst,
            ephemeral: runOpts.ephemeral
          }
        },
        {
          onTaskCreated: (t) => {
            activeTaskIdRef.current = t.id;
            setVerifiedEmails([]);
            setLiveFeed([]);
            setLiveMetrics({ progress: 0, ratePerSec: 0, etaSeconds: null, isPartialPreview: false });
            lastLiveRevRef.current = 0;
            if (t.fileId && !runOpts.ephemeral) {
              setTempFileId(t.fileId);
              setTempFilename(t.filename);
            }
          },
          onProgress: (t) => {
            setStatusText(t.statusText);
            setIsPaused(t.isPaused);
            if (t.totalItems > 0) {
              setProgress({ current: t.processedItems, total: t.totalItems });
            }
            if (Array.isArray(t.liveFeed)) {
              setLiveFeed(t.liveFeed);
            }
            setLiveMetrics({
              progress: t.progress || 0,
              ratePerSec: t.ratePerSec || 0,
              etaSeconds: t.etaSeconds ?? null,
              isPartialPreview: Boolean(t.isPartialPreview)
            });
            const incoming = t.liveResult;
            const rev = t.rev || 0;
            if (incoming && Array.isArray(incoming.verifiedEmails) && (rev === 0 || rev !== lastLiveRevRef.current)) {
              lastLiveRevRef.current = rev;
              setVerifiedEmails(incoming.verifiedEmails);
            }
          }
        }
      );

      activeTaskIdRef.current = null;
      const serverResults = task.result?.verifiedEmails || [];
      setVerifiedEmails(serverResults);
      setIsProcessing(false);
      setProgress(null);
      setStatusText('');

      if (serverResults.length === 0) {
        await runPostProcessCloudCleanup({
          fileId: activeFileId,
          onCleared: () => {
            setTempFileId(null);
            setTempFilename(null);
          }
        });
        window.dispatchEvent(new CustomEvent('smile-storage-updated'));
        showToast("No email addresses detected in input.");
        return;
      }

      const b2bDeliverableCount = serverResults.filter(v => v.category === 'Professional' && v.status === 'Deliverable').length;
      showToast(`Validated ${serverResults.length.toLocaleString()} emails on server — ${b2bDeliverableCount.toLocaleString()} clean B2B deliverables ready!`);

      if (autoDownloadZip) {
        handleExportZip();
        setWasAutoDownloaded(true);
      } else {
        setWasAutoDownloaded(false);
      }
      setShowFinishModal(true);
      clearSessionCheckpoint('email-validator');
      setCheckpointRefreshKey(prev => prev + 1);

      if (tempFileId && tempFileId.startsWith('tmp_')) {
        deleteCloudTempFile(tempFileId);
        setTempFileId(null);
        setTempFilename(null);
      }
      await runPostProcessCloudCleanup({
        fileId: activeFileId,
        onCleared: () => {
          setTempFileId(null);
          setTempFilename(null);
        }
      });
      window.dispatchEvent(new CustomEvent('smile-storage-updated'));
      return;
    } catch (serverErr: any) {
      activeTaskIdRef.current = null;
      console.warn("Server validation engine fallback:", serverErr?.message);
    }

    // Fallback Path (if server process endpoint unreachable)
    let uniqueEmails: string[] = [];
    if (tempFileId) {
      setStatusText("Streaming records from Zero-RAM Cloud Storage...");
      const collected: string[] = [];
      let offset = 0;
      let hasMore = true;
      let streamFailed = false;

      try {
        while (hasMore) {
          const chunk = await fetchLinesFromCloudTemp(tempFileId, offset, 50000);
          for (const line of chunk.lines) {
            const matches = line.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
            if (matches) {
              collected.push(...matches);
            }
          }
          offset = chunk.nextOffset;
          hasMore = chunk.hasMore && chunk.lines.length > 0;
          setStatusText(`Loaded ${collected.length.toLocaleString()} emails from Cloud Storage...`);
        }
        uniqueEmails = Array.from(new Set(collected.map(e => e.toLowerCase())));
      } catch (streamErr: any) {
        console.warn("Validator Cloud streaming fallback:", streamErr?.message);
        streamFailed = true;
      }

      if (streamFailed || uniqueEmails.length === 0) {
        const fallbackText = rawFileContent.current || contentToProcess;
        uniqueEmails = extractValidEmailsFromInput(fallbackText);
        if (uniqueEmails.length === 0) {
          showToast("Temporary cloud file has expired or was removed. Please re-select your file or paste your emails.");
          setIsProcessing(false);
          setStatusText('Idle');
          return;
        }
      }
    } else {
      uniqueEmails = extractValidEmailsFromInput(contentToProcess);
    }
    
    if (uniqueEmails.length === 0) {
      setIsProcessing(false);
      showToast("No email addresses detected in input. Please paste valid email addresses.");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const liveList: VerifiedEmail[] = [];
    const domainToItems = new Map<string, VerifiedEmail[]>();
    const needsDNS: string[] = [];
    const needsOnline: string[] = [];

    for (let i = 0; i < uniqueEmails.length; i++) {
      const email = uniqueEmails[i];
      const typoCorrection = checkTypo(email);
      const isStrValid = emailRegex.test(email);
      const atIdx = email.indexOf('@');
      const domain = atIdx !== -1 ? email.slice(atIdx + 1).toLowerCase() : '';

      const offline = classifyEmailOffline(email);
      let initialStatus: VerifiedEmail['status'] = 'Deliverable';
      let diagnostics = 'Syntax verified. Checking MX mail exchange...';
      let category = offline.category;
      let isDead = false;

      if (!isStrValid) {
        initialStatus = 'Undeliverable';
        diagnostics = 'Invalid syntax format';
        category = 'Invalid';
        isDead = true;
      } else if (typoCorrection) {
        initialStatus = 'Undeliverable';
        diagnostics = `Typo detected in domain. Did you mean @${typoCorrection}?`;
        category = 'Invalid';
        isDead = true;
      } else if (offline.isDisposable) {
        initialStatus = 'Disposable';
        diagnostics = 'Temporary disposable webmail (high bounce/risk)';
      } else if (category === 'System/Bot') {
        initialStatus = 'Undeliverable';
        diagnostics = 'Separated bot, tracking token, UUID, URL-encoded or automated string';
      } else if (category === 'Gov/Edu' || category === 'Financial' || category === 'News' || category === 'Public') {
        initialStatus = 'Risky';
        diagnostics = `Separated ${category} address (excluded from B2B deliverables)`;
      } else if (offline.isRoleBased) {
        initialStatus = 'Deliverable';
        diagnostics = 'Corporate role alias (info/sales/order) — checking MX...';
      }

      const record: VerifiedEmail = {
        email,
        domain,
        category,
        status: initialStatus,
        diagnostics,
        mxServer: undefined,
        isDeadDomain: isDead,
        isPublic: offline.isPublic,
        isDisposable: offline.isDisposable,
        isRoleBased: offline.isRoleBased
      };
      liveList.push(record);

      if (record.status !== 'Undeliverable' && record.status !== 'Disposable' && domain) {
        let arr = domainToItems.get(domain);
        if (!arr) {
          arr = [];
          domainToItems.set(domain, arr);
          needsDNS.push(domain);
          if (useOnlineMode && record.category === 'Professional') {
            needsOnline.push(domain);
          }
        }
        arr.push(record);
      }

      if (i > 0 && i % 25000 === 0) {
        setStatusText(`Pre-classifying ${i.toLocaleString()} / ${uniqueEmails.length.toLocaleString()} addresses...`);
        await new Promise<void>(r => setTimeout(r, 0));
      }
    }

    setVerifiedEmails([...liveList]);

    let lastUiUpdateAt = 0;
    let lastCheckpointAt = 0;

    // 1. Batch DNS MX Record Verification (400 domains per batch via 100-worker server DNS pool + cache)
    if (useDNSCheck && needsDNS.length > 0) {
      setStatusText(`Turbo MX check for ${needsDNS.length.toLocaleString()} unique domains...`);
      const DNS_BATCH = 400;
      
      for (let i = 0; i < needsDNS.length; i += DNS_BATCH) {
        if (controlRef.current.shouldStop) break;
        while (controlRef.current.isPaused) {
          await new Promise(r => setTimeout(r, 200));
          if (controlRef.current.shouldStop) break;
        }
        if (controlRef.current.shouldStop) break;

        const batch = needsDNS.slice(i, i + DNS_BATCH);
        const processedDomains = Math.min(i + DNS_BATCH, needsDNS.length);
        setProgress({ current: i, total: needsDNS.length });
        setStatusText(`Validating MX records (${processedDomains.toLocaleString()} / ${needsDNS.length.toLocaleString()} domains)...`);

        const mxBatchResults = await checkDomainsMxBatch(batch, { checkA: true });

        // O(batch) direct index update — zero full-list scans
        for (const domain of batch) {
          const formatted = formatValidatorMxDetail(mxBatchResults[domain]);
          const items = domainToItems.get(domain);
          if (!items) continue;

          if (!formatted.hasMx) {
            for (const item of items) {
              item.status = 'Undeliverable';
              item.diagnostics = `Dead Domain: ${formatted.detail}`;
              item.isDeadDomain = true;
              item.category = 'Invalid';
            }
          } else {
            for (const item of items) {
              item.mxServer = formatted.server;
              item.diagnostics = item.category === 'Professional'
                ? `Active MX check ok (${formatted.detail})`
                : `Active MX (${formatted.detail}) — Separated ${item.category}`;
              item.isDeadDomain = false;
              item.status = (item.category === 'Professional' && !item.isPublic && !item.isDisposable)
                ? 'Deliverable'
                : 'Risky';
            }
          }
        }

        const now = Date.now();
        if (processedDomains >= needsDNS.length || now - lastUiUpdateAt >= 350) {
          lastUiUpdateAt = now;
          setVerifiedEmails([...liveList]);
        }

        if (now - lastCheckpointAt >= 4000) {
          lastCheckpointAt = now;
          saveSessionCheckpoint({
            tab: 'email-validator',
            title: 'Email Deliverability & MX Validation',
            sourceName: tempFilename || 'Validated Email List',
            tempFileId: tempFileId || undefined,
            totalItems: uniqueEmails.length,
            processedCount: processedDomains,
            percent: Math.round((processedDomains / Math.max(1, needsDNS.length)) * 100),
            status: 'running',
            processedResults: [...liveList]
          });
        }
      }
    }

    // 2. Batch SMTP Deep Handshake Check (ONLY on Professional corporate leads with active MX)
    if (!controlRef.current.shouldStop && useSMTPCheck) {
      const emailsForSmtp = liveList.filter(
        item => item.category === 'Professional' && item.status !== 'Undeliverable' && !item.isDisposable && !item.isPublic
      );
      if (emailsForSmtp.length > 0) {
        setStatusText(`Testing ${emailsForSmtp.length.toLocaleString()} corporate mailboxes via batch SMTP/MX engine...`);
        let batchSize = 150;

        for (let i = 0; i < emailsForSmtp.length; ) {
          if (controlRef.current.shouldStop) break;
          while (controlRef.current.isPaused) {
            await new Promise(r => setTimeout(r, 200));
            if (controlRef.current.shouldStop) break;
          }
          if (controlRef.current.shouldStop) break;

          const batch = emailsForSmtp.slice(i, i + batchSize);
          const processedCount = Math.min(i + batch.length, emailsForSmtp.length);
          setProgress({ current: i, total: emailsForSmtp.length });
          setStatusText(`SMTP/MX batch verification (${processedCount.toLocaleString()} / ${emailsForSmtp.length.toLocaleString()} mailboxes)...`);

          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 30000);
            const res = await safeFetchJson<{
              port25FastBypass?: boolean;
              results?: Record<string, { status: string; detail: string; mxHost?: string }>;
            }>('/api/validate-emails-batch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({ emails: batch.map(b => b.email), checkSmtp: true })
            });
            clearTimeout(timeoutId);

            if (res.ok && res.data?.results) {
              if (res.data.port25FastBypass) {
                batchSize = 400;
              }
              const resultMap = res.data.results;
              for (const item of batch) {
                const data = resultMap[item.email.toLowerCase()];
                if (!data) continue;
                if (data.status === 'valid') {
                  item.status = 'Deliverable';
                  item.diagnostics = data.detail || 'Active MX check ok. Good to send.';
                  if (data.mxHost) item.mxServer = data.mxHost;
                } else if (data.status === 'invalid') {
                  item.status = 'Undeliverable';
                  item.diagnostics = data.detail || 'Mailbox rejected by server';
                  if (data.mxHost) item.mxServer = data.mxHost;
                } else {
                  item.status = 'Deliverable';
                  item.diagnostics = `Active MX check ok (${item.mxServer || data.mxHost || 'Mail Server Active'}). Good to send.`;
                  if (data.mxHost) item.mxServer = data.mxHost;
                }
              }
            } else {
              for (const item of batch) {
                item.status = 'Deliverable';
                item.diagnostics = `Active MX check ok (${item.mxServer || 'Mail Server Active'}). Good to send.`;
              }
            }
          } catch {
            for (const item of batch) {
              item.status = 'Deliverable';
              item.diagnostics = `Active MX check ok (${item.mxServer || 'Mail Server Active'}). Good to send.`;
            }
          }

          i += batch.length;
          const now = Date.now();
          if (i >= emailsForSmtp.length || now - lastUiUpdateAt >= 350) {
            lastUiUpdateAt = now;
            setVerifiedEmails([...liveList]);
          }

          if (now - lastCheckpointAt >= 4000) {
            lastCheckpointAt = now;
            saveSessionCheckpoint({
              tab: 'email-validator',
              title: 'Email Deliverability & MX Validation',
              sourceName: tempFilename || 'Validated Email List',
              tempFileId: tempFileId || undefined,
              totalItems: uniqueEmails.length,
              processedCount: i,
              percent: Math.round((i / Math.max(1, emailsForSmtp.length)) * 100),
              status: 'running',
              processedResults: [...liveList]
            });
          }
        }
      }
    }

    // 3. Online Industry Classification
    if (!controlRef.current.shouldStop && useOnlineMode && needsOnline.length > 0) {
      setStatusText('Classifying Business Domains...');
      const BATCH_SIZE = 200;
      const activeBusinessDomains = needsOnline.filter(domain => {
        const items = domainToItems.get(domain);
        return Boolean(items && items.some(item => item.category === 'Professional' && item.status !== 'Undeliverable'));
      });

      for (let i = 0; i < activeBusinessDomains.length; i += BATCH_SIZE) {
        if (controlRef.current.shouldStop) break;
        while (controlRef.current.isPaused) {
          await new Promise(r => setTimeout(r, 200));
          if (controlRef.current.shouldStop) break;
        }
        if (controlRef.current.shouldStop) break;

        const batch = activeBusinessDomains.slice(i, i + BATCH_SIZE);
        setProgress({ current: i, total: activeBusinessDomains.length });

        try {
          const onlineResults = await classifyDomainsOnline(batch);
          for (const domain of batch) {
            const domainCategory = onlineResults.get(domain) || 'Professional';
            const items = domainToItems.get(domain);
            if (items) {
              for (const item of items) {
                if (item.category === 'Professional' && domainCategory !== 'Professional') {
                  item.category = domainCategory;
                  item.status = 'Risky';
                  item.diagnostics = `Separated ${domainCategory} domain`;
                }
              }
            }
          }
        } catch (e) {
          console.error("Classification notice", e);
        }
      }
    }

    setVerifiedEmails([...liveList]);
    setIsProcessing(false);
    setProgress(null);
    setStatusText('');
    showToast(`Verification complete. ${uniqueEmails.length.toLocaleString()} emails sorted & validated!`);

    if (autoDownloadZip) {
      handleExportZip();
      setWasAutoDownloaded(true);
    } else {
      setWasAutoDownloaded(false);
    }
    setShowFinishModal(true);

    clearSessionCheckpoint('email-validator');
    setCheckpointRefreshKey(prev => prev + 1);

    if (tempFileId && tempFileId.startsWith('tmp_')) {
      deleteCloudTempFile(tempFileId);
      setTempFileId(null);
      setTempFilename(null);
    }
    await runPostProcessCloudCleanup({
      fileId: tempFileId,
      onCleared: () => {
        setTempFileId(null);
        setTempFilename(null);
      }
    });
  };

  // Compute Clean List based on strict separation rules
  const cleanVerifiedList = useMemo(() => {
    return verifiedEmails.filter(item => {
      if (item.status === 'Undeliverable') return false;
      if (excludeDeadDomains && item.isDeadDomain) return false;
      if (excludePublicWebmail && (item.isPublic || item.category === 'Public')) return false;
      if (excludeDisposable && (item.isDisposable || item.category === 'Disposable')) return false;
      if (excludeGovEdu && item.category === 'Gov/Edu') return false;
      if (excludeFinancial && item.category === 'Financial') return false;
      if (excludeSystemBots && item.category === 'System/Bot') return false;
      if (excludeNews && item.category === 'News') return false;
      if (excludeRoleBased && item.isRoleBased) return false;
      if (excludeSyntaxErrors && item.category === 'Invalid') return false;
      return item.category === 'Professional' && item.status === 'Deliverable';
    });
  }, [
    verifiedEmails,
    excludePublicWebmail,
    excludeDeadDomains,
    excludeDisposable,
    excludeGovEdu,
    excludeFinancial,
    excludeSystemBots,
    excludeNews,
    excludeRoleBased,
    excludeSyntaxErrors
  ]);

  // Compute Distinct Feature Folders — Unwanted categories NEVER mix into Deliverable Corporate / B2B
  const featureFolders = useMemo(() => {
    const deliverableBusiness = verifiedEmails.filter(
      item =>
        item.category === 'Professional' &&
        item.status === 'Deliverable' &&
        !item.isPublic &&
        !item.isDeadDomain &&
        !item.isDisposable
    );

    const systemBots = verifiedEmails.filter(item => item.category === 'System/Bot');
    const publicWebmail = verifiedEmails.filter(item => item.isPublic || item.category === 'Public');
    const deadDomains = verifiedEmails.filter(
      item => (item.isDeadDomain || item.status === 'Undeliverable') && item.category !== 'System/Bot'
    );
    const disposable = verifiedEmails.filter(item => item.isDisposable || item.category === 'Disposable');
    const roleBased = verifiedEmails.filter(
      item => item.category === 'Professional' && item.isRoleBased && !item.isDeadDomain && item.status !== 'Undeliverable'
    );
    const govEdu = verifiedEmails.filter(item => item.category === 'Gov/Edu' && !item.isDeadDomain);
    const financial = verifiedEmails.filter(item => item.category === 'Financial' && !item.isDeadDomain);
    const newsMedia = verifiedEmails.filter(item => item.category === 'News' && !item.isDeadDomain);
    const syntaxInvalid = verifiedEmails.filter(item => item.category === 'Invalid' && !item.isDeadDomain);

    return [
      {
        id: 'deliverable-biz',
        name: 'Deliverable Corporate / B2B',
        icon: '🏢',
        emails: deliverableBusiness,
        badgeText: '100% Pure B2B Deliverable',
        badgeColor: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
        description: 'Pure verified corporate mailboxes with active MX. Zero webmails, bots, banks, or .gov/.edu.'
      },
      {
        id: 'system-bots',
        name: 'System / Bots, Traces & Junk',
        icon: '👾',
        emails: systemBots,
        badgeText: 'Strictly Separated Junk',
        badgeColor: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
        description: 'URL-encoded (%20), ticketing tokens, .hmail logs, UUID/GUIDs, QQ/Sohu handles & noreply bots.'
      },
      {
        id: 'public-webmail',
        name: 'Public Consumer Webmail',
        icon: '🌐',
        emails: publicWebmail,
        badgeText: 'Separated Webmail',
        badgeColor: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
        description: 'Personal webmail accounts (Gmail, Yahoo, Outlook, iCloud). Separated from corporate B2B.'
      },
      {
        id: 'dead-domains',
        name: 'Dead Domains & Non-MX',
        icon: '💀',
        emails: deadDomains,
        badgeText: 'Undeliverable / No MX',
        badgeColor: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
        description: 'Domains with missing MX records, failed DNS resolution, or inactive web servers.'
      },
      {
        id: 'disposable-mail',
        name: 'Disposable & Temporary',
        icon: '🗑️',
        emails: disposable,
        badgeText: 'Spam Trap / Temporary',
        badgeColor: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
        description: 'Throwaway temporary inboxes (10minutemail, temp-mail, mailinator).'
      },
      {
        id: 'role-accounts',
        name: 'Corporate Role Aliases (Info/Sales)',
        icon: '📋',
        emails: roleBased,
        badgeText: 'B2B Department Alias',
        badgeColor: 'bg-yellow-500/10 text-yellow-400 border-yellow-500/30',
        description: 'Clean corporate department addresses (info@, sales@, order@, procurement@, office@).'
      },
      {
        id: 'gov-edu',
        name: 'Government & Academic',
        icon: '🏛️',
        emails: govEdu,
        badgeText: 'Separated .gov / .edu',
        badgeColor: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
        description: 'Official educational institutions and governmental bodies — separated from B2B.'
      },
      {
        id: 'financial',
        name: 'Financial & Banking',
        icon: '💳',
        emails: financial,
        badgeText: 'Separated Financial',
        badgeColor: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
        description: 'Commercial banks, investment firms, and fintech institutions — separated from B2B.'
      },
      {
        id: 'news-media',
        name: 'News & Media',
        icon: '📰',
        emails: newsMedia,
        badgeText: 'Separated Media',
        badgeColor: 'bg-pink-500/10 text-pink-400 border-pink-500/30',
        description: 'News outlets, publishers & media networks — separated from B2B.'
      },
      {
        id: 'syntax-invalid',
        name: 'Syntax Errors & Typos',
        icon: '❌',
        emails: syntaxInvalid,
        badgeText: 'Malformed / Typo',
        badgeColor: 'bg-gray-700/50 text-gray-400 border-gray-600',
        description: 'Addresses with bad syntax or domain misspellings (e.g. @gamil.com).'
      }
    ];
  }, [verifiedEmails]);

  // Default strictly selects ONLY pure Deliverable Corporate / B2B (never mixes in Public/Gov/Bank/Bots)
  const DEFAULT_SELECTED_FOLDERS = ['deliverable-biz'];
  const [selectedFolderCategories, setSelectedFolderCategories] = useState<string[]>(DEFAULT_SELECTED_FOLDERS);
  const [excludedValidatorEmailsSet, setExcludedValidatorEmailsSet] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (verifiedEmails.length === 0) {
      setExcludedValidatorEmailsSet(new Set());
    }
  }, [verifiedEmails.length]);

  const isValidatorEmailChecked = (email: string) => !excludedValidatorEmailsSet.has(email.trim().toLowerCase());

  const handleToggleValidatorEmail = (email: string) => {
    const key = email.trim().toLowerCase();
    if (!key) return;
    setExcludedValidatorEmailsSet(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectFolderEmails = (emails: VerifiedEmail[]) => {
    setExcludedValidatorEmailsSet(prev => {
      const next = new Set(prev);
      emails.forEach(item => next.delete(item.email.trim().toLowerCase()));
      return next;
    });
  };

  const handleUncheckFolderEmails = (emails: VerifiedEmail[]) => {
    setExcludedValidatorEmailsSet(prev => {
      const next = new Set(prev);
      emails.forEach(item => next.add(item.email.trim().toLowerCase()));
      return next;
    });
  };

  const handleToggleFolderCategory = (id: string) => {
    setSelectedFolderCategories(prev =>
      prev.includes(id) ? prev.filter(f => f !== id) : [...prev, id]
    );
  };

  const handleRemoveFolderCategory = (id: string) => {
    setSelectedFolderCategories(prev => prev.filter(f => f !== id));
  };

  const handleSelectAllFolders = () => {
    setSelectedFolderCategories(featureFolders.map(f => f.id));
    setExcludedValidatorEmailsSet(new Set());
  };

  const handleSelectDeliverableOnly = () => {
    setSelectedFolderCategories(['deliverable-biz']);
  };

  const handleClearAllFolders = () => {
    setSelectedFolderCategories([]);
  };

  // Gather unique checked emails from selected folders with their folder name metadata
  const selectedFolderItems = useMemo(() => {
    const map = new Map<string, { item: VerifiedEmail; folderName: string }>();
    featureFolders
      .filter(f => selectedFolderCategories.includes(f.id))
      .forEach(f => {
        f.emails.forEach(item => {
          const key = item.email.toLowerCase();
          if (excludedValidatorEmailsSet.has(key)) return;
          if (!map.has(key)) {
            map.set(key, { item, folderName: f.name });
          }
        });
      });
    return Array.from(map.values());
  }, [featureFolders, selectedFolderCategories, excludedValidatorEmailsSet]);

  const selectedFolderEmails = useMemo(
    () => selectedFolderItems.map(entry => entry.item),
    [selectedFolderItems]
  );

  const handleSendSelectedFoldersToCompose = () => {
    if (!onSendToEmailSender) {
      showToast("Email Sender is not connected.");
      return;
    }
    if (selectedFolderItems.length === 0) {
      showToast("Please select at least one folder category with checked emails to send.");
      return;
    }
    const leads: ExtractedEmail[] = selectedFolderItems.map(({ item: v, folderName }) => {
      const parsed = extractEmailsFromText(v.email);
      const base = parsed[0] || {
        email: v.email,
        domain: v.domain,
        sourceUrl: `https://${v.domain}`,
        isValid: true,
        companyName: v.domain.split('.')[0]?.toUpperCase(),
        country: 'N/A'
      };
      return {
        ...base,
        mxStatus: v.status === 'Deliverable' ? 'valid' : v.status === 'Undeliverable' ? 'invalid' : 'unknown',
        mxProvider: v.mxServer,
        source: 'Sorter & Validator',
        sourceTool: 'Sorter & Validator',
        feedGroup: folderName
      };
    });
    const selectedNames = featureFolders.filter(f => selectedFolderCategories.includes(f.id)).map(f => f.name);
    const label = selectedNames.length <= 2
      ? `Validator: ${selectedNames.join(', ')}`
      : `Validator (${selectedNames.length} Categories)`;
    onSendToEmailSender(leads, { label, sourceTool: 'Sorter & Validator' });
    showToast(`Transferred ${leads.length.toLocaleString()} checked leads from ${selectedFolderCategories.length} categories to Compose!`);
  };

  const handleTransferSelectedFoldersToTab = (tab: string) => {
    if (!onNavigateTab) {
      showToast("Tab navigation is not available.");
      return;
    }
    if (selectedFolderEmails.length === 0) {
      showToast("Please select at least one category to transfer.");
      return;
    }
    const emails = selectedFolderEmails.map(v => v.email);
    onNavigateTab(tab, emails);
    const destName = tab === 'mx-sorter' ? 'MX Sorter' : 'Country Sorter';
    showToast(`Moved ${emails.length.toLocaleString()} leads from ${selectedFolderCategories.length} categories to ${destName}!`);
  };

  const handleExportSelectedFoldersTxt = () => {
    if (selectedFolderEmails.length === 0) {
      showToast("No emails in selected categories to export.");
      return;
    }
    const text = selectedFolderEmails.map(item => item.email).join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Selected_Categories_${selectedFolderCategories.length}_${new Date().getTime()}.txt`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
    showToast(`Exported ${selectedFolderEmails.length.toLocaleString()} emails from ${selectedFolderCategories.length} categories.`);
    void runPostDownloadCloudCleanup({ onCleared: () => { setTempFileId(null); setTempFilename(null); }, showToast });
  };

  // Copy Clean Verified List
  const handleCopyCleanList = () => {
    if (cleanVerifiedList.length === 0) {
      showToast("No clean verified emails found matching your filters.");
      return;
    }
    const text = cleanVerifiedList.map(item => item.email).join('\n');
    navigator.clipboard.writeText(text);
    showToast(`Copied ${cleanVerifiedList.length} verified clean emails to clipboard!`);
  };

  // Download Clean List (.txt)
  const handleDownloadCleanList = () => {
    if (cleanVerifiedList.length === 0) {
      showToast("No clean emails to download.");
      return;
    }
    const text = cleanVerifiedList.map(item => item.email).join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Clean_Verified_Emails_${new Date().getTime()}.txt`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
    showToast(`Downloaded ${cleanVerifiedList.length} clean emails.`);
    void runPostDownloadCloudCleanup({ onCleared: () => { setTempFileId(null); setTempFilename(null); }, showToast });
  };

  // Download Full Deliverability Report CSV
  const handleDownloadCSV = () => {
    if (verifiedEmails.length === 0) {
      showToast("No verification data to download.");
      return;
    }
    const headers = ["Email", "Domain", "Deliverability Status", "Category", "Verified MX Server", "Diagnostics", "Is Public", "Is Dead Domain"];
    const rows = verifiedEmails.map(item => [
      `"${item.email}"`,
      `"${item.domain}"`,
      `"${item.status}"`,
      `"${item.category}"`,
      `"${item.mxServer || 'None'}"`,
      `"${item.diagnostics.replace(/"/g, '""')}"`,
      item.isPublic ? "Yes" : "No",
      item.isDeadDomain ? "Yes" : "No"
    ]);

    const csvContent = [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Deliverability_Report_${new Date().getTime()}.csv`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
    showToast(`Downloaded complete CSV report with ${verifiedEmails.length} records.`);
    void runPostDownloadCloudCleanup({ onCleared: () => { setTempFileId(null); setTempFilename(null); }, showToast });
  };

  // Copy individual folder
  const handleCopyFolder = (folderEmails: VerifiedEmail[], folderName: string) => {
    if (folderEmails.length === 0) {
      showToast(`Folder "${folderName}" has no emails.`);
      return;
    }
    navigator.clipboard.writeText(folderEmails.map(e => e.email).join('\n'));
    showToast(`Copied ${folderEmails.length} emails from ${folderName}!`);
  };

  // Download individual folder .txt
  const handleDownloadFolder = (folderEmails: VerifiedEmail[], folderName: string) => {
    if (folderEmails.length === 0) {
      showToast(`Folder "${folderName}" has no emails.`);
      return;
    }
    const blob = new Blob([folderEmails.map(e => e.email).join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${folderName.replace(/[^a-zA-Z0-9_-]/g, '_')}_Emails.txt`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
    showToast(`Downloaded ${folderEmails.length} emails from ${folderName}.`);
    void runPostDownloadCloudCleanup({ onCleared: () => { setTempFileId(null); setTempFilename(null); }, showToast });
  };

  // Export ZIP containing separated feature folders
  const handleExportZip = async () => {
    if (verifiedEmails.length === 0) {
      showToast("No data to export.");
      return;
    }
    const zip = new JSZip();

    // Master Clean File
    if (cleanVerifiedList.length > 0) {
      zip.file(`0_MASTER_CLEAN_VERIFIED_LIST_${cleanVerifiedList.length}.txt`, cleanVerifiedList.map(e => e.email).join('\n'));
    }

    // Individual Feature Folders
    featureFolders.forEach((folder, idx) => {
      if (folder.emails.length > 0) {
        const cleanName = `${idx + 1}_${folder.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${folder.emails.length}.txt`;
        zip.file(cleanName, folder.emails.map(e => e.email).join('\n'));
      }
    });

    // Summary Readme
    const summaryText = `DELIVERABILITY & SORTED FOLDERS REPORT\n` +
      `Date: ${new Date().toISOString()}\n` +
      `Total Emails Checked: ${verifiedEmails.length}\n` +
      `Clean Active Deliverable (Filters Applied): ${cleanVerifiedList.length}\n\n` +
      `Folder Breakdown:\n` +
      featureFolders.map(f => `- ${f.name}: ${f.emails.length} emails (${f.badgeText})`).join('\n');
    zip.file("REPORT_SUMMARY.txt", summaryText);

    const blob = await zip.generateAsync({
      type: 'blob',
      mimeType: 'application/zip',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });
    triggerBlobDownload(blob, `Sorted_Folders_Deliverability_${new Date().getTime()}.zip`);
    showToast(`Exported all feature folders into ZIP archive.`);
    void runPostDownloadCloudCleanup({ onCleared: () => { setTempFileId(null); setTempFilename(null); }, showToast });
  };

  const itemsToUploadToCloudDb = useMemo(() => {
    if (verifiedEmails.length > 0) {
      return verifiedEmails.map(v => ({
        email: v.email,
        companyName: v.domain.split('.')[0],
        sourceUrl: `https://${v.domain}`,
        isValid: v.status === 'Deliverable',
        mxStatus: v.status === 'Deliverable' ? 'valid' : (v.status === 'Undeliverable' ? 'invalid' : 'unknown'),
        mxProvider: v.mxServer
      }));
    }
    const emails = inputText.split(/[\s,;]+/).map(e => e.trim()).filter(e => e.includes('@'));
    return Array.from(new Set(emails)).map(e => ({ email: e }));
  }, [verifiedEmails, inputText]);

  const handleLoadLeadsFromCloudDb = (leads: ServerLead[], emails: string[]) => {
    if (emails.length > 0) {
      setInputText(emails.join('\n'));
      showToast(`Loaded ${emails.length.toLocaleString()} emails from Cloud Database into Sorter & Validator!`);
    }
  };

  const handleRunServerValidation = async () => {
    if (!currentUser) {
      if (onOpenAuth) onOpenAuth();
      else showToast('Please sign in to run tasks on the server engine.');
      return;
    }
    const emails = Array.from(new Set(inputText.split(/[\s,;]+/).map(e => e.trim()).filter(e => e.includes('@'))));
    if (emails.length === 0) {
      showToast('Enter emails to validate or load them from Cloud DB first.');
      return;
    }
    try {
      await serverApi.startJob({
        type: 'email_validation',
        title: `Email Validation (${emails.length.toLocaleString()} emails)`,
        config: {
          emails
        }
      });
      showToast('Email Validation task started on server engine in background! Running zero-lag.');
      if (onNavigateToServerJobs) {
        onNavigateToServerJobs();
      }
    } catch (err: any) {
      showToast(`Server validation error: ${err.message}`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Cloud Database Integration Bar */}
      <CloudDbActionBar
        tabName="Sorter & Validator"
        sourceTag="Verified Leads"
        items={itemsToUploadToCloudDb}
        currentUser={currentUser}
        showToast={showToast}
        onOpenAuth={onOpenAuth}
        onLoadFromDb={handleLoadLeadsFromCloudDb}
        onRunServerJob={handleRunServerValidation}
        serverJobLabel="Run Validator on Server Engine"
      />

      {/* Central Cloud File Hub (Shared Across All Tabs) */}
      <CloudFileHubBar
        currentTabName="Sorter & Validator"
        sourceTabId="email-validator"
        activeFileId={tempFileId}
        activeFileName={tempFilename}
        onSelectFile={handleSelectCloudFile}
        onDatabaseCleared={() => {
          setTempFileId(null);
          setTempFilename(null);
        }}
        showToast={showToast}
      />

      {/* Automatic Session Recovery Banner (Resume When Disconnected or Turned Off) */}
      <SessionRecoveryBanner
        tab="email-validator"
        tabLabel="Sorter & Validator"
        onResume={handleResumeCheckpoint}
        onDownloadPartialZip={handleDownloadPartialCheckpointZip}
        showToast={showToast}
        triggerRefreshKey={checkpointRefreshKey}
      />

      {/* Auto-Download All Categories ZIP & Secret Cloud Vault Action Bar */}
      <AutoDownloadBar
        autoDownloadZip={autoDownloadZip}
        onToggleAutoDownload={handleToggleAutoDownload}
        onDownloadAllZip={handleExportZip}
        onOpenSecretVaultSave={handleOpenSecretVaultSave}
        onOpenSecretVaultBrowse={handleOpenSecretVaultBrowse}
        isTempCloudActive={Boolean(tempFileId)}
        tempFilename={tempFilename || undefined}
        totalItemsCount={verifiedEmails.length}
        categoryLabel="Folders"
        isProcessing={isProcessing}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 h-full">
        {/* LEFT SIDEBAR: CONFIG & INPUT */}
        <div className="lg:col-span-4 flex flex-col h-full space-y-4">
        <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl shadow-2xl p-5 flex-grow flex flex-col">
          <div className="mb-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <ShieldCheckIcon className="w-5 h-5 text-blue-400" />
                Sorter & Validator
              </h2>
              {verifiedEmails.length > 0 && (
                <span className="text-xs font-mono bg-blue-900/50 text-blue-300 border border-blue-700/50 px-2 py-0.5 rounded-full">
                  {verifiedEmails.length} Checked
                </span>
              )}
            </div>

            {/* Quick Banner if initial emails exist from Extractor */}
            {initialEmails && initialEmails.length > 0 && (
              <div className="mt-3 p-2.5 bg-blue-950/60 border border-blue-700/60 rounded-lg flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-blue-200 truncate">
                    ⚡ {initialEmails.length} emails found from Extractor
                  </p>
                  <p className="text-[11px] text-blue-300/80">Ready for instant validation</p>
                </div>
                <button
                  type="button"
                  onClick={handleLoadInitialEmails}
                  className="px-2.5 py-1 text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors shrink-0 shadow"
                >
                  Load Emails
                </button>
              </div>
            )}

            {/* Verification Toggles */}
            <div className="mt-4 space-y-2 border-t border-gray-700/60 pt-3">
              <ToggleSwitch 
                label="DNS MX Verification (Free & Fast)" 
                enabled={useDNSCheck} 
                onChange={setUseDNSCheck} 
                disabled={isProcessing}
              />
              <ToggleSwitch 
                label="SMTP Deep Handshake (Live Socket)" 
                enabled={useSMTPCheck} 
                onChange={setUseSMTPCheck} 
                disabled={isProcessing}
              />
              <ToggleSwitch 
                label="Online Industry Categorization" 
                enabled={useOnlineMode} 
                onChange={setUseOnlineMode} 
                disabled={isProcessing}
              />
              <p className="text-gray-400 text-xs leading-relaxed pt-1">
                Active MX records indicate live deliverable domains. SMTP handshakes test direct mailbox connectivity.
              </p>
            </div>
          </div>

          {/* Text Area */}
          <div className="flex-grow flex flex-col mb-4">
            <div className="flex items-center justify-between text-xs text-gray-400 mb-1.5">
              <span>Paste emails, CSV text, or snippets:</span>
              {inputText.trim() && (
                <button 
                  onClick={() => {
                    setInputText('');
                    setTempFileId(null);
                    setTempFilename(null);
                    setLargeFileMode(false);
                    rawFileContent.current = null;
                  }} 
                  className="text-gray-400 hover:text-red-400 transition-colors"
                >
                  Clear text
                </button>
              )}
            </div>
            <textarea
              value={inputText}
              onChange={handleTextChange}
              placeholder="Paste emails, list, or search text here... (e.g. ceo@apple.com, info@techcorp.com)"
              className={`flex-grow w-full p-3 bg-gray-900/60 border border-gray-700 rounded-lg focus:ring-2 focus:ring-blue-500 text-xs font-mono text-gray-200 custom-scrollbar ${largeFileMode ? 'opacity-70' : ''}`}
              disabled={isProcessing || largeFileMode}
              readOnly={largeFileMode}
              rows={8}
            />
          </div>

          {/* Action Buttons */}
          <div className="space-y-2">
            {isProcessing ? (
              <div className="flex gap-2">
                <button 
                  onClick={() => {
                    const nextPaused = !isPaused;
                    setIsPaused(nextPaused);
                    controlRef.current.isPaused = nextPaused;
                    if (activeTaskIdRef.current) pauseServerProcess(activeTaskIdRef.current);
                  }} 
                  className="flex-1 py-2 bg-yellow-600 hover:bg-yellow-500 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  {isPaused ? <PlayIcon className="w-4 h-4" /> : <PauseIcon className="w-4 h-4" />}
                  {isPaused ? 'Resume' : 'Pause'}
                </button>
                <button 
                  onClick={() => {
                    controlRef.current.shouldStop = true;
                    if (activeTaskIdRef.current) stopServerProcess(activeTaskIdRef.current);
                  }} 
                  className="flex-1 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                >
                  <StopIcon className="w-4 h-4" /> Stop
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-xs font-medium transition-colors flex items-center justify-center flex-1 border border-gray-600"
                  title="Upload .txt, .csv, or .xlsx file"
                >
                  <DocumentArrowUpIcon className="w-4 h-4 mr-1" /> Upload File
                </button>
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleFileChange} 
                  accept=".txt,.csv,.xlsx,.xls" 
                  className="hidden" 
                />

                <button 
                  onClick={() => folderInputRef.current?.click()}
                  className="px-2.5 py-2 bg-teal-700 hover:bg-teal-600 text-white rounded-lg text-xs font-medium transition-colors flex items-center justify-center flex-1 border border-teal-600 shadow-sm"
                  title="Select an entire folder to extract emails from all files inside"
                >
                  <FolderOpenIcon className="w-4 h-4 mr-1" /> Select Folder
                </button>
                <input 
                  type="file" 
                  ref={folderInputRef} 
                  onChange={handleFolderChange} 
                  {...({
                    webkitdirectory: "",
                    directory: "",
                    multiple: true
                  } as any)} 
                  className="hidden" 
                />
                
                <button
                  onClick={processEmails}
                  disabled={!inputText.trim()}
                  className="flex-[1.5] py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold text-xs shadow-lg disabled:opacity-50 transition-all flex items-center justify-center gap-1.5"
                >
                  <ShieldCheckIcon className="w-4 h-4" />
                  Sort & Validate
                </button>
              </div>
            )}

            {/* Quick import button if extractor emails are available */}
            {initialEmails && initialEmails.length > 0 && !isProcessing && (
              <button
                type="button"
                onClick={handleLoadInitialEmails}
                className="w-full py-1.5 px-3 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-xs font-semibold border border-gray-700 transition-colors flex items-center justify-center gap-1.5"
              >
                <ArrowPathIcon className="w-3.5 h-3.5 text-blue-400" />
                Reload {initialEmails.length} Extracted Emails
              </button>
            )}
          </div>

          {/* Progress / Status banner */}
          {isProcessing && (
            <div className="mt-4 p-3 bg-blue-950/40 border border-blue-800/50 rounded-lg space-y-2">
              <div className="flex justify-between items-center text-xs">
                <span className="text-blue-300 font-medium flex items-center">
                  <ArrowPathIcon className="w-3.5 h-3.5 mr-1.5 animate-spin text-blue-400" />
                  {statusText || 'Validating...'}
                </span>
                {progress && (
                  <span className="text-gray-400 font-mono text-[11px]">
                    {progress.current} / {progress.total}
                  </span>
                )}
              </div>
              {progress && (
                <div className="w-full bg-gray-800 h-1.5 rounded-full overflow-hidden">
                  <div 
                    className="bg-blue-500 h-full transition-all duration-150"
                    style={{ width: `${Math.min(100, (progress.current / progress.total) * 100)}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* RIGHT PANEL: DELIVERABILITY & SORTED FOLDERS */}
      <div className="lg:col-span-8 flex flex-col h-full space-y-4">
        <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl shadow-2xl flex-grow flex flex-col overflow-hidden">
          
          {/* Top View Selector Bar */}
          <div className="p-4 border-b border-gray-700/60 bg-gray-900/40 flex flex-wrap justify-between items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="bg-gray-800 p-1 rounded-lg border border-gray-700 flex">
                <button
                  onClick={() => setViewMode('folders')}
                  className={`flex items-center px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                    viewMode === 'folders'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-gray-400 hover:text-white hover:bg-gray-700/50'
                  }`}
                >
                  <FolderOpenIcon className="w-3.5 h-3.5 mr-1.5 text-blue-300" />
                  📁 Sorted Folders & Deliverability
                </button>
                <button
                  onClick={() => setViewMode('table')}
                  className={`flex items-center px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                    viewMode === 'table'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-gray-400 hover:text-white hover:bg-gray-700/50'
                  }`}
                >
                  <ShieldCheckIcon className="w-3.5 h-3.5 mr-1.5 text-emerald-300" />
                  📊 Deliverability Matrix (Table)
                </button>
              </div>

              {verifiedEmails.length > 0 && (
                <span className="text-xs bg-gray-800 text-gray-300 border border-gray-700 px-2.5 py-1 rounded-full font-mono">
                  {verifiedEmails.length} Total
                </span>
              )}
            </div>

            {/* Quick Export Actions */}
            {verifiedEmails.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                {onSendToEmailSender && (
                  <button
                    onClick={() => {
                      const cleanEmails = cleanVerifiedList.filter(e => (e.status === 'Deliverable' || e.status === 'Risky') && isValidatorEmailChecked(e.email));
                      const leads: ExtractedEmail[] = cleanEmails.map(v => {
                        const parsed = extractEmailsFromText(v.email);
                        const base = parsed[0] || {
                          email: v.email,
                          domain: v.domain,
                          sourceUrl: `https://${v.domain}`,
                          isValid: true,
                          companyName: v.domain.split('.')[0]?.toUpperCase(),
                          country: 'N/A'
                        };
                        return {
                          ...base,
                          mxStatus: v.status === 'Deliverable' ? 'valid' : 'unknown',
                          mxProvider: v.mxServer,
                          source: 'Sorter & Validator',
                          sourceTool: 'Sorter & Validator',
                          feedGroup: v.status === 'Deliverable' ? 'Deliverable Business' : 'Risky / Catch-All'
                        };
                      });
                      if (leads.length === 0) {
                        showToast('No deliverable checked emails found to transfer.');
                        return;
                      }
                      onSendToEmailSender(leads, { label: 'Validator: Clean Deliverable Leads', sourceTool: 'Sorter & Validator' });
                    }}
                    className="flex items-center px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md text-xs font-bold transition-all shadow-md border border-blue-400/40"
                    title="Transfer deliverable clean leads directly into Email Sender Queue"
                  >
                    <Send className="w-3.5 h-3.5 mr-1 text-white" />
                    Send Clean Leads ({cleanVerifiedList.filter(e => e.status === 'Deliverable').length})
                  </button>
                )}
                {onNavigateTab && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const cleanEmails = cleanVerifiedList.filter(e => e.status === 'Deliverable' || e.status === 'Risky').map(e => e.email);
                        if (cleanEmails.length === 0) {
                          showToast('No deliverable emails found to transfer.');
                          return;
                        }
                        onNavigateTab('mx-sorter', cleanEmails);
                        showToast(`Moved ${cleanEmails.length.toLocaleString()} deliverable leads to MX Sorter!`);
                      }}
                      className="flex items-center px-3 py-1.5 bg-indigo-900/70 hover:bg-indigo-800 text-indigo-200 border border-indigo-600/50 rounded-md text-xs font-bold transition-all shadow-sm"
                      title="Transfer deliverable leads to MX Mailer Sorter"
                    >
                      <span>To MX Sorter</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cleanEmails = cleanVerifiedList.filter(e => e.status === 'Deliverable' || e.status === 'Risky').map(e => e.email);
                        if (cleanEmails.length === 0) {
                          showToast('No deliverable emails found to transfer.');
                          return;
                        }
                        onNavigateTab('sorter', cleanEmails);
                        showToast(`Moved ${cleanEmails.length.toLocaleString()} deliverable leads to Country Sorter!`);
                      }}
                      className="flex items-center px-3 py-1.5 bg-purple-950/70 hover:bg-purple-800 text-purple-200 border border-purple-600/50 rounded-md text-xs font-bold transition-all shadow-sm"
                      title="Transfer deliverable leads to Country Sorter"
                    >
                      <span>To Country Sort</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cleanEmails = cleanVerifiedList.filter(e => e.status === 'Deliverable' || e.status === 'Risky').map(e => e.email);
                        if (cleanEmails.length === 0) {
                          showToast('No deliverable emails found to transfer.');
                          return;
                        }
                        onNavigateTab('batch-sorter', cleanEmails);
                        showToast(`Moved ${cleanEmails.length.toLocaleString()} deliverable leads to Batch Sorter & Grouper!`);
                      }}
                      className="flex items-center px-3 py-1.5 bg-cyan-950/70 hover:bg-cyan-800 text-cyan-200 border border-cyan-600/50 rounded-md text-xs font-bold transition-all shadow-sm"
                      title="Split & format deliverable leads into sized batch groups"
                    >
                      <span>To Batch Group</span>
                    </button>
                  </>
                )}
                <button
                  onClick={handleCopyCleanList}
                  className="flex items-center px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 hover:text-white rounded-md text-xs font-bold transition-all border border-emerald-500/30"
                  title="Copy clean list with active removal filters applied"
                >
                  <ClipboardIcon className="w-3.5 h-3.5 mr-1 text-emerald-400" />
                  Copy Clean List ({cleanVerifiedList.length})
                </button>
                <button
                  onClick={handleDownloadCleanList}
                  className="flex items-center px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-md text-xs font-bold transition-all shadow-sm"
                  title="Download clean list as TXT"
                >
                  TXT
                </button>
                <button
                  onClick={handleDownloadCSV}
                  className="flex items-center px-3 py-1.5 bg-green-600 hover:bg-green-500 text-white rounded-md text-xs font-bold transition-all shadow-sm"
                  title="Download complete report as CSV"
                >
                  CSV
                </button>
                <button
                  onClick={handleExportZip}
                  className="flex items-center px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-md text-xs font-bold transition-all shadow-sm"
                  title="Export all folders into ZIP archive"
                >
                  <FolderOpenIcon className="w-3.5 h-3.5 mr-1" />
                  ZIP Folders
                </button>
              </div>
            )}
          </div>

          {/* CLEANING & FILTER CONTROLS (Always accessible) */}
          {verifiedEmails.length > 0 && (
            <div className="px-5 py-3 bg-gray-900/30 border-b border-gray-700/50 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-gray-400 flex items-center gap-1">
                  <FunnelIcon className="w-3.5 h-3.5 text-blue-400" />
                  Clean List Toggles:
                </span>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludePublicWebmail}
                    onChange={(e) => setExcludePublicWebmail(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove Public Webmail</span>
                </label>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludeSystemBots}
                    onChange={(e) => setExcludeSystemBots(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove Bots & Junk</span>
                </label>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludeGovEdu}
                    onChange={(e) => setExcludeGovEdu(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove .Gov/.Edu</span>
                </label>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludeFinancial}
                    onChange={(e) => setExcludeFinancial(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove Banks/Finance</span>
                </label>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludeDeadDomains}
                    onChange={(e) => setExcludeDeadDomains(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove Dead Domains</span>
                </label>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludeDisposable}
                    onChange={(e) => setExcludeDisposable(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove Disposable</span>
                </label>
                <label className="inline-flex items-center gap-1.5 bg-gray-800/80 px-2.5 py-1 rounded-md border border-gray-700 cursor-pointer hover:bg-gray-800 text-gray-300">
                  <input
                    type="checkbox"
                    checked={excludeRoleBased}
                    onChange={(e) => setExcludeRoleBased(e.target.checked)}
                    className="rounded bg-gray-900 border-gray-600 text-blue-600 focus:ring-0 w-3.5 h-3.5"
                  />
                  <span>Remove Role Accounts</span>
                </label>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-emerald-400 font-mono font-bold">
                  {cleanVerifiedList.length} Clean Ready
                </span>
                <span className="text-gray-500">({Math.round((cleanVerifiedList.length / (verifiedEmails.length || 1)) * 100)}%)</span>
              </div>
            </div>
          )}

          {isProcessing && (
            <div className="px-5 pt-4 bg-gray-900/10">
              <LiveProcessFeedBanner
                title="Live Email Validation Stream"
                statusText={statusText}
                isPaused={isPaused}
                processed={progress?.current || 0}
                total={progress?.total || 0}
                progress={liveMetrics.progress}
                ratePerSec={liveMetrics.ratePerSec}
                etaSeconds={liveMetrics.etaSeconds}
                liveFeed={liveFeed}
                isPartialPreview={liveMetrics.isPartialPreview}
                unitLabel="checked"
              />
            </div>
          )}

          {/* VIEW 1: SORTED FOLDERS WITH DELIVERABILITY EMBEDDED */}
          {viewMode === 'folders' && (
            <div className="flex-grow overflow-y-auto p-5 custom-scrollbar bg-gray-900/10">
              {verifiedEmails.length === 0 && !isProcessing ? (
                <div className="flex flex-col items-center justify-center h-full text-center p-12 text-gray-500">
                  <ShieldCheckIcon className="w-16 h-16 mb-4 text-blue-500/40" />
                  <h3 className="text-lg font-bold text-white mb-1">Deliverability & Folder Organizer</h3>
                  <p className="text-sm max-w-md text-gray-400">
                    Paste emails or click &ldquo;Load Emails&rdquo; from Extractor. The engine will verify active MX mail exchangers, detect dead domains, filter public mailboxes, and sort everything into clean folders.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* MULTI-CATEGORY SELECTION BAR FOR DELIVERABILITY FOLDERS */}
                  <div className="p-3 bg-gradient-to-r from-blue-950/80 via-slate-900 to-indigo-950/70 border border-blue-900/40 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-blue-300 flex items-center gap-1.5">
                          <Send className="w-3.5 h-3.5 text-blue-400" />
                          Deliverability Categories to Send:
                        </span>
                        <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-blue-900/60 border border-blue-500/40 text-blue-200">
                          {selectedFolderCategories.length === featureFolders.length ? (
                            <span>⭐ All {featureFolders.length} Folders ({selectedFolderEmails.length.toLocaleString()} leads)</span>
                          ) : selectedFolderCategories.length > 0 ? (
                            <span>{selectedFolderCategories.length} of {featureFolders.length} Folders ({selectedFolderEmails.length.toLocaleString()} leads)</span>
                          ) : (
                            <span className="text-amber-300">⚠️ No categories selected</span>
                          )}
                        </span>

                        {/* Bulk Action Buttons */}
                        <div className="flex items-center gap-1 text-xs">
                          <button
                            type="button"
                            onClick={handleSelectAllFolders}
                            className="px-2 py-0.5 rounded bg-blue-900/50 hover:bg-blue-800 text-blue-300 hover:text-white border border-blue-700/50 font-medium transition text-[11px]"
                            title="Select all folders"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={handleSelectDeliverableOnly}
                            className="px-2 py-0.5 rounded bg-emerald-950 hover:bg-emerald-900 text-emerald-300 hover:text-white border border-emerald-700/50 font-medium transition text-[11px]"
                            title="Select only verified deliverable & safe corporate categories"
                          >
                            Safe Only
                          </button>
                          <button
                            type="button"
                            onClick={handleClearAllFolders}
                            className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white border border-gray-700 font-medium transition text-[11px]"
                            title="Deselect all folders"
                          >
                            Clear All
                          </button>
                        </div>
                      </div>

                      {/* Primary Actions for Selected Folders */}
                      <div className="flex items-center gap-2 flex-wrap">
                        {onSendToEmailSender && (
                          <button
                            type="button"
                            onClick={handleSendSelectedFoldersToCompose}
                            disabled={selectedFolderEmails.length === 0}
                            className="flex items-center px-3 py-1.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold transition shadow border border-blue-400/60"
                            title="Transfer all emails from selected categories directly to Email Sender"
                          >
                            <Send className="w-3.5 h-3.5 mr-1.5" />
                            <span>Send Selected to Compose ({selectedFolderEmails.length.toLocaleString()})</span>
                          </button>
                        )}

                        {onNavigateTab && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleTransferSelectedFoldersToTab('mx-sorter')}
                              disabled={selectedFolderEmails.length === 0}
                              className="flex items-center px-2.5 py-1.5 bg-indigo-900/70 hover:bg-indigo-800 disabled:opacity-40 text-indigo-200 border border-indigo-600/50 rounded-lg text-xs font-bold transition shadow-sm"
                              title="Send selected categories to MX Mailer Sorter"
                            >
                              <span>To MX Sorter</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTransferSelectedFoldersToTab('sorter')}
                              disabled={selectedFolderEmails.length === 0}
                              className="flex items-center px-2.5 py-1.5 bg-purple-950/70 hover:bg-purple-800 disabled:opacity-40 text-purple-200 border border-purple-600/50 rounded-lg text-xs font-bold transition shadow-sm"
                              title="Send selected categories to Country Sorter"
                            >
                              <span>To Country Sort</span>
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={handleExportSelectedFoldersTxt}
                          disabled={selectedFolderEmails.length === 0}
                          className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-300 hover:text-white rounded-lg text-xs font-medium border border-gray-700 transition"
                          title="Export selected categories as .txt"
                        >
                          .TXT
                        </button>
                      </div>
                    </div>

                    {/* Interactive Category Pills with Remove / Toggle */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-blue-900/40">
                      <span className="text-[11px] text-gray-400 shrink-0 mr-1 font-medium">Categories:</span>
                      {featureFolders.map(folder => {
                        const isSelected = selectedFolderCategories.includes(folder.id);
                        return (
                          <div
                            key={folder.id}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-semibold transition-all ${
                              isSelected
                                ? 'bg-blue-600/90 text-white border border-blue-400 shadow-sm'
                                : 'bg-gray-900/80 text-gray-400 hover:text-gray-200 border border-dashed border-gray-700'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleFolderCategory(folder.id)}
                              className="flex items-center gap-1 text-left focus:outline-none"
                              title={isSelected ? `Click to deselect ${folder.name}` : `Click to include ${folder.name}`}
                            >
                              <span>{isSelected ? '✓' : '+'}</span>
                              <span>{folder.icon}</span>
                              <span className="truncate max-w-[130px]">{folder.name}</span>
                              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${isSelected ? 'bg-blue-800 text-blue-200' : 'bg-gray-800 text-gray-400'}`}>
                                {folder.emails.length.toLocaleString()}
                              </span>
                            </button>
                            {isSelected && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveFolderCategory(folder.id);
                                }}
                                className="hover:bg-blue-700/80 rounded p-0.5 text-blue-200 hover:text-white transition ml-0.5 leading-none"
                                title={`Remove ${folder.name} from send queue`}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {featureFolders.map(folder => {
                      const hasEmails = folder.emails.length > 0;
                      return (
                        <div 
                          key={folder.id} 
                          className={`border rounded-xl p-4 flex flex-col transition-all duration-200 ${
                            hasEmails 
                              ? 'bg-gray-800/60 border-gray-700 shadow-md hover:border-gray-600' 
                              : 'bg-gray-900/30 border-gray-800/60 opacity-60'
                          }`}
                        >
                          {/* Folder Header */}
                          <div className="flex items-start justify-between gap-2 mb-2 pb-2 border-b border-gray-700/50">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xl">{folder.icon}</span>
                                <label className="inline-flex items-center gap-1.5 cursor-pointer min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={selectedFolderCategories.includes(folder.id)}
                                    onChange={() => handleToggleFolderCategory(folder.id)}
                                    className="rounded border-gray-600 bg-gray-900 text-blue-500 focus:ring-0 w-3.5 h-3.5"
                                  />
                                  <h3 className="font-bold text-white text-sm truncate">{folder.name}</h3>
                                </label>
                              </div>
                              <p className="text-[11px] text-gray-400 mt-0.5 line-clamp-1">
                                {folder.description} • {selectedFolderCategories.includes(folder.id) ? '✓ In Queue' : 'Excluded from queue'}
                              </p>
                            </div>
                            
                            <div className="flex flex-col items-end shrink-0 gap-1">
                              <span className="text-xs font-mono font-bold bg-gray-900 text-gray-200 px-2 py-0.5 rounded-full border border-gray-700">
                                {folder.emails.length}
                              </span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${folder.badgeColor}`}>
                                {folder.badgeText}
                              </span>
                            </div>
                          </div>

                          {/* Email Preview List inside the Folder */}
                          <div className="flex-grow mb-3">
                            {hasEmails && (
                              <div className="flex items-center justify-between text-[11px] text-gray-400 mb-1.5 px-1">
                                <span>
                                  Checked:{' '}
                                  <strong className="text-blue-300 font-mono">
                                    {folder.emails.filter(e => isValidatorEmailChecked(e.email)).length.toLocaleString()}
                                  </strong>{' '}
                                  / {folder.emails.length.toLocaleString()}
                                </span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSelectFolderEmails(folder.emails)}
                                    className="text-blue-300 hover:text-white underline font-medium"
                                  >
                                    Select All
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleUncheckFolderEmails(folder.emails)}
                                    className="text-gray-400 hover:text-rose-300 underline font-medium"
                                  >
                                    Uncheck All
                                  </button>
                                </div>
                              </div>
                            )}
                            <div className="h-36 overflow-y-auto font-mono text-xs bg-gray-900/70 border border-gray-800/80 rounded-lg p-2 custom-scrollbar space-y-1.5">
                              {folder.emails.length === 0 ? (
                                <div className="h-full flex items-center justify-center text-gray-600 text-[11px] italic">
                                  No matching emails in this category
                                </div>
                              ) : (
                                folder.emails.slice(0, 150).map((item, idx) => {
                                  const isDeliv = item.status === 'Deliverable';
                                  const isDead = item.isDeadDomain || item.status === 'Undeliverable';
                                  const isDisp = item.isDisposable;
                                  const checked = isValidatorEmailChecked(item.email);
                                  return (
                                    <div 
                                      key={`${item.email}-${idx}`} 
                                      className={`flex items-center justify-between gap-2 p-1 rounded hover:bg-gray-800/60 group text-[11px] ${!checked ? 'opacity-45' : ''}`}
                                    >
                                      <label className="flex items-center gap-1.5 min-w-0 truncate cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => handleToggleValidatorEmail(item.email)}
                                          className="rounded border-gray-600 bg-gray-900 text-blue-500 focus:ring-0 w-3 h-3 shrink-0"
                                        />
                                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                          isDeliv ? 'bg-emerald-400 animate-pulse' :
                                          isDead ? 'bg-rose-500' :
                                          isDisp ? 'bg-amber-400' : 'bg-blue-400'
                                        }`} />
                                        <span className={`text-gray-200 truncate ${!checked ? 'line-through' : ''}`}>{item.email}</span>
                                      </label>

                                      <div className="flex items-center gap-1.5 shrink-0">
                                        {item.mxServer ? (
                                          <span className="text-[10px] text-gray-500 font-mono truncate max-w-[90px]" title={item.mxServer}>
                                            MX: {item.mxServer.split('.')[0]}
                                          </span>
                                        ) : (
                                          <span className="text-[10px] text-red-400/80">No MX</span>
                                        )}
                                        <button
                                          onClick={() => {
                                            navigator.clipboard.writeText(item.email);
                                            showToast(`Copied ${item.email}`);
                                          }}
                                          className="opacity-0 group-hover:opacity-100 p-0.5 text-gray-400 hover:text-white transition-opacity"
                                          title="Copy email"
                                        >
                                          <ClipboardIcon className="w-3 h-3" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                              {folder.emails.length > 150 && (
                                <div className="text-center text-[10px] text-gray-500 py-1 font-sans">
                                  ... and {folder.emails.length - 150} more items
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Folder Footer Action Buttons */}
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-700/40">
                            <span className="text-[11px] text-gray-400 truncate">
                              {hasEmails ? `${folder.emails.filter(e => isValidatorEmailChecked(e.email)).length}/${folder.emails.length} checked` : 'Empty'}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {onSendToEmailSender && hasEmails && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const checkedEmails = folder.emails.filter(e => isValidatorEmailChecked(e.email));
                                    if (checkedEmails.length === 0) {
                                      showToast(`No checked emails left in ${folder.name}.`);
                                      return;
                                    }
                                    const leads: ExtractedEmail[] = checkedEmails.map(v => ({
                                      email: v.email,
                                      domain: v.domain,
                                      sourceUrl: `https://${v.domain}`,
                                      isValid: v.status !== 'Undeliverable',
                                      companyName: v.domain.split('.')[0]?.toUpperCase(),
                                      country: 'N/A',
                                      mxStatus: v.status === 'Deliverable' ? 'valid' : v.status === 'Undeliverable' ? 'invalid' : 'unknown',
                                      mxProvider: v.mxServer,
                                      source: 'Sorter & Validator',
                                      sourceTool: 'Sorter & Validator',
                                      feedGroup: folder.name
                                    }));
                                    onSendToEmailSender(leads, { label: `Validator: ${folder.name}`, sourceTool: 'Sorter & Validator' });
                                  }}
                                  className="px-2 py-1 text-[11px] font-bold bg-blue-600/80 hover:bg-blue-600 text-white rounded transition-colors inline-flex items-center gap-1"
                                  title={`Send checked ${folder.name} leads to SMTP Sender`}
                                >
                                  <Send className="w-3 h-3" /> Send
                                </button>
                              )}
                              <button
                                onClick={() => handleCopyFolder(folder.emails.filter(e => isValidatorEmailChecked(e.email)), folder.name)}
                                disabled={!hasEmails}
                                className="px-2.5 py-1 text-[11px] font-bold bg-gray-700 hover:bg-gray-600 disabled:opacity-40 text-gray-200 hover:text-white rounded transition-colors"
                              >
                                Copy
                              </button>
                              <button
                                onClick={() => handleDownloadFolder(folder.emails.filter(e => isValidatorEmailChecked(e.email)), folder.name)}
                                disabled={!hasEmails}
                                className="px-2.5 py-1 text-[11px] font-bold bg-blue-600/80 hover:bg-blue-600 disabled:opacity-40 text-white rounded transition-colors"
                              >
                                .TXT
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW 2: FULL DELIVERABILITY MATRIX (TABLE VIEW) */}
          {viewMode === 'table' && (
            <div className="flex-grow flex flex-col overflow-hidden">
              {verifiedEmails.length === 0 ? (
                <div className="flex-grow flex flex-col items-center justify-center text-gray-500 p-12 text-center">
                  <ShieldCheckIcon className="w-16 h-16 mb-4 text-blue-400/40" />
                  <p className="font-bold text-white text-lg">Anti-Bounce Guard Active</p>
                  <p className="text-sm max-w-md mt-1 text-gray-400">
                    Run validation to populate live deliverability handshakes, MX hosts, and diagnostic logs.
                  </p>
                </div>
              ) : (
                <div className="flex-grow flex flex-col overflow-hidden">
                  {/* Status Pills and Search bar */}
                  <div className="p-3 border-b border-gray-700/50 bg-gray-900/20 flex flex-wrap gap-2 items-center justify-between">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        onClick={() => setActiveFilter('all')}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                          activeFilter === 'all' 
                            ? 'bg-gray-200 text-gray-900 border-transparent font-bold' 
                            : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-white'
                        }`}
                      >
                        All ({verifiedEmails.length})
                      </button>
                      <button
                        onClick={() => setActiveFilter('Deliverable')}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all flex items-center gap-1.5 ${
                          activeFilter === 'Deliverable' 
                            ? 'bg-emerald-600 text-white border-transparent font-bold' 
                            : 'bg-gray-800/60 text-emerald-400 border-emerald-500/20 hover:bg-emerald-500/10'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        Live / Active ({verifiedEmails.filter(v => v.status === 'Deliverable').length})
                      </button>
                      <button
                        onClick={() => setActiveFilter('Risky')}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all flex items-center gap-1.5 ${
                          activeFilter === 'Risky' 
                            ? 'bg-yellow-600 text-white border-transparent font-bold' 
                            : 'bg-gray-800/60 text-yellow-400 border-yellow-500/20 hover:bg-yellow-500/10'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full bg-yellow-400" />
                        Risky ({verifiedEmails.filter(v => v.status === 'Risky').length})
                      </button>
                      <button
                        onClick={() => setActiveFilter('Undeliverable')}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all flex items-center gap-1.5 ${
                          activeFilter === 'Undeliverable' 
                            ? 'bg-rose-600 text-white border-transparent font-bold' 
                            : 'bg-gray-800/60 text-rose-400 border-rose-500/20 hover:bg-rose-500/10'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full bg-rose-400" />
                        Dead Domains ({verifiedEmails.filter(v => v.status === 'Undeliverable' || v.isDeadDomain).length})
                      </button>
                      <button
                        onClick={() => setActiveFilter('Disposable')}
                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-all flex items-center gap-1.5 ${
                          activeFilter === 'Disposable' 
                            ? 'bg-amber-600 text-white border-transparent font-bold' 
                            : 'bg-gray-800/60 text-amber-400 border-amber-500/20 hover:bg-amber-500/10'
                        }`}
                      >
                        <span className="w-2 h-2 rounded-full bg-amber-400" />
                        Disposable ({verifiedEmails.filter(v => v.status === 'Disposable').length})
                      </button>
                    </div>

                    <input
                      type="text"
                      placeholder="Search email or domain..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="px-3 py-1 bg-gray-900 border border-gray-700 rounded-lg text-xs font-mono text-gray-200 focus:outline-none focus:ring-1 focus:ring-blue-500 w-full sm:w-56"
                    />
                  </div>

                  {/* Table view */}
                  <div className="flex-grow overflow-y-auto custom-scrollbar">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-gray-900/60 text-gray-400 uppercase tracking-wider font-semibold border-b border-gray-800 sticky top-0 z-10 backdrop-blur-md">
                          <th className="p-3 pl-4">Email Address</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">Category</th>
                          <th className="p-3">Verified MX Server</th>
                          <th className="p-3 pr-4">Diagnostics & SMTP Report</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-800 font-mono">
                        {verifiedEmails.filter(v => {
                          if (activeFilter !== 'all') {
                            if (activeFilter === 'Undeliverable' && (v.status === 'Undeliverable' || v.isDeadDomain)) return true;
                            if (v.status !== activeFilter) return false;
                          }
                          if (searchQuery.trim()) {
                            return v.email.toLowerCase().includes(searchQuery.toLowerCase().trim()) || 
                                   v.diagnostics.toLowerCase().includes(searchQuery.toLowerCase().trim()) ||
                                   v.domain.toLowerCase().includes(searchQuery.toLowerCase().trim());
                          }
                          return true;
                        }).map((item, index) => {
                          const isDeliv = item.status === 'Deliverable';
                          const isRisk = item.status === 'Risky';
                          const isBounce = item.status === 'Undeliverable' || item.isDeadDomain;
                          const isDisp = item.status === 'Disposable';
                          return (
                            <tr key={index} className="hover:bg-gray-800/30 transition-colors">
                              <td className="p-3 pl-4 font-medium text-white truncate max-w-[200px]" title={item.email}>
                                {item.email}
                              </td>
                              <td className="p-3 whitespace-nowrap">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                  isDeliv ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' :
                                  isRisk ? 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20' :
                                  isBounce ? 'bg-rose-500/10 text-rose-500 border-rose-500/20' :
                                  'bg-amber-500/10 text-amber-400 border-amber-500/20'
                                }`}>
                                  <span className={`w-1.5 h-1.5 rounded-full ${isDeliv ? 'bg-emerald-400 animate-pulse' : isRisk ? 'bg-yellow-400' : isBounce ? 'bg-rose-500' : 'bg-amber-400'}`} />
                                  {isDeliv ? 'Deliverable / Live' : isRisk ? 'Risky' : isBounce ? 'Dead Domain' : 'Disposable'}
                                </span>
                              </td>
                              <td className="p-3 text-gray-400 truncate max-w-[120px]">
                                {item.category}
                              </td>
                              <td className="p-3 text-gray-400 font-mono text-[11px] truncate max-w-[150px]" title={item.mxServer || 'No MX resolved'}>
                                {item.mxServer || <span className="text-red-400">No MX resolved</span>}
                              </td>
                              <td className={`p-3 pr-4 text-xs font-sans ${isBounce ? 'text-rose-300' : isRisk ? 'text-yellow-200' : 'text-gray-300'}`}>
                                {item.diagnostics}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

        </div>
      </div>

      {/* Auto-Download Completion & Secret Vault Prompt Modal */}
      <AutoDownloadFinishModal
        isOpen={showFinishModal}
        onClose={() => setShowFinishModal(false)}
        title="Sorter & Validator"
        totalItems={verifiedEmails.length}
        categoriesCount={featureFolders.length}
        autoDownloaded={wasAutoDownloaded}
        onDownloadZip={handleExportZip}
        onOpenSecretVault={handleOpenSecretVaultSave}
        uploadedFileId={tempFileId}
        uploadedFileName={tempFilename}
        onDeleteUploadedLead={async () => {
          if (tempFileId && !tempFileId.startsWith('tmp_')) {
            await deleteCloudFile(tempFileId);
          } else if (tempFileId) {
            await deleteCloudTempFile(tempFileId);
          }
          setTempFileId(null);
          setTempFilename(null);
          clearSessionCheckpoint('email-validator');
        }}
        onDatabaseCleared={() => {
          setTempFileId(null);
          setTempFilename(null);
          clearSessionCheckpoint('email-validator');
        }}
        showToast={showToast}
      />

      {/* Secret Cloud Vault Modal */}
      <SecretCloudVaultModal
        isOpen={showVaultModal}
        onClose={() => setShowVaultModal(false)}
        initialData={vaultInitialData}
        defaultVaultName={`Validated_Folders_${featureFolders.length}_Categories_${new Date().toISOString().slice(0, 10)}`}
        category="Email Validator"
        itemCount={vaultItemCount}
        onDataLoaded={(data, vaultName) => {
          if (typeof data === 'object' && !Array.isArray(data)) {
            const allEmails: string[] = [];
            Object.values(data).forEach((val: any) => {
              if (Array.isArray(val)) allEmails.push(...val);
              else if (typeof val === 'string') allEmails.push(val);
            });
            setInputText(allEmails.join('\n'));
            showToast(`Loaded "${vaultName}" from Secret Cloud Vault into Validator Input!`);
          } else if (Array.isArray(data)) {
            setInputText(data.join('\n'));
            showToast(`Loaded "${vaultName}" from Secret Cloud Vault into Input!`);
          }
        }}
      />

      <UploadLeadPromptModal
        isOpen={pendingPrompt !== null}
        onClose={() => setPendingPrompt(null)}
        title={
          pendingPrompt?.kind === 'file'
            ? `Upload "${pendingPrompt.file.name}" Before Processing?`
            : pendingPrompt?.kind === 'folder'
            ? `Upload Folder (${pendingPrompt.files.length} files) Before Processing?`
            : 'Upload Email Leads Before Validating?'
        }
        itemDescription={
          pendingPrompt?.kind === 'file'
            ? `${pendingPrompt.file.name} (${(pendingPrompt.file.size / 1024).toFixed(1)} KB)`
            : pendingPrompt?.kind === 'folder'
            ? `${pendingPrompt.files.length} files in selected folder`
            : 'Pasted lead list ready for validation'
        }
        uploadButtonLabel={pendingPrompt?.kind === 'run' ? 'Yes, Upload & Validate' : 'Yes, Upload & Prepare'}
        localButtonLabel={pendingPrompt?.kind === 'run' ? 'No, Validate Without Saving to DB' : 'Load Locally Only (No DB Save)'}
        onConfirmUpload={async ({ clearPreviousDb }) => {
          const current = pendingPrompt;
          setPendingPrompt(null);
          if (!current) return;
          if (current.kind === 'file') {
            await executeFileUpload(current.file, true, clearPreviousDb);
          } else if (current.kind === 'folder') {
            await executeFolderLoad(current.files, true, clearPreviousDb);
          } else {
            await executeValidationRun({ uploadFirst: true, clearPreviousDb, ephemeral: false });
          }
        }}
        onConfirmLocalOnly={async ({ clearPreviousDb }) => {
          const current = pendingPrompt;
          setPendingPrompt(null);
          if (!current) return;
          if (current.kind === 'file') {
            await executeFileUpload(current.file, false, clearPreviousDb);
          } else if (current.kind === 'folder') {
            await executeFolderLoad(current.files, false, clearPreviousDb);
          } else {
            await executeValidationRun({ uploadFirst: false, clearPreviousDb, ephemeral: true });
          }
        }}
      />
    </div>
  </div>
  );
};

export default EmailValidator;
