import React, { useState, useRef, useEffect, useMemo } from 'react';
import { identifyCountriesForDomains, identifyUnknownDomainsDeeply, type CountryResolutionItem } from '../services/geminiService';
import { classifyCountryOffline } from '../services/offlineClassifier';
import { extractEmailsFromFile } from '../services/fileService';
import { extractEmailsFromFiles } from '../services/folderEmailParser';
import { getCountryFlag } from '../services/countryDetector';
import { 
  filterBusinessEmailsBulkAsync, 
  DEFAULT_BUSINESS_FILTER_OPTIONS, 
  type BusinessFilterOptions, 
  type BusinessBatchFilterSummary 
} from '../services/businessEmailFilter';
import DocumentArrowUpIcon from './icons/DocumentArrowUpIcon';
import ArrowPathIcon from './icons/ArrowPathIcon';
import ArrowDownTrayIcon from './icons/ArrowDownTrayIcon';
import ClipboardIcon from './icons/ClipboardIcon';
import FolderOpenIcon from './icons/FolderOpenIcon';
import PauseIcon from './icons/PauseIcon';
import PlayIcon from './icons/PlayIcon';
import StopIcon from './icons/StopIcon';
import ShieldCheckIcon from './icons/ShieldCheckIcon';
import FunnelIcon from './icons/FunnelIcon';
import XCircleIcon from './icons/XCircleIcon';
import CheckIcon from './icons/CheckIcon';
import GlobeAltIcon from './icons/GlobeAltIcon';
import MagnifyingGlassIcon from './icons/MagnifyingGlassIcon';
import JSZip from 'jszip';
import ToggleSwitch from './ToggleSwitch';
import { useActiveWakeLock } from '../hooks/useWakeLock';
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
import { saveSessionCheckpoint, clearSessionCheckpoint, type SessionCheckpoint } from '../services/checkpointClient';
import {
  uploadToCloudFiles,
  uploadTextToCloudFiles,
  deleteCloudFile,
  clearServerDatabase,
  type CloudFileRecord
} from '../services/cloudFilesClient';
import { runServerProcessUntilDone, pauseServerProcess, stopServerProcess, type LiveFeedEntry } from '../services/serverProcessClient';
import {
  getLeadStoragePreferences,
  runPostProcessCloudCleanup,
  runPostDownloadCloudCleanup
} from '../services/leadStoragePreferences';
import { UploadLeadPromptModal } from './UploadLeadPromptModal';
import { LiveProcessFeedBanner } from './LiveProcessFeedBanner';

interface EmailSorterProps {
  showToast: (msg: string) => void;
  onSendToEmailSender?: (leads: ExtractedEmail[], meta?: { label?: string; sourceTool?: string; replace?: boolean }) => void;
  onNavigateTab?: (tab: string, emails?: string[]) => void;
  initialEmails?: string[];
  currentUser?: UserProfile | null;
  onOpenAuth?: () => void;
  onNavigateToServerJobs?: () => void;
}

interface SortedGroup {
  country: string;
  emails: string[];
}

const EmailSorter: React.FC<EmailSorterProps> = ({
  showToast,
  onSendToEmailSender,
  onNavigateTab,
  initialEmails = [],
  currentUser = null,
  onOpenAuth,
  onNavigateToServerJobs
}) => {
  const [inputText, setInputText] = useState('');
  const [sortedResults, setSortedResults] = useState<SortedGroup[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  // Keep screen awake while country sorting and business filtering are in progress
  useActiveWakeLock(isProcessing, 'Country Sorter: Sorting & Filtering');
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [statusText, setStatusText] = useState<string>('Initializing...');
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);
  const [liveMetrics, setLiveMetrics] = useState<{ progress: number; ratePerSec: number; etaSeconds: number | null; isPartialPreview: boolean }>({
    progress: 0,
    ratePerSec: 0,
    etaSeconds: null,
    isPartialPreview: false
  });
  const lastLiveRevRef = useRef<number>(0);
  const [largeFileMode, setLargeFileMode] = useState(false);
  const [useOfflineMode, setUseOfflineMode] = useState(false);
  
  // Deep country resolution states (.com, contact page crawling & search engine grounding)
  const [enableDeepResolution, setEnableDeepResolution] = useState<boolean>(true);
  const [domainAuditMap, setDomainAuditMap] = useState<Map<string, CountryResolutionItem>>(new Map());
  const [showAuditModal, setShowAuditModal] = useState<boolean>(false);
  const [auditSearchQuery, setAuditSearchQuery] = useState<string>('');
  const [selectedCountryAudit, setSelectedCountryAudit] = useState<string>('all');
  
  // Business relevance filter states
  const [enableBusinessFilter, setEnableBusinessFilter] = useState<boolean>(true);
  const [filterOptions, setFilterOptions] = useState<BusinessFilterOptions>(DEFAULT_BUSINESS_FILTER_OPTIONS);
  const [showFilterSettings, setShowFilterSettings] = useState<boolean>(false);
  const [filterSummary, setFilterSummary] = useState<BusinessBatchFilterSummary | null>(null);
  const [showExcludedModal, setShowExcludedModal] = useState<boolean>(false);
  const [excludedCategoryFilter, setExcludedCategoryFilter] = useState<string>('all');
  
  // Results view mode: 'clean' (Country-sorted clean business leads) vs 'unwanted' (Separated unwanted/junk emails)
  const [resultsActiveTab, setResultsActiveTab] = useState<'clean' | 'unwanted'>('clean');
  const [unwantedSearchQuery, setUnwantedSearchQuery] = useState<string>('');
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const rawFileContent = useRef<string | null>(null);
  const pendingRawFileRef = useRef<File | null>(null);
  const controlRef = useRef({ shouldStop: false, isPaused: false });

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
  const activeTaskIdRef = useRef<string | null>(null);

  type CountryPendingPrompt =
    | { kind: 'file'; file: File }
    | { kind: 'folder'; files: File[] }
    | { kind: 'run' };
  const [pendingPrompt, setPendingPrompt] = useState<CountryPendingPrompt | null>(null);

  // Multi-Category Selection + Per-Email Check/Uncheck for Country Categories
  const [selectedCountryCategories, setSelectedCountryCategories] = useState<string[]>([]);
  const [excludedCountryEmailsSet, setExcludedCountryEmailsSet] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (sortedResults.length === 0) {
      setExcludedCountryEmailsSet(new Set());
    }
  }, [sortedResults.length]);

  const isCountryEmailChecked = (email: string) => !excludedCountryEmailsSet.has(email.trim().toLowerCase());

  const handleToggleCountryEmail = (email: string) => {
    const key = email.trim().toLowerCase();
    if (!key) return;
    setExcludedCountryEmailsSet(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectCountryGroupEmails = (emails: string[]) => {
    setExcludedCountryEmailsSet(prev => {
      const next = new Set(prev);
      emails.forEach(e => next.delete(e.trim().toLowerCase()));
      return next;
    });
  };

  const handleUncheckCountryGroupEmails = (emails: string[]) => {
    setExcludedCountryEmailsSet(prev => {
      const next = new Set(prev);
      emails.forEach(e => next.add(e.trim().toLowerCase()));
      return next;
    });
  };

  useEffect(() => {
    if (sortedResults.length > 0) {
      setSelectedCountryCategories(prev => {
        if (prev.length === 0) {
          return sortedResults.map(g => g.country);
        }
        const valid = prev.filter(c => sortedResults.some(g => g.country === c));
        return valid.length > 0 ? valid : sortedResults.map(g => g.country);
      });
    }
  }, [sortedResults]);

  const handleToggleCountryCategory = (country: string) => {
    setSelectedCountryCategories(prev =>
      prev.includes(country) ? prev.filter(c => c !== country) : [...prev, country]
    );
  };

  const handleRemoveCountryCategory = (country: string) => {
    setSelectedCountryCategories(prev => prev.filter(c => c !== country));
  };

  const handleSelectAllCountryCategories = () => {
    setSelectedCountryCategories(sortedResults.map(g => g.country));
    setExcludedCountryEmailsSet(new Set());
  };

  const handleClearAllCountryCategories = () => {
    setSelectedCountryCategories([]);
  };

  const selectedCountryGroups = useMemo(() => {
    return sortedResults.filter(g => selectedCountryCategories.includes(g.country));
  }, [sortedResults, selectedCountryCategories]);

  const selectedCountryEmailsCount = useMemo(() => {
    return selectedCountryGroups.reduce(
      (acc, g) => acc + g.emails.filter(e => !excludedCountryEmailsSet.has(e.trim().toLowerCase())).length,
      0
    );
  }, [selectedCountryGroups, excludedCountryEmailsSet]);

  const handleSendSelectedCountriesToCompose = () => {
    if (!onSendToEmailSender) {
      showToast("Email Sender is not connected.");
      return;
    }
    if (selectedCountryGroups.length === 0) {
      showToast("Please select at least one country category to send.");
      return;
    }
    const allLeads: ExtractedEmail[] = [];
    selectedCountryGroups.forEach(group => {
      group.emails.forEach(email => {
        if (!isCountryEmailChecked(email)) return;
        const parsed = extractEmailsFromText(email, group.country);
        if (parsed.length > 0) {
          allLeads.push({
            ...parsed[0],
            country: group.country,
            source: 'Country Sorter',
            sourceTool: 'Country Sorter',
            feedGroup: group.country
          });
        }
      });
    });
    if (allLeads.length === 0) {
      showToast("No valid checked emails in selected categories to transfer.");
      return;
    }
    const label =
      selectedCountryGroups.length <= 3
        ? `Country Sorter: ${selectedCountryGroups.map(g => g.country).join(', ')}`
        : `Country Sorter (${selectedCountryGroups.length} Countries)`;
    onSendToEmailSender(allLeads, { label, sourceTool: 'Country Sorter' });
    showToast(`Transferred ${allLeads.length.toLocaleString()} checked leads from ${selectedCountryCategories.length} countries to Compose!`);
  };

  const handleTransferSelectedCountriesToTab = (tab: string) => {
    if (!onNavigateTab) {
      showToast("Tab navigation not available.");
      return;
    }
    if (selectedCountryGroups.length === 0) {
      showToast("Please select at least one country category to transfer.");
      return;
    }
    const emails: string[] = [];
    selectedCountryGroups.forEach(g => {
      g.emails.forEach(em => {
        if (isCountryEmailChecked(em)) emails.push(em);
      });
    });
    if (emails.length === 0) {
      showToast("No checked emails in selected countries to transfer.");
      return;
    }
    onNavigateTab(tab, emails);
    const destName = tab === 'mx-sorter' ? 'MX Sorter' : tab === 'batch-sorter' ? 'Batch Sorter' : 'Email Validator';
    showToast(`Moved ${emails.length.toLocaleString()} leads from ${selectedCountryCategories.length} countries to ${destName}!`);
  };

  const handleExportSelectedCountriesTxt = () => {
    if (selectedCountryGroups.length === 0) {
      showToast("No country categories selected to export.");
      return;
    }
    const emails: string[] = [];
    selectedCountryGroups.forEach(g => {
      g.emails.forEach(em => {
        if (isCountryEmailChecked(em)) emails.push(em);
      });
    });
    const dateStr = new Date().toISOString().split('T')[0];
    const blob = new Blob([emails.join('\n')], { type: 'text/plain;charset=utf-8;' });
    downloadBlob(blob, `Country_Selected_${selectedCountryCategories.length}_Categories_${dateStr}.txt`);
    showToast(`Exported ${emails.length.toLocaleString()} emails from ${selectedCountryCategories.length} countries.`);
  };

  // Auto-populate when initialEmails from another tab are passed
  useEffect(() => {
    if (initialEmails && initialEmails.length > 0 && !inputText.trim() && sortedResults.length === 0) {
      if (initialEmails.length > 800) {
        rawFileContent.current = initialEmails.join('\n');
        setLargeFileMode(true);
        setInputText(
          `[TRANSFERRED CONTACTS: ${initialEmails.length.toLocaleString()} emails]\n` +
          `Preview (first 10 emails):\n${initialEmails.slice(0, 10).join('\n')}\n` +
          `...plus ${(initialEmails.length - 10).toLocaleString()} more emails stored safely in memory.\n\n` +
          `Ready to sort by country!`
        );
      } else {
        rawFileContent.current = null;
        setLargeFileMode(false);
        setInputText(initialEmails.join('\n'));
      }
      showToast(`Loaded ${initialEmails.length} emails from previous tab into Country Sorter!`);
    }
  }, [initialEmails]);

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

      const joinedEmails = emails.join('\n');
      const isLarge = emails.length > 800;
      setLargeFileMode(isLarge);

      if (shouldUploadToServer) {
        try {
          setStatusText(
            clearPreviousDb
              ? `Clearing old DB & uploading ${emails.length.toLocaleString()} emails to Cloud Server...`
              : `Uploading ${emails.length.toLocaleString()} emails to Cloud Server...`
          );
          const cloudRecord = await uploadTextToCloudFiles(
            joinedEmails,
            'country-sorter',
            `folder_${fileCount}_files_${new Date().toISOString().slice(0, 10)}.txt`,
            clearPreviousDb
          );
          setTempFileId(cloudRecord.id);
          setTempFilename(cloudRecord.originalName);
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

      if (isLarge) {
        rawFileContent.current = joinedEmails;
        setInputText(
          `[FOLDER LOADED (${shouldUploadToServer ? 'Uploaded to Server DB' : 'Local Memory Only'})]\n` +
          `Files Scanned: ${fileCount}\nTotal Unique Emails Found: ${emails.length.toLocaleString()}\n\n` +
          `Preview (first 10 emails):\n${emails.slice(0, 10).join('\n')}\n` +
          `...plus ${(emails.length - 10).toLocaleString()} more emails.\n\nReady to sort!`
        );
      } else {
        rawFileContent.current = null;
        setInputText(joinedEmails);
      }
      showToast(
        shouldUploadToServer
          ? `Extracted & uploaded ${emails.length.toLocaleString()} emails from ${fileCount} files to server!`
          : `Loaded ${emails.length.toLocaleString()} emails locally (not saved to DB).`
      );
    } catch (err: any) {
      showToast(err.message || "Error reading folder files.");
    } finally {
      setIsProcessing(false);
      setStatusText("Idle");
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

  const handleToggleAutoDownload = (enabled: boolean) => {
    setAutoDownloadZip(enabled);
    localStorage.setItem('smile_auto_download_zip', enabled ? 'true' : 'false');
    showToast(enabled ? "Auto-Download ZIP enabled: All categories will automatically download on completion." : "Auto-Download ZIP disabled.");
  };

  const handleOpenSecretVaultSave = () => {
    if (sortedResults.length === 0) {
      showToast("No sorted categories available to save.");
      return;
    }
    const categoriesMap: Record<string, string[]> = {};
    let count = 0;
    sortedResults.forEach(g => {
      categoriesMap[g.country] = g.emails;
      count += g.emails.length;
    });
    setVaultInitialData(categoriesMap);
    setVaultItemCount(count);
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
      `Ready to sort by country!`
    );
  };

  const resumeDomainResolution = async (
    remainingDomains: string[],
    priorResults: SortedGroup[],
    priorAudit: [string, CountryResolutionItem][]
  ) => {
    if (remainingDomains.length === 0) return;
    setIsProcessing(true);
    setIsPaused(false);
    controlRef.current = { shouldStop: false, isPaused: false };

    const currentResultsMap = new Map<string, string[]>();
    priorResults.forEach(g => currentResultsMap.set(g.country, [...g.emails]));
    const currentAuditMap = new Map<string, CountryResolutionItem>(priorAudit);

    const BATCH_SIZE = 60;
    const totalRemaining = remainingDomains.length;
    let lastCheckpointAt = 0;

    for (let i = 0; i < totalRemaining; i += BATCH_SIZE) {
      if (controlRef.current.shouldStop) break;
      while (controlRef.current.isPaused) {
        await new Promise(r => setTimeout(r, 300));
        if (controlRef.current.shouldStop) break;
      }
      if (controlRef.current.shouldStop) break;

      const batch = remainingDomains.slice(i, i + BATCH_SIZE);
      const processedNow = i + batch.length;
      setProgress({ current: processedNow, total: totalRemaining });
      setStatusText(`Resumed turbo contact crawling (${processedNow.toLocaleString()}/${totalRemaining.toLocaleString()})...`);

      const batchResults = new Map<string, string>();
      const identified = await processBatchWithRetry(() =>
        identifyCountriesForDomains(batch, { deepResolve: true })
      );

      if (identified) {
        identified.forEach(item => {
          currentAuditMap.set(item.domain.toLowerCase(), item);
          if (item.country && item.country !== 'Unknown') {
            batchResults.set(item.domain.toLowerCase(), item.country);
          }
        });
        setDomainAuditMap(new Map(currentAuditMap));
      }

      batch.forEach(domain => {
        const country = batchResults.get(domain) || 'Unknown';
        if (!currentResultsMap.has(country)) {
          currentResultsMap.set(country, []);
        }
        currentResultsMap.get(country)?.push(`contact@${domain}`);
      });

      const updatedResults: SortedGroup[] = Array.from(currentResultsMap.entries())
        .map(([country, emails]) => ({ country, emails }))
        .sort((a, b) => b.emails.length - a.emails.length);

      setSortedResults(updatedResults);

      const now = Date.now();
      if (now - lastCheckpointAt >= 4000) {
        lastCheckpointAt = now;
        saveSessionCheckpoint({
          tab: 'country-sorter',
          title: `Country Sorter (Resumed: ${processedNow}/${totalRemaining})`,
          sourceName: tempFilename || 'Uploaded Leads',
          totalItems: totalRemaining,
          processedCount: processedNow,
          percent: Math.round((processedNow / totalRemaining) * 100),
          remainingItems: remainingDomains.slice(i + BATCH_SIZE),
          processedResults: updatedResults,
          auditEvidence: Array.from(currentAuditMap.entries()),
          filterSummary: filterSummary,
          tempFileId: tempFileId || undefined,
          status: 'running'
        });
      }
    }

    setIsProcessing(false);
    setStatusText('Idle');
    clearSessionCheckpoint('country-sorter');
    setCheckpointRefreshKey(prev => prev + 1);
    showToast("Completed resumed country sorting session!");
  };

  const handleResumeCheckpoint = async (cp: SessionCheckpoint) => {
    const validResults: SortedGroup[] = Array.isArray(cp.processedResults)
      ? cp.processedResults.filter((g: any) => g && typeof g.country === 'string' && Array.isArray(g.emails))
      : [];
    if (validResults.length > 0) {
      setSortedResults(validResults);
    }

    const validAuditEntries: [string, CountryResolutionItem][] = Array.isArray(cp.auditEvidence)
      ? cp.auditEvidence.filter(
          (entry: any): entry is [string, CountryResolutionItem] =>
            Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string' && Boolean(entry[1])
        )
      : [];
    if (validAuditEntries.length > 0) {
      setDomainAuditMap(new Map(validAuditEntries));
    }

    if (cp.filterSummary) {
      setFilterSummary(cp.filterSummary);
    }
    if (cp.tempFileId) {
      setTempFileId(cp.tempFileId);
      setTempFilename(cp.sourceName || cp.title || 'Restored Leads');
    }
    showToast(`Restored ${(cp.processedCount || 0).toLocaleString()} processed leads from auto-save checkpoint!`);

    const remaining = Array.isArray(cp.remainingItems) ? cp.remainingItems.filter(Boolean) : [];
    if (remaining.length > 0) {
      showToast(`Continuing sorting for ${remaining.length.toLocaleString()} remaining domains...`);
      await resumeDomainResolution(remaining, validResults, validAuditEntries);
    } else {
      clearSessionCheckpoint('country-sorter');
      setCheckpointRefreshKey(prev => prev + 1);
    }
  };

  const handleDownloadPartialCheckpointZip = async (cp: SessionCheckpoint) => {
    if (cp.processedResults && Array.isArray(cp.processedResults)) {
      const groups: SortedGroup[] = cp.processedResults;
      const entries: { filename: string; content: string }[] = [];
      groups.forEach(g => {
        entries.push({
          filename: `${g.country.replace(/[^a-zA-Z0-9.-]/g, '_')}_${g.emails.length}.txt`,
          content: g.emails.join('\n')
        });
      });
      await downloadCategoriesAsZip(`Interrupted_Session_Progress_${new Date().toISOString().slice(0, 10)}`, entries);
      showToast("Exported currently processed categories as ZIP archive!");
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
          'country-sorter',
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
          `Ready to sort by country!`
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
          `Click "Filter & Sort Emails" to stream directly on server!`
        );
        showToast(`Loaded ${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB) ready for ephemeral server sorting.`);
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
            `Total emails: ${emails.length.toLocaleString()}\n` +
            `Size: ${(file.size / 1024).toFixed(1)} KB (Not saved in DB)\n\n` +
            `Preview (first 10 emails):\n${emails.slice(0, 10).join('\n')}\n` +
            `...plus ${(emails.length - 10).toLocaleString()} more emails stored safely in memory.\n\n` +
            `Ready to sort by country!`
          );
        } else {
          rawFileContent.current = null;
          setInputText(emails.join('\n'));
        }
        showToast(`${emails.length.toLocaleString()} emails loaded locally (not saved to DB).`);
      }
    } catch (err: any) {
      if (shouldUploadToServer) {
        console.warn("Cloud upload fallback to local reader:", err);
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
                `Total emails: ${emails.length.toLocaleString()}\n` +
                `Size: ${(file.size / 1024).toFixed(1)} KB\n\n` +
                `Preview (first 10 emails):\n${emails.slice(0, 10).join('\n')}\n` +
                `...plus ${(emails.length - 10).toLocaleString()} more emails stored safely in memory.\n\n` +
                `Ready to sort by country!`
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
      setStatusText("Idle");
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

  const downloadBlob = (blob: Blob, filename: string) => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.setAttribute('rel', 'noopener noreferrer');
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      try {
        if (link.parentNode) link.parentNode.removeChild(link);
      } catch {}
    }, 500);
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {}
    }, 60_000);
    void runPostDownloadCloudCleanup({
      onCleared: () => {
        setTempFileId(null);
        setTempFilename(null);
      },
      showToast
    });
  };

  const handleExportGroup = (group: SortedGroup) => {
    const dateStr = new Date().toISOString().split('T')[0];
    const safeCountry = group.country.replace(/[^a-z0-9]/gi, '_');
    const filename = `${safeCountry}_${dateStr}.txt`;
    const content = group.emails.join('\n');
    
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    downloadBlob(blob, filename);
  };

  const handleExportZip = async () => {
    if (sortedResults.length === 0) return;
    
    try {
        const zip = new JSZip();
        const dateStr = new Date().toISOString().split('T')[0];
        const folderName = `Country_Sorted_${dateStr}`;
        const folder = zip.folder(folderName);

        if (!folder) {
            showToast("Failed to create zip folder.");
            return;
        }

        const usedNames = new Set<string>();
        sortedResults.forEach(group => {
            const safeCountry = group.country.replace(/[^a-z0-9_-]/gi, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'Country';
            let filename = `${safeCountry}_${dateStr}.txt`;
            let n = 2;
            while (usedNames.has(filename.toLowerCase())) {
              filename = `${safeCountry}_${n++}_${dateStr}.txt`;
            }
            usedNames.add(filename.toLowerCase());
            const content = group.emails.join('\n');
            folder.file(filename, content);
        });

        // Add Clean All file to the root of ZIP
        const allClean = sortedResults.flatMap(g => g.emails);
        if (allClean.length > 0) {
          folder.file(`_ALL_CLEAN_BUSINESS_LEADS_${dateStr}.txt`, allClean.join('\n'));
        }

        // Add Country Detection Audit Report if available
        if (domainAuditMap.size > 0) {
            const auditReport = [
              `# COUNTRY DETECTION & RESOLUTION AUDIT REPORT`,
              `# Exported: ${new Date().toISOString()}`,
              `# Total Domains Classified: ${domainAuditMap.size}`,
              `# Deep Search & Website Contact Crawling: ${enableDeepResolution ? 'Enabled' : 'Disabled'}`,
              '',
              `Domain\tCountry\tConfidence\tMethod\tEvidence`,
              ...Array.from<CountryResolutionItem>(domainAuditMap.values()).map((item: CountryResolutionItem) => 
                `${item.domain}\t${item.country}\t${item.confidence || 0}%\t${item.method || 'unknown'}\t${item.evidence || ''}`
              )
            ].join('\n');
            folder.file(`_COUNTRY_DETECTION_REPORT_${dateStr}.txt`, auditReport);
        }

        if (filterSummary && filterSummary.excludedEmails.length > 0) {
            const excludedContent = [
              `# SEPARATED UNWANTED & NON-BUSINESS EMAILS (${filterSummary.excludedEmails.length} total)`,
              `# Exported: ${new Date().toISOString()}`,
              `# Counts: Excessive Numbers/Hashes: ${filterSummary.counts.computer_generated || 0} | Webmaster/Bots: ${filterSummary.counts.webmaster_bot || 0} | Gov: ${filterSummary.counts.government || 0} | Bank: ${filterSummary.counts.bank || 0} | Edu: ${filterSummary.counts.education || 0} | News: ${filterSummary.counts.news || 0} | Public: ${filterSummary.counts.public_webmail || 0}`,
              '',
              `Email\tCategory\tReason`,
              ...filterSummary.excludedEmails.map(item => `${item.email}\t[${item.category.toUpperCase()}]\t${item.reason || ''}`)
            ].join('\n');
            folder.file(`_SEPARATED_UNWANTED_EMAILS_${dateStr}.txt`, excludedContent);
        }

        const content = await zip.generateAsync({
          type: "blob",
          mimeType: "application/zip",
          compression: "DEFLATE",
          compressionOptions: { level: 6 }
        });
        downloadBlob(content, `${folderName}.zip`);
        showToast("Downloaded all files as ZIP (clean business emails + separated unwanted emails + audit report).");

    } catch (e) {
        console.error("Zip generation failed", e);
        showToast("Failed to generate ZIP file.");
    }
  };

  const handleExportCleanAllTxt = () => {
    if (sortedResults.length === 0) {
      showToast("No clean emails available to export.");
      return;
    }
    const dateStr = new Date().toISOString().split('T')[0];
    const allClean = sortedResults.flatMap(g => g.emails);
    const content = [
      `# CLEAN BUSINESS LEADS (${allClean.length.toLocaleString()} total)`,
      `# Date: ${dateStr}`,
      `# Sorted across ${sortedResults.length} country categories`,
      '',
      ...allClean
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8;' });
    downloadBlob(blob, `clean_business_leads_${dateStr}.txt`);
    showToast(`Downloaded ${allClean.length.toLocaleString()} clean business emails as .txt`);
  };

  const handleCopyCleanEmails = async () => {
    if (sortedResults.length === 0) return;
    const allClean = sortedResults.flatMap(g => g.emails);
    try {
      await navigator.clipboard.writeText(allClean.join('\n'));
      showToast(`Copied ${allClean.length.toLocaleString()} clean emails to clipboard!`);
    } catch {
      showToast("Unable to copy to clipboard.");
    }
  };

  const handleCopyUnwantedEmails = async () => {
    if (!filterSummary || filterSummary.excludedEmails.length === 0) {
      showToast("No unwanted emails to copy.");
      return;
    }
    try {
      const unwanted = filterSummary.excludedEmails.map(e => e.email).join('\n');
      await navigator.clipboard.writeText(unwanted);
      showToast(`Copied ${filterSummary.excludedEmails.length.toLocaleString()} unwanted emails to clipboard!`);
    } catch {
      showToast("Unable to copy to clipboard.");
    }
  };

  const handleExportAuditTxt = () => {
    if (domainAuditMap.size === 0) {
      showToast("No domain audit records available yet.");
      return;
    }
    const dateStr = new Date().toISOString().split('T')[0];
    const auditContent = [
      `# COUNTRY DETECTION & RESOLUTION AUDIT REPORT`,
      `# Date: ${dateStr}`,
      `# Total Domains Classified: ${domainAuditMap.size}`,
      `# Deep Search & Contact Crawling Mode: ${enableDeepResolution ? 'Enabled' : 'Disabled'}`,
      '',
      `Domain\tCountry\tConfidence\tMethod\tEvidence`,
      ...Array.from<CountryResolutionItem>(domainAuditMap.values()).map((item: CountryResolutionItem) => 
        `${item.domain}\t${item.country}\t${item.confidence || 0}%\t${item.method || 'unknown'}\t${item.evidence || ''}`
      )
    ].join('\n');
    const blob = new Blob([auditContent], { type: 'text/plain;charset=utf-8;' });
    downloadBlob(blob, `country_detection_audit_${dateStr}.txt`);
    showToast("Downloaded country detection audit report.");
  };

  const handleExportExcludedTxt = () => {
    if (!filterSummary || filterSummary.excludedEmails.length === 0) {
      showToast("No unwanted emails to export.");
      return;
    }
    const dateStr = new Date().toISOString().split('T')[0];
    const excludedContent = [
      `# SEPARATED UNWANTED & NON-BUSINESS EMAILS (${filterSummary.excludedEmails.length} total)`,
      `# Date: ${dateStr}`,
      `# Counts: Excessive Numbers/Hashes: ${filterSummary.counts.computer_generated || 0} | Webmaster/Bots: ${filterSummary.counts.webmaster_bot || 0} | Gov: ${filterSummary.counts.government || 0} | Bank: ${filterSummary.counts.bank || 0} | Edu: ${filterSummary.counts.education || 0} | News: ${filterSummary.counts.news || 0} | Public: ${filterSummary.counts.public_webmail || 0}`,
      '',
      `Email\tCategory\tReason`,
      ...filterSummary.excludedEmails.map(item => `${item.email}\t[${item.category.toUpperCase()}]\t${item.reason || ''}`)
    ].join('\n');
    const blob = new Blob([excludedContent], { type: 'text/plain;charset=utf-8;' });
    downloadBlob(blob, `separated_unwanted_emails_${dateStr}.txt`);
    showToast(`Downloaded ${filterSummary.excludedEmails.length.toLocaleString()} separated unwanted emails as .txt`);
  };

  const handleStop = () => {
    controlRef.current.shouldStop = true;
    controlRef.current.isPaused = false;
    setIsPaused(false);
    if (activeTaskIdRef.current) {
      stopServerProcess(activeTaskIdRef.current);
    }
    showToast("Stopping process...");
  };

  const handlePauseToggle = () => {
    const nextState = !isPaused;
    setIsPaused(nextState);
    controlRef.current.isPaused = nextState;
    if (activeTaskIdRef.current) {
      pauseServerProcess(activeTaskIdRef.current);
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (largeFileMode) {
          // If user edits manually in large mode, we reset large mode and use the input text
          setLargeFileMode(false);
          rawFileContent.current = null;
      }
      pendingRawFileRef.current = null;
      setTempFileId(null);
      setTempFilename(null);
      setInputText(e.target.value);
  };

  // Robust Retry with wider error catching
  const processBatchWithRetry = async <T,>(
      fn: () => Promise<T>,
      retries = 4,
      delayMs = 3000
  ): Promise<T | null> => {
      try {
          return await fn();
      } catch (error: any) {
          const msg = (error?.message || '').toLowerCase() + ' ' + JSON.stringify(error || '').toLowerCase();
          console.warn("API Error:", msg);
          
          const isRateLimit = msg.includes('429') || msg.includes('quota') || msg.includes('rate_limit') || msg.includes('exhausted') || msg.includes('resource_exhausted') || msg.includes('limit');
          const isServerError = msg.includes('500') || msg.includes('503') || msg.includes('unavailable') || msg.includes('server error');
          
          if (retries > 0 && (isRateLimit || isServerError)) {
              const waitTime = isRateLimit ? Math.max(delayMs * 3.5, 8000) : delayMs; 
              
              setStatusText(isRateLimit 
                ? `Quota limit reached (429). cooling down for ${Math.round(waitTime/1000)}s... Enable 'Offline Mode' or add your API key in settings if this persists.` 
                : `Temporary server issue. Retrying in ${Math.round(waitTime/1000)}s...`
              );
              
              await new Promise(res => setTimeout(res, waitTime));
              return processBatchWithRetry(fn, retries - 1, waitTime * 1.5);
          }
          console.error("Batch processing failed finally", error);
          return null;
      }
  };

  const processEmails = async () => {
    const contentToProcess = largeFileMode && rawFileContent.current ? rawFileContent.current : inputText;

    if (!contentToProcess.trim() && !pendingRawFileRef.current && !(tempFileId && !tempFileId.startsWith('tmp_'))) {
      showToast("Please enter emails to sort.");
      return;
    }

    const persistentFileId = tempFileId && !tempFileId.startsWith('tmp_') ? tempFileId : null;
    const prefs = getLeadStoragePreferences();
    if (!persistentFileId) {
      if (prefs.saveToCloud) {
        if (prefs.askBeforeUpload) {
          setPendingPrompt({ kind: 'run' });
          return;
        }
        await executeCountryRun({
          uploadFirst: true,
          clearPreviousDb: prefs.autoClearDbOnNewRun,
          ephemeral: false
        });
      } else {
        await executeCountryRun({
          uploadFirst: false,
          clearPreviousDb: false,
          ephemeral: true
        });
      }
      return;
    }

    await executeCountryRun({
      uploadFirst: false,
      clearPreviousDb: prefs.autoClearDbOnNewRun,
      ephemeral: !prefs.saveToCloud
    });
  };

  const executeCountryRun = async (runOpts: { uploadFirst: boolean; clearPreviousDb: boolean; ephemeral: boolean }) => {
    const contentToProcess = largeFileMode && rawFileContent.current ? rawFileContent.current : inputText;

    controlRef.current = { shouldStop: false, isPaused: false };
    setIsPaused(false);
    setIsProcessing(true);
    setSortedResults([]);
    setDomainAuditMap(new Map());
    setFilterSummary(null);
    setLiveFeed([]);
    setLiveMetrics({ progress: 0, ratePerSec: 0, etaSeconds: null, isPartialPreview: false });
    lastLiveRevRef.current = 0;
    setProgress({ current: 0, total: 0 });
    setStatusText(
      runOpts.ephemeral
        ? 'Running high-speed Country Sorter on server (not saved in cloud)...'
        : 'Uploading & running high-speed Country Sorter on server...'
    );

    // Primary ultra-fast Server Disk Processing Path
    try {
      let persistentFileId = tempFileId && !tempFileId.startsWith('tmp_') ? tempFileId : undefined;
      const rawFallback = rawFileContent.current || (!largeFileMode ? contentToProcess : undefined);
      const rawFile = pendingRawFileRef.current;

      if (runOpts.uploadFirst && !persistentFileId && rawFile) {
        const record = await uploadToCloudFiles(rawFile, 'country-sorter', undefined, runOpts.clearPreviousDb);
        persistentFileId = record.id;
        setTempFileId(record.id);
        setTempFilename(record.originalName);
      } else if (runOpts.uploadFirst && !persistentFileId && rawFallback?.trim()) {
        const record = await uploadTextToCloudFiles(
          rawFallback,
          'country-sorter',
          `country_paste_${new Date().toISOString().slice(0, 10)}.txt`,
          runOpts.clearPreviousDb
        );
        persistentFileId = record.id;
        setTempFileId(record.id);
        setTempFilename(record.originalName);
      }

      const finishedTask = await runServerProcessUntilDone<{
        sortedResults: SortedGroup[];
        auditEntries: [string, CountryResolutionItem][];
        filterSummary: BusinessBatchFilterSummary | null;
      }>(
        {
          mode: 'country-sort',
          fileId: persistentFileId,
          file: !persistentFileId && runOpts.ephemeral ? rawFile : undefined,
          rawText: !persistentFileId && !(runOpts.ephemeral && rawFile) ? rawFallback : undefined,
          filename: tempFilename || `country_leads_${new Date().toISOString().slice(0, 10)}.txt`,
          sourceTab: 'country-sorter',
          options: {
            enableBusinessFilter,
            filterOptions,
            useOfflineMode,
            enableDeepResolution,
            clearPreviousDb: runOpts.clearPreviousDb && !runOpts.uploadFirst,
            ephemeral: runOpts.ephemeral
          }
        },
        {
          onTaskCreated: (task) => {
            activeTaskIdRef.current = task.id;
            if (task.fileId && task.fileId !== tempFileId && !runOpts.ephemeral) {
              setTempFileId(task.fileId);
              setTempFilename(task.filename);
            }
          },
          onProgress: (task) => {
            setStatusText(task.statusText || 'Server sorting leads by country...');
            setIsPaused(task.isPaused);
            if (task.totalItems > 0) {
              setProgress({ current: task.processedItems, total: task.totalItems });
            }
            if (Array.isArray(task.liveFeed)) {
              setLiveFeed(task.liveFeed);
            }
            setLiveMetrics({
              progress: task.progress || 0,
              ratePerSec: task.ratePerSec || 0,
              etaSeconds: task.etaSeconds ?? null,
              isPartialPreview: Boolean(task.isPartialPreview)
            });
            const incoming = task.liveResult;
            const rev = task.rev || 0;
            if (incoming && (rev === 0 || rev !== lastLiveRevRef.current)) {
              lastLiveRevRef.current = rev;
              if (Array.isArray(incoming.sortedResults)) {
                setSortedResults(incoming.sortedResults);
              }
              if (Array.isArray(incoming.auditEntries)) {
                setDomainAuditMap(new Map<string, CountryResolutionItem>(incoming.auditEntries));
              }
              if (incoming.filterSummary !== undefined) {
                setFilterSummary(incoming.filterSummary);
              }
            }
          }
        }
      );

      activeTaskIdRef.current = null;
      const srv = finishedTask.result;
      const srvSorted: SortedGroup[] = srv?.sortedResults || [];
      const srvAudit = new Map<string, CountryResolutionItem>(srv?.auditEntries || []);
      const srvFilter: BusinessBatchFilterSummary | null = srv?.filterSummary || null;

      setSortedResults(srvSorted);
      setDomainAuditMap(srvAudit);
      setFilterSummary(srvFilter);

      if (srvSorted.length === 0 && srvFilter && srvFilter.excludedEmails.length > 0) {
        setResultsActiveTab('unwanted');
        showToast(`All ${srvFilter.excludedEmails.length.toLocaleString()} emails were unwanted and separated cleanly.`);
        setStatusText('All inputs separated as unwanted');
        setIsProcessing(false);
        setProgress(null);
        await runPostProcessCloudCleanup({
          fileId: persistentFileId,
          onCleared: () => { setTempFileId(null); setTempFilename(null); }
        });
        window.dispatchEvent(new CustomEvent('smile-storage-updated'));
        return;
      }

      if (finishedTask.status === 'stopped') {
        showToast("Country sorting stopped by user. Partial results preserved.");
      } else {
        const cleanCount = srvSorted.reduce((sum, g) => sum + g.emails.length, 0);
        const filterMsg = enableBusinessFilter && srvFilter
          ? ` (${srvFilter.excludedEmails.length.toLocaleString()} unwanted separated)`
          : '';
        showToast(`Sorted ${cleanCount.toLocaleString()} pure business leads across ${srvSorted.length} countries at server speed.${filterMsg}`);
        clearSessionCheckpoint('country-sorter');
        setCheckpointRefreshKey(prev => prev + 1);

        if (autoDownloadZip && srvSorted.length > 0) {
          handleExportZip();
          setWasAutoDownloaded(true);
        } else {
          setWasAutoDownloaded(false);
        }
        if (srvSorted.length > 0) {
          setShowFinishModal(true);
        }
      }

      await runPostProcessCloudCleanup({
        fileId: persistentFileId,
        onCleared: () => { setTempFileId(null); setTempFilename(null); }
      });
      window.dispatchEvent(new CustomEvent('smile-storage-updated'));

      setIsProcessing(false);
      setIsPaused(false);
      setProgress(null);
      setStatusText('Idle');
      return;
    } catch (serverErr: any) {
      activeTaskIdRef.current = null;
      console.warn("Server Country Sorter unavailable, falling back to browser stream:", serverErr?.message);
    }

    try {
      // 1. Parse Emails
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
          uniqueEmails = Array.from(new Set(collected));
        } catch (streamErr: any) {
          console.warn("Cloud streaming fallback:", streamErr?.message);
          streamFailed = true;
          setTempFileId(null);
          setTempFilename(null);
        }

        if (streamFailed || uniqueEmails.length === 0) {
          const fallbackText = rawFileContent.current || contentToProcess;
          const rawEmails = fallbackText
            .split(/[\s,;]+/)
            .map(e => e.trim())
            .filter(e => e.includes('@') && !e.startsWith('[') && !e.startsWith('Preview'));
          uniqueEmails = Array.from(new Set(rawEmails));
          
          if (uniqueEmails.length === 0) {
            showToast("Temporary cloud file has expired or was removed. Please re-select your file or paste your emails.");
            setIsProcessing(false);
            setStatusText('Idle');
            return;
          }
        }
      } else {
        const rawEmails = contentToProcess.split(/[\s,;]+/).map(e => e.trim()).filter(e => e.includes('@'));
        uniqueEmails = Array.from(new Set(rawEmails));
      }
      
      if (uniqueEmails.length === 0) {
        showToast("No valid emails found in input.");
        setIsProcessing(false);
        return;
      }

      // 2. Business Relevance Filter (async chunked for 100k+ lists)
      let emailsToProcess = uniqueEmails;
      let latestFilterSummary: BusinessBatchFilterSummary | null = null;
      if (enableBusinessFilter) {
        setStatusText(`Filtering ${uniqueEmails.length.toLocaleString()} emails (removing bank, gov, edu, news, bots)...`);
        const summary = await filterBusinessEmailsBulkAsync(uniqueEmails, filterOptions, (done, total) => {
          setStatusText(`Filtering ${done.toLocaleString()} / ${total.toLocaleString()} emails...`);
        });
        latestFilterSummary = summary;
        setFilterSummary(summary);
        emailsToProcess = summary.businessEmails;

        if (emailsToProcess.length === 0) {
          setResultsActiveTab('unwanted');
          showToast(`All ${uniqueEmails.length} emails were identified as unwanted / non-business and separated. Displaying Separated Unwanted list.`);
          setIsProcessing(false);
          setStatusText('All inputs separated as unwanted');
          return;
        }
      } else {
        setFilterSummary(null);
      }

      const domainMap = new Map<string, string[]>();
      emailsToProcess.forEach((email) => {
        const domain = email.split('@')[1].toLowerCase();
        if (!domainMap.has(domain)) {
          domainMap.set(domain, []);
        }
        domainMap.get(domain)?.push(email);
      });

      const allDomains = Array.from(domainMap.keys());
      const totalDomains = allDomains.length;

      let currentResultsMap = new Map<string, string[]>(); 
      const currentAuditMap = new Map<string, CountryResolutionItem>();

      // --- STEP 1: Pre-classify country offline (Extremely Fast) ---
      setStatusText('Pre-classifying domains offline...');
      const unresolvedDomains: string[] = [];

      allDomains.forEach(domain => {
          const offlineCountry = classifyCountryOffline(domain);
          if (offlineCountry) {
              const emailsForDomain = domainMap.get(domain) || [];
              if (!currentResultsMap.has(offlineCountry)) {
                  currentResultsMap.set(offlineCountry, []);
              }
              currentResultsMap.get(offlineCountry)?.push(...emailsForDomain);
              currentAuditMap.set(domain, {
                  domain,
                  country: offlineCountry,
                  confidence: 98,
                  method: 'cctld',
                  evidence: `Matched ccTLD or global enterprise corporate registry (${offlineCountry})`,
                  flag: getCountryFlag(offlineCountry)
              });
          } else {
              unresolvedDomains.push(domain);
          }
      });

      setDomainAuditMap(new Map(currentAuditMap));

      // Update UI with initial offline-sorted results immediately
      const initialResults: SortedGroup[] = Array.from(currentResultsMap.entries())
          .map(([country, emails]) => ({ country, emails }))
          .sort((a, b) => b.emails.length - a.emails.length);
      setSortedResults(initialResults);

      if (unresolvedDomains.length === 0 || useOfflineMode || !enableDeepResolution) {
          // If there are no unresolved domains, or deep mode is disabled, resolve remaining as Unknown
          if (unresolvedDomains.length > 0) {
              unresolvedDomains.forEach(domain => {
                  const emailsForDomain = domainMap.get(domain) || [];
                  if (!currentResultsMap.has('Unknown')) {
                      currentResultsMap.set('Unknown', []);
                  }
                  currentResultsMap.get('Unknown')?.push(...emailsForDomain);
                  currentAuditMap.set(domain, {
                      domain,
                      country: 'Unknown',
                      confidence: 0,
                      method: 'unknown',
                      evidence: 'Generic domain extension (.com/.net/.org) without deep crawling enabled',
                      flag: '🌐'
                  });
              });

              setDomainAuditMap(new Map(currentAuditMap));
              const finalOfflineResults: SortedGroup[] = Array.from(currentResultsMap.entries())
                  .map(([country, emails]) => ({ country, emails }))
                  .sort((a, b) => b.emails.length - a.emails.length);
              setSortedResults(finalOfflineResults);
          }
          showToast(`Offline sorting complete! Processed ${uniqueEmails.length} emails instantly.`);
          setIsProcessing(false);
          setStatusText('Idle');
          return;
      }

      // --- STEP 2: Deep Domain Resolution (Crawls website contact pages & queries multi-engine search) ---
      const BATCH_SIZE = 60;
      const totalUnresolved = unresolvedDomains.length;
      let latestPartialResults: SortedGroup[] = initialResults;
      let processedUnresolvedCount = 0;
      let lastCheckpointAt = 0;

      for (let i = 0; i < totalUnresolved; i += BATCH_SIZE) {
        if (controlRef.current.shouldStop) break;

        while (controlRef.current.isPaused) {
          await new Promise(resolve => setTimeout(resolve, 300));
          if (controlRef.current.shouldStop) break;
        }
        if (controlRef.current.shouldStop) break;

        const batch = unresolvedDomains.slice(i, i + BATCH_SIZE);
        processedUnresolvedCount = Math.min(i + BATCH_SIZE, totalUnresolved);
        setProgress({ current: processedUnresolvedCount, total: totalUnresolved });
        
        const sampleText = batch.slice(0, 3).join(', ') + (batch.length > 3 ? ` +${batch.length - 3} more` : '');
        setStatusText(`Turbo contact crawling (${processedUnresolvedCount.toLocaleString()}/${totalUnresolved.toLocaleString()}): ${sampleText}...`);
        
        const batchResults = new Map<string, string>();
        
        // Resolve remaining domains using deep website crawling and multi-engine search
        const identified = await processBatchWithRetry(() => 
          identifyCountriesForDomains(batch, { deepResolve: true })
        );
        
        if (identified) {
            identified.forEach(item => {
                currentAuditMap.set(item.domain.toLowerCase(), item);
                if (item.country && item.country !== 'Unknown') {
                    batchResults.set(item.domain.toLowerCase(), item.country);
                }
            });
        }
        
        // Fill in 'Unknown' or any identified country
        batch.forEach(domain => {
            const country = batchResults.get(domain) || 'Unknown';
            const emailsForDomain = domainMap.get(domain) || [];
            if (!currentResultsMap.has(country)) {
                currentResultsMap.set(country, []);
            }
            currentResultsMap.get(country)?.push(...emailsForDomain);

            if (!currentAuditMap.has(domain)) {
                currentAuditMap.set(domain, {
                    domain,
                    country,
                    confidence: country === 'Unknown' ? 0 : 80,
                    method: country === 'Unknown' ? 'unknown' : 'search_engine',
                    evidence: country === 'Unknown' ? 'No public address or headquarters found' : 'Resolved',
                    flag: getCountryFlag(country)
                });
            }
        });

        setDomainAuditMap(new Map(currentAuditMap));

        latestPartialResults = Array.from(currentResultsMap.entries())
            .map(([country, emails]) => ({ country, emails }))
            .sort((a, b) => b.emails.length - a.emails.length);

        setSortedResults(latestPartialResults);

        const now = Date.now();
        if (now - lastCheckpointAt >= 4000) {
          lastCheckpointAt = now;
          saveSessionCheckpoint({
            tab: 'country-sorter',
            title: `Country Sorter (${uniqueEmails.length.toLocaleString()} leads)`,
            sourceName: tempFilename || 'Uploaded Leads',
            totalItems: totalUnresolved,
            processedCount: processedUnresolvedCount,
            percent: Math.round((processedUnresolvedCount / totalUnresolved) * 100),
            remainingItems: unresolvedDomains.slice(processedUnresolvedCount),
            processedResults: latestPartialResults,
            auditEvidence: Array.from(currentAuditMap.entries()),
            filterSummary: latestFilterSummary,
            tempFileId: tempFileId || undefined,
            tempFileOffset: processedUnresolvedCount,
            status: 'running'
          });
        }
      }

      if (controlRef.current.shouldStop) {
        showToast("Processing stopped by user. Progress saved in checkpoint.");
        saveSessionCheckpoint({
          tab: 'country-sorter',
          title: `Country Sorter (Paused: ${processedUnresolvedCount.toLocaleString()}/${totalUnresolved.toLocaleString()})`,
          sourceName: tempFilename || 'Uploaded Leads',
          totalItems: totalUnresolved,
          processedCount: processedUnresolvedCount,
          percent: Math.round((processedUnresolvedCount / totalUnresolved) * 100),
          remainingItems: unresolvedDomains.slice(processedUnresolvedCount),
          processedResults: latestPartialResults,
          auditEvidence: Array.from(currentAuditMap.entries()),
          filterSummary: latestFilterSummary,
          tempFileId: tempFileId || undefined,
          status: 'interrupted'
        });
        setCheckpointRefreshKey(prev => prev + 1);
      } else {
        const filterMsg = enableBusinessFilter && latestFilterSummary 
          ? ` (${latestFilterSummary.excludedEmails.length} non-business excluded)` 
          : '';
        showToast(`Sorting complete! Processed ${emailsToProcess.length.toLocaleString()} business emails.${filterMsg}`);

        // Clear checkpoint on successful completion
        clearSessionCheckpoint('country-sorter');
        setCheckpointRefreshKey(prev => prev + 1);

        // Auto-Download all categorized files as a ZIP archive if enabled
        if (autoDownloadZip) {
          handleExportZip();
          setWasAutoDownloaded(true);
        } else {
          setWasAutoDownloaded(false);
        }
        setShowFinishModal(true);

        // Clean up cloud temp storage only if legacy tmp_ file (preserve persistent cfile_ files)
        if (tempFileId && tempFileId.startsWith('tmp_')) {
          deleteCloudTempFile(tempFileId);
          setTempFileId(null);
          setTempFilename(null);
        }
        await runPostProcessCloudCleanup({
          fileId: tempFileId,
          onCleared: () => { setTempFileId(null); setTempFilename(null); }
        });
      }

    } catch (error: any) {
      showToast("An error occurred. Check console.");
      console.error(error);
    } finally {
      setIsProcessing(false);
      setIsPaused(false);
      setProgress(null);
      setStatusText('Idle');
      controlRef.current.shouldStop = false;
      controlRef.current.isPaused = false;
    }
  };

  const visibleExcludedEmails = useMemo(() => {
    if (!filterSummary || !filterSummary.excludedEmails) return [];
    let list = filterSummary.excludedEmails;
    if (excludedCategoryFilter !== 'all') {
      list = list.filter(e => e.category === excludedCategoryFilter);
    }
    if (unwantedSearchQuery.trim()) {
      const q = unwantedSearchQuery.toLowerCase().trim();
      list = list.filter(e =>
        e.email.toLowerCase().includes(q) ||
        (e.reason && e.reason.toLowerCase().includes(q)) ||
        (e.matchedRule && e.matchedRule.toLowerCase().includes(q)) ||
        e.category.toLowerCase().includes(q)
      );
    }
    return list;
  }, [filterSummary, excludedCategoryFilter, unwantedSearchQuery]);

  const auditItems: CountryResolutionItem[] = Array.from(domainAuditMap.values());
  const filteredAuditList: CountryResolutionItem[] = auditItems.filter((item: CountryResolutionItem) => {
    if (selectedCountryAudit !== 'all' && item.country !== selectedCountryAudit) {
      return false;
    }
    if (!auditSearchQuery.trim()) return true;
    const q = auditSearchQuery.toLowerCase();
    return (
      item.domain.toLowerCase().includes(q) ||
      item.country.toLowerCase().includes(q) ||
      Boolean(item.evidence && item.evidence.toLowerCase().includes(q)) ||
      Boolean(item.method && item.method.toLowerCase().includes(q))
    );
  });

  const itemsToUploadToCloudDb = useMemo(() => {
    if (sortedResults.length > 0) {
      return sortedResults.flatMap(g => g.emails.map(e => ({
        email: e,
        country: g.country,
        sourceUrl: `https://${e.split('@')[1] || ''}`
      })));
    }
    const raw = (largeFileMode && rawFileContent.current ? rawFileContent.current : inputText);
    const emails = raw.split(/[\s,;]+/).map(e => e.trim()).filter(e => e.includes('@'));
    return Array.from(new Set(emails)).map(e => ({ email: e }));
  }, [sortedResults, inputText, largeFileMode]);

  const handleLoadLeadsFromCloudDb = (leads: ServerLead[], emails: string[]) => {
    if (emails.length > 0) {
      setInputText(emails.join('\n'));
      setLargeFileMode(false);
      rawFileContent.current = null;
      showToast(`Loaded ${emails.length.toLocaleString()} emails from Cloud Database into Country Sorter!`);
    }
  };

  const handleRunServerCountrySort = async () => {
    if (!currentUser) {
      if (onOpenAuth) onOpenAuth();
      else showToast('Please sign in to run tasks on the server engine.');
      return;
    }
    const raw = (largeFileMode && rawFileContent.current ? rawFileContent.current : inputText);
    const emails = Array.from(new Set(raw.split(/[\s,;]+/).map(e => e.trim()).filter(e => e.includes('@'))));
    if (emails.length === 0) {
      showToast('Enter emails in Country Sorter or load them from Cloud DB first.');
      return;
    }
    try {
      await serverApi.startJob({
        type: 'country_sort',
        title: `Country Sorter (${emails.length.toLocaleString()} emails)`,
        config: {
          emails,
          cleanBusiness: enableBusinessFilter
        }
      });
      showToast('Country Sorting task started on server in background! Running internally without lag.');
      if (onNavigateToServerJobs) {
        onNavigateToServerJobs();
      }
    } catch (err: any) {
      showToast(`Server job error: ${err.message}`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Cloud Database Integration Bar */}
      <CloudDbActionBar
        tabName="Country Sorter"
        sourceTag="Country Sorter Leads"
        items={itemsToUploadToCloudDb}
        currentUser={currentUser}
        showToast={showToast}
        onOpenAuth={onOpenAuth}
        onLoadFromDb={handleLoadLeadsFromCloudDb}
        onRunServerJob={handleRunServerCountrySort}
        serverJobLabel="Run Sorter on Server Engine"
      />

      {/* Central Cloud File Hub (Shared Across All Tabs) */}
      <CloudFileHubBar
        currentTabName="Country Sorter"
        sourceTabId="country-sorter"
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
        tab="country-sorter"
        tabLabel="Country Sorter"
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
        totalItemsCount={sortedResults.reduce((acc, g) => acc + g.emails.length, 0)}
        categoryLabel="Country Categories"
        isProcessing={isProcessing}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 h-full">
        {/* LEFT PANEL */}
        <div className="lg:col-span-4 flex flex-col h-full space-y-4">
        <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl shadow-2xl p-6 flex-grow flex flex-col">
          <h2 className="text-2xl font-bold text-white mb-2">Input Emails</h2>

          {/* Business Relevance Filter Master Toggle */}
          <div className="mb-4 p-3 bg-blue-950/40 border border-blue-800/60 rounded-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon className="w-5 h-5 text-blue-400" />
                <span className="text-sm font-semibold text-white">Business Relevance Filter</span>
              </div>
              <ToggleSwitch 
                label="" 
                enabled={enableBusinessFilter} 
                onChange={setEnableBusinessFilter} 
                disabled={isProcessing}
              />
            </div>
            <p className="text-gray-300 text-xs mt-1.5 leading-relaxed">
              Strips out non-business addresses (<span className="text-blue-400 font-medium">Public Webmail</span>, <span className="text-yellow-400 font-medium">Bank</span>, <span className="text-emerald-400 font-medium">Gov</span>, <span className="text-indigo-400 font-medium">Edu</span>, <span className="text-pink-400 font-medium">News</span>, <span className="text-red-400 font-medium">Webmaster/Bots</span>) so only genuine commercial leads are sorted.
            </p>

            <div className="mt-2.5 pt-2 border-t border-blue-900/40 flex items-center justify-between">
              <label className="flex items-center gap-2 text-xs text-blue-200 cursor-pointer font-medium hover:text-white">
                <input 
                  type="checkbox" 
                  checked={Boolean(filterOptions.filterPublicWebmail)} 
                  onChange={(e) => setFilterOptions({...filterOptions, filterPublicWebmail: e.target.checked})}
                  disabled={!enableBusinessFilter || isProcessing}
                  className="rounded bg-gray-800 border-blue-700 text-blue-500 focus:ring-0 w-3.5 h-3.5"
                />
                <span>Remove all public emails (@gmail.co, @gmail.fr, ending with .fr, .anything)</span>
              </label>
              <span className={`text-[10px] px-2 py-0.5 rounded font-mono border ${
                enableBusinessFilter && filterOptions.filterPublicWebmail 
                  ? 'bg-blue-950 text-blue-300 border-blue-700' 
                  : 'bg-gray-800 text-gray-500 border-gray-700'
              }`}>
                {enableBusinessFilter && filterOptions.filterPublicWebmail ? 'Active' : 'Disabled'}
              </span>
            </div>

            {enableBusinessFilter && (
              <div className="mt-2.5 pt-2 border-t border-blue-900/60">
                <button
                  type="button"
                  onClick={() => setShowFilterSettings(!showFilterSettings)}
                  className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1 font-medium transition-colors"
                >
                  <FunnelIcon className="w-3.5 h-3.5" />
                  {showFilterSettings ? "Hide Filter Options" : "Customize Excluded Categories"}
                </button>

                {showFilterSettings && (
                  <div className="mt-2.5 space-y-2 bg-gray-900/80 p-2.5 rounded border border-gray-700 text-xs">
                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>🏦</span> Exclude Banks & Financial
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterBank} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterBank: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>

                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>🏛️</span> Exclude Government & Military (.gov)
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterGovernment} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterGovernment: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>

                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>🎓</span> Exclude Education (.edu, .ac)
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterEducation} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterEducation: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>

                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>📰</span> Exclude News & Media (Reuters, CNN, etc.)
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterNews} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterNews: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>

                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>🤖</span> Exclude Webmasters, Noreply & Bots
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterWebmasterBot} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterWebmasterBot: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>

                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>🌐</span> Exclude Consumer Webmails (all @gmail.co, @gmail.fr, ending with .fr, .anything)
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterPublicWebmail} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterPublicWebmail: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>

                    <label className="flex items-center justify-between text-gray-300 cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <span>🔢</span> Exclude URL-Encoded (%20), Trace Logs (.hmail), UUIDs, Ticketing & QQ/Sohu Handles
                      </span>
                      <input 
                        type="checkbox" 
                        checked={filterOptions.filterComputerGenerated} 
                        onChange={(e) => setFilterOptions({...filterOptions, filterComputerGenerated: e.target.checked})}
                        className="rounded bg-gray-800 border-gray-700 text-blue-600 focus:ring-0"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
          
          <div className="mb-4 p-3.5 bg-gradient-to-br from-indigo-950/50 to-blue-950/30 border border-indigo-700/60 rounded-xl shadow-inner">
               <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                     <div className="w-7 h-7 rounded-lg bg-indigo-600/30 border border-indigo-500/40 flex items-center justify-center">
                        <GlobeAltIcon className="w-4 h-4 text-indigo-300" />
                     </div>
                     <div>
                        <span className="text-sm font-semibold text-white block">Deep Country Classifier</span>
                        <span className="text-[11px] text-indigo-300">For .com & generic extensions</span>
                     </div>
                  </div>
                  <ToggleSwitch 
                     label="" 
                     enabled={enableDeepResolution} 
                     onChange={setEnableDeepResolution} 
                     disabled={isProcessing}
                  />
               </div>
               <p className="text-gray-300 text-xs mt-2.5 leading-relaxed">
                  {enableDeepResolution 
                     ? "Active: Crawls live website contact & impressum pages, parses Schema.org addresses & phone codes, and grounds on search engine headquarters snippets." 
                     : "Fast mode: Restricted to ccTLD extensions (.de, .fr, .uk) and built-in enterprise database only."}
               </p>
          </div>
          
          <textarea
            value={inputText}
            onChange={handleTextChange}
            placeholder="alice@company.fr&#10;bob@startup.io&#10;charlie@enterprise.com&#10;webmaster@test.com (will be filtered)&#10;info@cityhall.gov (will be filtered)"
            className={`flex-grow w-full p-4 bg-gray-900/50 border border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none text-sm font-mono text-gray-300 custom-scrollbar mb-4 ${largeFileMode ? 'opacity-70' : ''}`}
            disabled={isProcessing || largeFileMode}
            readOnly={largeFileMode}
          />
          
          <div className="flex gap-3">
             {isProcessing ? (
                 <>
                    <button
                        onClick={handlePauseToggle}
                        className={`px-4 py-2 rounded-lg text-sm font-bold transition-all flex-1 shadow-lg flex items-center justify-center border ${
                            isPaused 
                            ? 'bg-green-600 hover:bg-green-700 text-white border-green-500' 
                            : 'bg-yellow-600 hover:bg-yellow-700 text-white border-yellow-500'
                        }`}
                    >
                        {isPaused ? <><PlayIcon className="w-4 h-4 mr-2" /> Resume</> : <><PauseIcon className="w-4 h-4 mr-2" /> Pause</>}
                    </button>
                    <button
                        onClick={handleStop}
                        className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-bold transition-all flex-1 shadow-lg flex items-center justify-center border border-red-500"
                    >
                        <StopIcon className="w-4 h-4 mr-2" /> Stop
                    </button>
                 </>
             ) : (
                 <>
                    <button 
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-sm font-medium transition-colors flex items-center justify-center flex-1 border border-gray-600"
                    >
                    <DocumentArrowUpIcon className="w-4 h-4 mr-2" /> Load List
                    </button>
                    <input type="file" ref={fileInputRef} onChange={handleFileChange} accept=".txt,.csv,.xlsx,.xls" className="hidden" />

                    <button 
                        onClick={() => folderInputRef.current?.click()}
                        className="px-3 py-2 bg-teal-700 hover:bg-teal-600 text-white rounded-lg text-xs font-medium transition-colors flex items-center justify-center flex-1 border border-teal-600 shadow-sm"
                        title="Select an entire folder to extract all emails under all its files"
                    >
                    <FolderOpenIcon className="w-4 h-4 mr-1.5" /> Load Folder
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
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold transition-all flex-1 shadow-lg shadow-blue-900/20 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                    Start Sorting
                    </button>
                 </>
             )}
          </div>
          
          {isProcessing && progress && (
            <div className={`mt-4 bg-gray-700/30 rounded-lg p-3 border border-gray-700 transition-opacity ${isPaused ? 'opacity-70' : 'opacity-100'}`}>
               <div className="flex justify-between text-xs text-blue-300 mb-1">
                 <span>{isPaused ? 'Paused' : statusText}</span>
                 <span>{Math.round((progress.current / progress.total) * 100)}%</span>
               </div>
               <div className="w-full bg-gray-700 rounded-full h-2">
                 <div 
                    className={`h-2 rounded-full transition-all duration-500 ${isPaused ? 'bg-yellow-500' : 'bg-blue-500'}`}
                    style={{ width: `${(progress.current / progress.total) * 100}%` }}
                 ></div>
               </div>
            </div>
          )}
        </div>
      </div>

      {/* RIGHT PANEL: RESULTS */}
      <div className="lg:col-span-8 flex flex-col h-full">
         <div className="bg-gray-800/40 backdrop-blur-md border border-gray-700 rounded-xl shadow-2xl flex flex-col h-[80vh]">
            {/* Top Navigation & Mode Switcher Bar */}
            <div className="p-4 border-b border-gray-700/50 bg-gray-800/50 flex flex-wrap justify-between items-center gap-3">
               <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setResultsActiveTab('clean')}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                      resultsActiveTab === 'clean'
                        ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/20 border border-blue-400/50'
                        : 'bg-gray-800/90 text-gray-300 hover:text-white border border-gray-700'
                    }`}
                  >
                    <CheckIcon className="w-4 h-4 text-emerald-400" />
                    <span>Clean Business Leads</span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-blue-900/60 text-blue-200 border border-blue-700/60">
                      {sortedResults.reduce((acc, g) => acc + g.emails.length, 0).toLocaleString()}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResultsActiveTab('unwanted')}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition-all ${
                      resultsActiveTab === 'unwanted'
                        ? 'bg-rose-700 text-white shadow-lg shadow-rose-900/40 border border-rose-500/60'
                        : filterSummary && filterSummary.excludedEmails.length > 0
                          ? 'bg-rose-950/40 text-rose-300 hover:text-rose-100 border border-rose-800/60'
                          : 'bg-gray-800/90 text-gray-400 hover:text-gray-200 border border-gray-700'
                    }`}
                  >
                    <XCircleIcon className="w-4 h-4 text-rose-400" />
                    <span>Separated Unwanted Emails</span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono border ${
                      filterSummary && filterSummary.excludedEmails.length > 0
                        ? 'bg-rose-900/80 text-rose-200 border-rose-600/60'
                        : 'bg-gray-800 text-gray-400 border-gray-700'
                    }`}>
                      {filterSummary ? filterSummary.excludedEmails.length.toLocaleString() : 0}
                    </span>
                  </button>
               </div>
               
               {/* Contextual Action Buttons */}
               <div className="flex items-center gap-2 flex-wrap">
                 {resultsActiveTab === 'clean' ? (
                   <>
                     {domainAuditMap.size > 0 && (
                       <button
                         onClick={() => {
                           setSelectedCountryAudit('all');
                           setShowAuditModal(true);
                         }}
                         className="flex items-center px-2.5 py-1.5 text-xs font-medium rounded-md bg-indigo-900/60 hover:bg-indigo-800 text-indigo-200 border border-indigo-700/60 transition shadow-sm"
                         title="View exact evidence and contact page scrapes for each domain"
                       >
                         <MagnifyingGlassIcon className="w-3.5 h-3.5 mr-1 text-indigo-400" />
                         Audit ({domainAuditMap.size})
                       </button>
                     )}

                     {sortedResults.length > 0 && (
                       <>
                         <button
                           onClick={handleCopyCleanEmails}
                           className="flex items-center px-2.5 py-1.5 text-xs font-medium rounded-md bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-600 transition"
                           title="Copy all clean business emails to clipboard"
                         >
                           <ClipboardIcon className="w-3.5 h-3.5 mr-1 text-gray-400" />
                           Copy Clean
                         </button>

                         <button
                           onClick={handleExportCleanAllTxt}
                           className="flex items-center px-2.5 py-1.5 text-xs font-medium rounded-md bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-600 transition"
                           title="Download all clean business emails as .txt"
                         >
                           <ArrowDownTrayIcon className="w-3.5 h-3.5 mr-1 text-gray-400" />
                           Clean (.txt)
                         </button>

                         <button 
                           onClick={handleExportZip}
                           className="flex items-center px-3 py-1.5 text-xs font-bold uppercase tracking-wider rounded-md bg-emerald-700 hover:bg-emerald-600 text-white transition shadow-lg border border-emerald-500/50"
                           title="Download full package: Clean emails sorted by country + separated unwanted list"
                         >
                           <FolderOpenIcon className="w-3.5 h-3.5 mr-1" />
                           Export All (ZIP)
                         </button>
                       </>
                     )}
                   </>
                 ) : (
                   /* Unwanted Tab Actions */
                   <>
                     {filterSummary && filterSummary.excludedEmails.length > 0 && (
                       <>
                         <button
                           onClick={handleCopyUnwantedEmails}
                           className="flex items-center px-2.5 py-1.5 text-xs font-medium rounded-md bg-rose-950/80 hover:bg-rose-900 text-rose-200 border border-rose-800/80 transition shadow-sm"
                           title="Copy all separated unwanted emails to clipboard"
                         >
                           <ClipboardIcon className="w-3.5 h-3.5 mr-1 text-rose-400" />
                           Copy All Unwanted
                         </button>

                         <button
                           onClick={handleExportExcludedTxt}
                           className="flex items-center px-2.5 py-1.5 text-xs font-medium rounded-md bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-600 transition"
                           title="Export separated unwanted list with categories and reasons"
                         >
                           <ArrowDownTrayIcon className="w-3.5 h-3.5 mr-1 text-rose-400" />
                           Export Unwanted (.txt)
                         </button>
                       </>
                     )}
                   </>
                 )}
               </div>
            </div>

            {/* TAB 1: CLEAN BUSINESS LEADS VIEW */}
            {resultsActiveTab === 'clean' && (
              <>
                {/* Filter Summary Banner */}
                {filterSummary && (
                  <div className="bg-gray-900/70 border-b border-gray-700/60 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-emerald-400 font-semibold flex items-center gap-1">
                        <CheckIcon className="w-3.5 h-3.5" /> {filterSummary.counts.business.toLocaleString()} Clean Business Retained
                      </span>
                      <span className="text-gray-500">|</span>
                      <span className="text-rose-400 font-medium">
                        {filterSummary.excludedEmails.length.toLocaleString()} Unwanted Separated:
                      </span>
                      <div className="flex flex-wrap gap-1.5 items-center">
                        {filterSummary.counts.computer_generated > 0 && (
                          <span className="px-1.5 py-0.5 bg-rose-950/60 text-rose-300 border border-rose-800/60 rounded">
                            🔢 {filterSummary.counts.computer_generated} Hashes/Numbers
                          </span>
                        )}
                        {filterSummary.counts.webmaster_bot > 0 && (
                          <span className="px-1.5 py-0.5 bg-red-950/60 text-red-300 border border-red-800/60 rounded">
                            🤖 {filterSummary.counts.webmaster_bot} Bot/Noreply
                          </span>
                        )}
                        {filterSummary.counts.government > 0 && (
                          <span className="px-1.5 py-0.5 bg-emerald-950/60 text-emerald-300 border border-emerald-800/60 rounded">
                            🏛️ {filterSummary.counts.government} Gov
                          </span>
                        )}
                        {filterSummary.counts.bank > 0 && (
                          <span className="px-1.5 py-0.5 bg-yellow-950/60 text-yellow-300 border border-yellow-800/60 rounded">
                            🏦 {filterSummary.counts.bank} Bank
                          </span>
                        )}
                        {filterSummary.counts.education > 0 && (
                          <span className="px-1.5 py-0.5 bg-indigo-950/60 text-indigo-300 border border-indigo-800/60 rounded">
                            🎓 {filterSummary.counts.education} Edu
                          </span>
                        )}
                        {filterSummary.counts.public_webmail > 0 && (
                          <span className="px-1.5 py-0.5 bg-blue-950/60 text-blue-300 border border-blue-800/60 rounded">
                            🌐 {filterSummary.counts.public_webmail} Public Webmail
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setResultsActiveTab('unwanted')}
                      className="text-rose-400 hover:text-rose-300 underline font-semibold flex items-center gap-1"
                    >
                      <span>View separated unwanted list →</span>
                    </button>
                  </div>
                )}

                {/* MULTI-CATEGORY SELECTION BAR FOR SORTED COUNTRIES */}
                {sortedResults.length > 0 && (
                  <div className="p-3 bg-gradient-to-r from-blue-950/80 via-slate-900 to-indigo-950/70 border-b border-blue-900/40 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-blue-300 flex items-center gap-1.5">
                          <Send className="w-3.5 h-3.5 text-blue-400" />
                          Country Categories to Send:
                        </span>
                        <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-blue-900/60 border border-blue-500/40 text-blue-200">
                          {selectedCountryCategories.length === sortedResults.length ? (
                            <span>⭐ All {sortedResults.length} Countries ({selectedCountryEmailsCount.toLocaleString()} leads)</span>
                          ) : selectedCountryCategories.length > 0 ? (
                            <span>{selectedCountryCategories.length} of {sortedResults.length} Countries ({selectedCountryEmailsCount.toLocaleString()} leads)</span>
                          ) : (
                            <span className="text-amber-300">⚠️ No categories selected</span>
                          )}
                        </span>

                        {/* Bulk Selection Buttons */}
                        <div className="flex items-center gap-1 text-xs">
                          <button
                            type="button"
                            onClick={handleSelectAllCountryCategories}
                            className="px-2 py-0.5 rounded bg-blue-900/50 hover:bg-blue-800 text-blue-300 hover:text-white border border-blue-700/50 font-medium transition text-[11px]"
                            title="Select all country categories"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={handleClearAllCountryCategories}
                            className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white border border-gray-700 font-medium transition text-[11px]"
                            title="Deselect all countries"
                          >
                            Clear All
                          </button>
                        </div>
                      </div>

                      {/* Primary Action Buttons for Selected Countries */}
                      <div className="flex items-center gap-2 flex-wrap">
                        {onSendToEmailSender && (
                          <button
                            type="button"
                            onClick={handleSendSelectedCountriesToCompose}
                            disabled={selectedCountryGroups.length === 0}
                            className="flex items-center px-3 py-1.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-xs font-bold transition shadow border border-blue-400/60"
                            title="Transfer leads from selected country categories directly to Email Sender"
                          >
                            <Send className="w-3.5 h-3.5 mr-1.5" />
                            <span>Send Selected to Compose ({selectedCountryEmailsCount.toLocaleString()})</span>
                          </button>
                        )}

                        {onNavigateTab && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleTransferSelectedCountriesToTab('mx-sorter')}
                              disabled={selectedCountryGroups.length === 0}
                              className="flex items-center px-2.5 py-1.5 bg-indigo-900/70 hover:bg-indigo-800 disabled:opacity-40 text-indigo-200 border border-indigo-600/50 rounded-lg text-xs font-bold transition shadow-sm"
                              title="Send selected categories to MX Mailer Sorter"
                            >
                              <span>To MX Sorter</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTransferSelectedCountriesToTab('validator')}
                              disabled={selectedCountryGroups.length === 0}
                              className="flex items-center px-2.5 py-1.5 bg-emerald-950/70 hover:bg-emerald-800 disabled:opacity-40 text-emerald-200 border border-emerald-600/50 rounded-lg text-xs font-bold transition shadow-sm"
                              title="Send selected categories to Email Validator"
                            >
                              <ShieldCheckIcon className="w-3.5 h-3.5 mr-1 text-emerald-400" />
                              <span>To Validator</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTransferSelectedCountriesToTab('batch-sorter')}
                              disabled={selectedCountryGroups.length === 0}
                              className="flex items-center px-2.5 py-1.5 bg-cyan-950/70 hover:bg-cyan-800 disabled:opacity-40 text-cyan-200 border border-cyan-600/50 rounded-lg text-xs font-bold transition shadow-sm"
                              title="Split & format selected categories into sized batch groups"
                            >
                              <span>To Batch Group</span>
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={handleExportSelectedCountriesTxt}
                          disabled={selectedCountryGroups.length === 0}
                          className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-300 hover:text-white rounded-lg text-xs font-medium border border-gray-700 transition"
                          title="Export selected country categories as .txt"
                        >
                          .TXT
                        </button>
                      </div>
                    </div>

                    {/* Country Category Pills with Remove / Toggle */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-blue-900/40">
                      <span className="text-[11px] text-gray-400 shrink-0 mr-1 font-medium">Countries:</span>
                      {sortedResults.map(group => {
                        const isSelected = selectedCountryCategories.includes(group.country);
                        return (
                          <div
                            key={group.country}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-semibold transition-all ${
                              isSelected
                                ? 'bg-blue-600/90 text-white border border-blue-400 shadow-sm'
                                : 'bg-gray-900/80 text-gray-400 hover:text-gray-200 border border-dashed border-gray-700'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleCountryCategory(group.country)}
                              className="flex items-center gap-1 text-left focus:outline-none"
                              title={isSelected ? `Click to deselect ${group.country}` : `Click to include ${group.country}`}
                            >
                              <span>{isSelected ? '✓' : '+'}</span>
                              <span>{getCountryFlag(group.country)}</span>
                              <span>{group.country}</span>
                              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${isSelected ? 'bg-blue-800 text-blue-200' : 'bg-gray-800 text-gray-400'}`}>
                                {group.emails.length.toLocaleString()}
                              </span>
                            </button>
                            {isSelected && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveCountryCategory(group.country);
                                }}
                                className="hover:bg-blue-700/80 rounded p-0.5 text-blue-200 hover:text-white transition ml-0.5 leading-none"
                                title={`Remove ${group.country} from send queue`}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Country Breakdown Cards Grid */}
                <div className="flex-grow overflow-y-auto p-4 custom-scrollbar space-y-4 bg-gray-900/20">
                   {isProcessing && (
                      <LiveProcessFeedBanner
                        title="Country Sorter Stream"
                        statusText={statusText}
                        isPaused={isPaused}
                        processed={progress?.current || 0}
                        total={progress?.total || 0}
                        progress={liveMetrics.progress}
                        ratePerSec={liveMetrics.ratePerSec}
                        etaSeconds={liveMetrics.etaSeconds}
                        liveFeed={liveFeed}
                        isPartialPreview={liveMetrics.isPartialPreview}
                        unitLabel="domains"
                      />
                   )}
                   {sortedResults.length === 0 && !isProcessing ? (
                      <div className="flex flex-col items-center justify-center h-full text-gray-500 opacity-60">
                         <ArrowPathIcon className="w-12 h-12 mb-3" />
                         <p className="text-sm">Enter emails and click 'Start Sorting' to organize clean business leads by country</p>
                      </div>
                   ) : sortedResults.length === 0 && isProcessing ? (
                      <div className="flex flex-col items-center justify-center py-10 text-gray-400">
                         <ArrowPathIcon className="w-8 h-8 mb-2 animate-spin text-blue-400" />
                         <p className="text-xs">Country cards will appear here live as domains resolve...</p>
                      </div>
                   ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                         {sortedResults.map((group) => {
                            const checkedGroupEmails = group.emails.filter(isCountryEmailChecked);
                            const visibleGroupEmails = group.emails.slice(0, 250);
                            return (
                            <div key={group.country} className="bg-gray-800/50 border border-gray-700 rounded-lg p-4 hover:border-gray-600 transition-colors animate-fade-in">
                               <div className="flex justify-between items-start mb-2.5 gap-2">
                                  <div className="flex items-center min-w-0">
                                     <span className="text-2xl mr-2.5 select-none" role="img" aria-label="flag">
                                        {getCountryFlag(group.country)}
                                     </span>
                                     <div className="min-w-0">
                                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                          <input
                                            type="checkbox"
                                            checked={selectedCountryCategories.includes(group.country)}
                                            onChange={() => handleToggleCountryCategory(group.country)}
                                            className="rounded border-gray-600 bg-gray-900 text-blue-500 focus:ring-0 w-3.5 h-3.5"
                                          />
                                          <h3 className="font-bold text-white text-sm flex items-center gap-1.5 truncate">
                                            {group.country}
                                          </h3>
                                        </label>
                                        <div className="text-[11px] text-gray-400">
                                          <span className="text-blue-300 font-semibold">{checkedGroupEmails.length.toLocaleString()}</span>/{group.emails.length.toLocaleString()} checked • {selectedCountryCategories.includes(group.country) ? '✓ In Queue' : 'Excluded'}
                                        </div>
                                     </div>
                                  </div>
                                  <div className="flex items-center gap-1 flex-wrap justify-end shrink-0">
                                     {domainAuditMap.size > 0 && (
                                       <button
                                         onClick={() => {
                                           setSelectedCountryAudit(group.country);
                                           setShowAuditModal(true);
                                         }}
                                         className="flex items-center gap-1 px-2 py-1 text-xs font-medium bg-gray-800 hover:bg-indigo-900/70 text-indigo-300 border border-gray-700 rounded transition-all"
                                         title={`Inspect evidence for ${group.country}`}
                                       >
                                         <MagnifyingGlassIcon className="w-3 h-3 text-indigo-400" /> Evidence
                                       </button>
                                     )}
                                     {onSendToEmailSender && (
                                       <button 
                                          onClick={() => {
                                            if (checkedGroupEmails.length === 0) {
                                              showToast(`No emails checked in ${group.country}.`);
                                              return;
                                            }
                                            const groupLeads: ExtractedEmail[] = [];
                                            checkedGroupEmails.forEach(email => {
                                              const parsed = extractEmailsFromText(email, group.country);
                                              if (parsed.length > 0) {
                                                groupLeads.push({
                                                  ...parsed[0],
                                                  sourceTool: 'Country Sorter',
                                                  feedGroup: group.country,
                                                });
                                              }
                                            });
                                            onSendToEmailSender(groupLeads, {
                                              label: `Country: ${group.country}`,
                                              sourceTool: 'Country Sorter',
                                            });
                                          }}
                                          disabled={checkedGroupEmails.length === 0}
                                          className="flex items-center gap-1 px-2 py-1 text-xs font-medium bg-blue-900/50 hover:bg-blue-600 disabled:opacity-40 text-blue-300 hover:text-white border border-blue-700/50 rounded transition-all"
                                          title={`Send ${checkedGroupEmails.length.toLocaleString()} checked ${group.country} leads directly to Email Sender`}
                                       >
                                          <Send className="w-3 h-3" /> Send ({checkedGroupEmails.length})
                                       </button>
                                     )}
                                     {onNavigateTab && (
                                       <>
                                         <button
                                           type="button"
                                           disabled={checkedGroupEmails.length === 0}
                                           onClick={() => {
                                             onNavigateTab('mx-sorter', checkedGroupEmails);
                                             showToast(`Moved ${checkedGroupEmails.length.toLocaleString()} ${group.country} leads to MX Sorter!`);
                                           }}
                                           className="px-1.5 py-1 text-xs font-semibold bg-gray-800 hover:bg-indigo-900/60 disabled:opacity-40 text-indigo-300 rounded border border-gray-700 transition"
                                           title={`Transfer checked ${group.country} leads to MX Sorter`}
                                         >
                                           MX
                                         </button>
                                         <button
                                           type="button"
                                           disabled={checkedGroupEmails.length === 0}
                                           onClick={() => {
                                             onNavigateTab('validator', checkedGroupEmails);
                                             showToast(`Moved ${checkedGroupEmails.length.toLocaleString()} ${group.country} leads to Email Validator!`);
                                           }}
                                           className="px-1.5 py-1 text-xs font-semibold bg-gray-800 hover:bg-emerald-900/60 disabled:opacity-40 text-emerald-300 rounded border border-gray-700 transition"
                                           title={`Transfer checked ${group.country} leads to Email Validator`}
                                         >
                                           Val
                                         </button>
                                         <button
                                           type="button"
                                           disabled={checkedGroupEmails.length === 0}
                                           onClick={() => {
                                             onNavigateTab('batch-sorter', checkedGroupEmails);
                                             showToast(`Moved ${checkedGroupEmails.length.toLocaleString()} ${group.country} leads to Batch Sorter & Grouper!`);
                                           }}
                                           className="px-1.5 py-1 text-xs font-semibold bg-gray-800 hover:bg-cyan-900/60 disabled:opacity-40 text-cyan-300 rounded border border-gray-700 transition"
                                           title={`Split & group checked ${group.country} leads`}
                                         >
                                           Group
                                         </button>
                                       </>
                                     )}
                                     <button 
                                        onClick={() => handleExportGroup({ ...group, emails: checkedGroupEmails.length > 0 ? checkedGroupEmails : group.emails })}
                                        className="flex items-center gap-1 px-2 py-1 text-xs font-medium bg-gray-700 hover:bg-blue-600 text-gray-300 hover:text-white rounded transition-all"
                                     >
                                        <DocumentArrowUpIcon className="w-3 h-3" /> Export
                                     </button>
                                  </div>
                               </div>

                               {/* Card-level Select All / Uncheck All */}
                               <div className="flex items-center justify-between text-[11px] mb-1.5 px-1">
                                  <span className="text-gray-400">
                                    Checked: <strong className="text-blue-300 font-mono">{checkedGroupEmails.length.toLocaleString()}</strong> / {group.emails.length.toLocaleString()}
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleSelectCountryGroupEmails(group.emails)}
                                      className="px-1.5 py-0.5 rounded bg-blue-900/40 hover:bg-blue-800 text-blue-300 border border-blue-700/40 text-[10px] font-semibold transition"
                                    >
                                      Select All
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleUncheckCountryGroupEmails(group.emails)}
                                      className="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white border border-gray-700 text-[10px] font-semibold transition"
                                    >
                                      Uncheck All
                                    </button>
                                  </div>
                               </div>

                               <div className="bg-gray-900/50 rounded p-2 max-h-48 overflow-y-auto custom-scrollbar">
                                  {visibleGroupEmails.map((email, idx) => {
                                     const isChecked = isCountryEmailChecked(email);
                                     return (
                                     <label key={`${email}-${idx}`} className="flex items-center gap-2 text-xs text-gray-300 font-mono py-0.5 border-b border-gray-800 last:border-0 cursor-pointer hover:bg-gray-800/40 px-1 rounded">
                                        <input
                                          type="checkbox"
                                          checked={isChecked}
                                          onChange={() => handleToggleCountryEmail(email)}
                                          className="rounded border-gray-600 bg-gray-900 text-blue-500 focus:ring-0 w-3 h-3 shrink-0"
                                        />
                                        <span className={`truncate ${!isChecked ? 'line-through text-gray-500' : ''}`}>{email}</span>
                                     </label>
                                     );
                                  })}
                                  {group.emails.length > 250 && (
                                    <div className="text-[10px] text-gray-500 text-center pt-1.5 font-mono">
                                      Showing first 250 of {group.emails.length.toLocaleString()} emails (Select All / Uncheck All controls the full group)
                                    </div>
                                  )}
                               </div>
                            </div>
                            );
                         })}
                      </div>
                   )}
                </div>
              </>
            )}

            {/* TAB 2: SEPARATED UNWANTED EMAILS VIEW (SEPARATED ENTIRELY) */}
            {resultsActiveTab === 'unwanted' && (
              <div className="flex-grow flex flex-col overflow-hidden bg-gray-900/30">
                {/* Header Information Banner */}
                <div className="p-4 bg-rose-950/40 border-b border-rose-900/40 space-y-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-rose-900/80 border border-rose-600/60 flex items-center justify-center text-rose-300">
                        <XCircleIcon className="w-5 h-5 text-rose-400" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                          Separated Unwanted & Non-Business Emails
                          <span className="px-2 py-0.5 rounded-full text-xs bg-rose-900/80 text-rose-200 border border-rose-700/60 font-mono">
                            {filterSummary ? filterSummary.excludedEmails.length.toLocaleString() : 0} Total Removed
                          </span>
                        </h3>
                        <p className="text-xs text-gray-400">
                          These emails were automatically detected, removed, and separated entirely so they never dilute your campaigns.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyUnwantedEmails}
                        disabled={!filterSummary || filterSummary.excludedEmails.length === 0}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-900/80 hover:bg-rose-800 disabled:opacity-40 text-rose-200 border border-rose-700 flex items-center gap-1.5 transition shadow"
                      >
                        <ClipboardIcon className="w-3.5 h-3.5" />
                        <span>Copy All ({filterSummary ? filterSummary.excludedEmails.length : 0})</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExportExcludedTxt}
                        disabled={!filterSummary || filterSummary.excludedEmails.length === 0}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-200 border border-gray-600 flex items-center gap-1.5 transition shadow"
                      >
                        <ArrowDownTrayIcon className="w-3.5 h-3.5" />
                        <span>Export Unwanted (.txt)</span>
                      </button>
                    </div>
                  </div>

                  {/* Summary Breakdown Badges */}
                  {filterSummary && (
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-rose-900/40">
                      <button
                        type="button"
                        onClick={() => setExcludedCategoryFilter('all')}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                          excludedCategoryFilter === 'all'
                            ? 'bg-rose-600 text-white shadow border border-rose-400'
                            : 'bg-gray-800/80 text-gray-300 hover:text-white border border-gray-700'
                        }`}
                      >
                        All Categories ({filterSummary.excludedEmails.length})
                      </button>

                      {filterSummary.counts.computer_generated > 0 && (
                        <button
                          type="button"
                          onClick={() => setExcludedCategoryFilter('computer_generated')}
                          className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 transition ${
                            excludedCategoryFilter === 'computer_generated'
                              ? 'bg-rose-600 text-white border border-rose-400 shadow'
                              : 'bg-rose-950/60 text-rose-300 border border-rose-800/60 hover:bg-rose-900/60'
                          }`}
                        >
                          <span>🔢 Hashes / Excess Numbers:</span>
                          <span className="font-mono font-bold">{filterSummary.counts.computer_generated}</span>
                        </button>
                      )}

                      {filterSummary.counts.webmaster_bot > 0 && (
                        <button
                          type="button"
                          onClick={() => setExcludedCategoryFilter('webmaster_bot')}
                          className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 transition ${
                            excludedCategoryFilter === 'webmaster_bot'
                              ? 'bg-red-600 text-white border border-red-400 shadow'
                              : 'bg-red-950/60 text-red-300 border border-red-800/60 hover:bg-red-900/60'
                          }`}
                        >
                          <span>🤖 Bot & Noreply:</span>
                          <span className="font-mono font-bold">{filterSummary.counts.webmaster_bot}</span>
                        </button>
                      )}

                      {filterSummary.counts.government > 0 && (
                        <button
                          type="button"
                          onClick={() => setExcludedCategoryFilter('government')}
                          className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 transition ${
                            excludedCategoryFilter === 'government'
                              ? 'bg-emerald-600 text-white border border-emerald-400 shadow'
                              : 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60 hover:bg-emerald-900/60'
                          }`}
                        >
                          <span>🏛️ Government (.gov):</span>
                          <span className="font-mono font-bold">{filterSummary.counts.government}</span>
                        </button>
                      )}

                      {filterSummary.counts.bank > 0 && (
                        <button
                          type="button"
                          onClick={() => setExcludedCategoryFilter('bank')}
                          className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 transition ${
                            excludedCategoryFilter === 'bank'
                              ? 'bg-yellow-600 text-white border border-yellow-400 shadow'
                              : 'bg-yellow-950/60 text-yellow-300 border border-yellow-800/60 hover:bg-yellow-900/60'
                          }`}
                        >
                          <span>🏦 Banks & Financial:</span>
                          <span className="font-mono font-bold">{filterSummary.counts.bank}</span>
                        </button>
                      )}

                      {filterSummary.counts.education > 0 && (
                        <button
                          type="button"
                          onClick={() => setExcludedCategoryFilter('education')}
                          className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 transition ${
                            excludedCategoryFilter === 'education'
                              ? 'bg-indigo-600 text-white border border-indigo-400 shadow'
                              : 'bg-indigo-950/60 text-indigo-300 border border-indigo-800/60 hover:bg-indigo-900/60'
                          }`}
                        >
                          <span>🎓 Education (.edu):</span>
                          <span className="font-mono font-bold">{filterSummary.counts.education}</span>
                        </button>
                      )}

                      {filterSummary.counts.public_webmail > 0 && (
                        <button
                          type="button"
                          onClick={() => setExcludedCategoryFilter('public_webmail')}
                          className={`px-2 py-1 rounded text-xs font-semibold flex items-center gap-1 transition ${
                            excludedCategoryFilter === 'public_webmail'
                              ? 'bg-blue-600 text-white border border-blue-400 shadow'
                              : 'bg-blue-950/60 text-blue-300 border border-blue-800/60 hover:bg-blue-900/60'
                          }`}
                        >
                          <span>🌐 Public Webmail:</span>
                          <span className="font-mono font-bold">{filterSummary.counts.public_webmail}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Search Bar */}
                  <div className="pt-1">
                    <input
                      type="text"
                      value={unwantedSearchQuery}
                      onChange={(e) => setUnwantedSearchQuery(e.target.value)}
                      placeholder="Search unwanted emails, reasons, or domains (e.g. noreply, 14d, gov.uk)..."
                      className="w-full px-3 py-1.5 bg-gray-900/90 border border-rose-900/60 rounded-lg text-xs text-white placeholder-gray-500 focus:outline-none focus:border-rose-500"
                    />
                  </div>
                </div>

                {/* List of Separated Unwanted Emails */}
                <div className="flex-grow overflow-y-auto p-4 custom-scrollbar space-y-2">
                  {visibleExcludedEmails.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-48 text-gray-500">
                      <CheckIcon className="w-10 h-10 mb-2 text-emerald-500/70" />
                      <p className="text-sm font-medium text-gray-400">
                        {filterSummary && filterSummary.excludedEmails.length > 0
                          ? "No unwanted emails match your current category/search filter."
                          : "No unwanted emails separated yet. Click 'Start Sorting' to scan."}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex justify-between items-center text-[11px] text-gray-400 px-1 font-medium">
                        <span>Showing {visibleExcludedEmails.length} separated records</span>
                        <span>Click an address or button to copy</span>
                      </div>
                      {visibleExcludedEmails.map((item, idx) => {
                        let catBg = 'bg-gray-800 text-gray-300 border-gray-700';
                        let catIcon = '⚠️';
                        if (item.category === 'computer_generated') {
                          catBg = 'bg-rose-950/80 text-rose-300 border-rose-800/80';
                          catIcon = '🔢';
                        } else if (item.category === 'webmaster_bot') {
                          catBg = 'bg-red-950/80 text-red-300 border-red-800/80';
                          catIcon = '🤖';
                        } else if (item.category === 'government') {
                          catBg = 'bg-emerald-950/80 text-emerald-300 border-emerald-800/80';
                          catIcon = '🏛️';
                        } else if (item.category === 'bank') {
                          catBg = 'bg-yellow-950/80 text-yellow-300 border-yellow-800/80';
                          catIcon = '🏦';
                        } else if (item.category === 'education') {
                          catBg = 'bg-indigo-950/80 text-indigo-300 border-indigo-800/80';
                          catIcon = '🎓';
                        } else if (item.category === 'public_webmail') {
                          catBg = 'bg-blue-950/80 text-blue-300 border-blue-800/80';
                          catIcon = '🌐';
                        }

                        return (
                          <div 
                            key={`${item.email}-${idx}`}
                            className="bg-gray-800/60 border border-gray-700/80 hover:border-gray-600 rounded-lg p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 transition"
                          >
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <span className="text-base shrink-0 select-none mt-0.5">{catIcon}</span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-xs font-bold text-rose-200 select-all truncate">
                                    {item.email}
                                  </span>
                                  <span className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded border ${catBg}`}>
                                    {item.junkSubType ? item.junkSubType.replace(/_/g, ' ') : item.category.replace(/_/g, ' ')}
                                  </span>
                                </div>
                                <p className="text-[11px] text-gray-400 mt-0.5 leading-snug">
                                  <span className="text-gray-500 font-medium">Reason: </span>
                                  <span className="text-gray-300">{item.reason || 'Non-business pattern match'}</span>
                                  {item.matchedRule && (
                                    <span className="text-gray-500 text-[10px] ml-1.5 font-mono">
                                      ({item.matchedRule})
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(item.email);
                                  showToast(`Copied ${item.email}`);
                                } catch {
                                  showToast("Failed to copy");
                                }
                              }}
                              className="px-2 py-1 text-[11px] rounded bg-gray-700/80 hover:bg-gray-600 text-gray-300 hover:text-white border border-gray-600 shrink-0 transition flex items-center gap-1"
                              title="Copy this email"
                            >
                              <ClipboardIcon className="w-3 h-3" />
                              <span>Copy</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
         </div>
      </div>
    </div>

      {/* EXCLUDED EMAILS AUDIT MODAL */}
      {showExcludedModal && filterSummary && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-gray-900 border border-gray-700 rounded-xl shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-gray-800 flex justify-between items-center bg-gray-850">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <XCircleIcon className="w-5 h-5 text-yellow-400" />
                  Excluded Non-Business Contacts ({filterSummary.excludedEmails.length})
                </h3>
                <p className="text-xs text-gray-400">
                  These emails were removed from country sorting to keep your lead lists purely commercial.
                </p>
              </div>
              <button 
                onClick={() => setShowExcludedModal(false)}
                className="text-gray-400 hover:text-white text-sm px-2 py-1 rounded bg-gray-800 hover:bg-gray-700"
              >
                ✕ Close
              </button>
            </div>

            {/* Category Filter Pills */}
            <div className="px-4 py-3 bg-gray-950/80 border-b border-gray-800 flex flex-wrap gap-2 text-xs">
              <button
                onClick={() => setExcludedCategoryFilter('all')}
                className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                  excludedCategoryFilter === 'all' 
                    ? 'bg-blue-600 text-white' 
                    : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                }`}
              >
                All ({filterSummary.excludedEmails.length})
              </button>

              {filterSummary.counts.bank > 0 && (
                <button
                  onClick={() => setExcludedCategoryFilter('bank')}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                    excludedCategoryFilter === 'bank' 
                      ? 'bg-yellow-600 text-white' 
                      : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  }`}
                >
                  🏦 Bank ({filterSummary.counts.bank})
                </button>
              )}

              {filterSummary.counts.government > 0 && (
                <button
                  onClick={() => setExcludedCategoryFilter('government')}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                    excludedCategoryFilter === 'government' 
                      ? 'bg-emerald-600 text-white' 
                      : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  }`}
                >
                  🏛️ Gov ({filterSummary.counts.government})
                </button>
              )}

              {filterSummary.counts.education > 0 && (
                <button
                  onClick={() => setExcludedCategoryFilter('education')}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                    excludedCategoryFilter === 'education' 
                      ? 'bg-indigo-600 text-white' 
                      : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  }`}
                >
                  🎓 Edu ({filterSummary.counts.education})
                </button>
              )}

              {filterSummary.counts.news > 0 && (
                <button
                  onClick={() => setExcludedCategoryFilter('news')}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                    excludedCategoryFilter === 'news' 
                      ? 'bg-pink-600 text-white' 
                      : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  }`}
                >
                  📰 News ({filterSummary.counts.news})
                </button>
              )}

              {filterSummary.counts.webmaster_bot > 0 && (
                <button
                  onClick={() => setExcludedCategoryFilter('webmaster_bot')}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                    excludedCategoryFilter === 'webmaster_bot' 
                      ? 'bg-red-600 text-white' 
                      : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                  }`}
                >
                  🤖 Webmaster/Bots ({filterSummary.counts.webmaster_bot})
                </button>
              )}

              {filterSummary.counts.computer_generated > 0 && (
                <button
                  onClick={() => setExcludedCategoryFilter('computer_generated')}
                  className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                    excludedCategoryFilter === 'computer_generated' 
                      ? 'bg-rose-600 text-white' 
                      : 'bg-gray-800 text-rose-300 hover:bg-gray-700'
                  }`}
                >
                  🔢 Hashes & Numbers ({filterSummary.counts.computer_generated})
                </button>
              )}
            </div>

            {/* List */}
            <div className="flex-grow overflow-y-auto p-4 custom-scrollbar space-y-2">
              {visibleExcludedEmails.length === 0 ? (
                <p className="text-center text-gray-500 py-8">No emails found in this category.</p>
              ) : (
                <div className="divide-y divide-gray-800">
                  {visibleExcludedEmails.map((item, idx) => (
                    <div key={`${item.email}-${idx}`} className="py-2.5 flex items-center justify-between text-xs font-mono">
                      <span className="text-gray-200 select-all">{item.email}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-gray-400 text-[11px]">{item.reason}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                          item.category === 'bank' ? 'bg-yellow-900/60 text-yellow-300' :
                          item.category === 'government' ? 'bg-emerald-900/60 text-emerald-300' :
                          item.category === 'education' ? 'bg-indigo-900/60 text-indigo-300' :
                          item.category === 'news' ? 'bg-pink-900/60 text-pink-300' :
                          'bg-red-900/60 text-red-300'
                        }`}>
                          {item.category.replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-gray-800 bg-gray-950 flex justify-between items-center">
              <span className="text-xs text-gray-400">
                Showing {visibleExcludedEmails.length} of {filterSummary.excludedEmails.length} items
              </span>
              <div className="flex gap-2">
                <button
                  onClick={handleExportExcludedTxt}
                  className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-medium flex items-center gap-1.5"
                >
                  <DocumentArrowUpIcon className="w-3.5 h-3.5" />
                  Download Excluded (.txt)
                </button>
                <button
                  onClick={() => setShowExcludedModal(false)}
                  className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded text-xs font-medium"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* COUNTRY DETECTION AUDIT & EVIDENCE MODAL */}
      {showAuditModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-gray-900 border border-indigo-700/60 rounded-xl shadow-2xl max-w-4xl w-full max-h-[88vh] flex flex-col overflow-hidden animate-fade-in">
            <div className="p-4 border-b border-gray-800 flex justify-between items-center bg-gray-850">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <GlobeAltIcon className="w-5 h-5 text-indigo-400" />
                  Country Detection & Evidence Audit
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-700 font-semibold">
                    {domainAuditMap.size} domains classified
                  </span>
                </h3>
                <p className="text-xs text-gray-400 mt-0.5">
                  Full intelligence trace: website /contact & impressum scrapes, phone dialing codes, Schema.org addresses, and search engine headquarters groundings.
                </p>
              </div>
              <button 
                onClick={() => setShowAuditModal(false)}
                className="text-gray-400 hover:text-white text-sm px-2.5 py-1 rounded bg-gray-800 hover:bg-gray-700 transition-colors"
              >
                ✕ Close
              </button>
            </div>

            {/* Filter and Search Bar */}
            <div className="p-3 bg-gray-950/80 border-b border-gray-800 flex flex-wrap gap-3 items-center justify-between">
              <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                <div className="relative w-full">
                  <MagnifyingGlassIcon className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search by domain, country, or evidence text..."
                    value={auditSearchQuery}
                    onChange={(e) => setAuditSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs text-gray-200 placeholder-gray-500 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {/* Country Filter Selector */}
              <div className="flex items-center gap-2">
                <label className="text-xs text-gray-400">Filter Location:</label>
                <select
                  value={selectedCountryAudit}
                  onChange={(e) => setSelectedCountryAudit(e.target.value)}
                  className="bg-gray-900 border border-gray-700 rounded px-2.5 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="all">All Countries ({domainAuditMap.size})</option>
                  {sortedResults.map(g => (
                    <option key={g.country} value={g.country}>
                      {getCountryFlag(g.country)} {g.country} ({g.emails.length})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Audit List */}
            <div className="flex-grow overflow-y-auto p-4 custom-scrollbar space-y-2.5 bg-gray-950/30">
              {filteredAuditList.length === 0 ? (
                <div className="text-center py-12 text-gray-500 text-xs">
                  No domain records match your filter criteria.
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredAuditList.map((item: CountryResolutionItem) => (
                    <div 
                      key={item.domain}
                      className="bg-gray-850/80 border border-gray-800 hover:border-gray-700 rounded-lg p-3 transition-colors flex flex-col md:flex-row md:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-[210px]">
                        <span className="text-2xl select-none" role="img" aria-label="flag">
                          {item.flag || getCountryFlag(item.country)}
                        </span>
                        <div>
                          <span className="font-mono text-xs font-bold text-white block select-all">
                            {item.domain}
                          </span>
                          <span className="text-xs text-indigo-300 font-medium">
                            {item.country}
                          </span>
                        </div>
                      </div>

                      <div className="flex-1 text-xs bg-gray-900/70 rounded p-2.5 border border-gray-800">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider ${
                            item.method === 'contact_page' ? 'bg-blue-950 text-blue-300 border border-blue-800/60' :
                            item.method === 'search_engine' ? 'bg-emerald-950 text-emerald-300 border border-emerald-800/60' :
                            item.method === 'cctld' ? 'bg-purple-950 text-purple-300 border border-purple-800/60' :
                            item.method === 'ai_grounded' ? 'bg-amber-950 text-amber-300 border border-amber-800/60' :
                            'bg-gray-800 text-gray-400 border border-gray-700'
                          }`}>
                            {item.method === 'contact_page' ? '🏢 Website Contact / Impressum' :
                             item.method === 'search_engine' ? '🔍 Search Engine Grounding' :
                             item.method === 'cctld' ? '🌐 ccTLD Extension' :
                             item.method === 'ai_grounded' ? '🤖 AI Headquarters Match' :
                             'Generic Domain'}
                          </span>
                          {item.confidence ? (
                            <span className="text-[11px] text-gray-400">
                              Confidence: <strong className="text-white">{item.confidence}%</strong>
                            </span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-gray-300 leading-relaxed font-mono">
                          {item.evidence || 'No detailed evidence record available.'}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-gray-800 bg-gray-950 flex justify-between items-center">
              <span className="text-xs text-gray-400">
                Showing {filteredAuditList.length} of {domainAuditMap.size} domains
              </span>
              <div className="flex gap-2">
                <button
                  onClick={handleExportAuditTxt}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded text-xs font-medium flex items-center gap-1.5 shadow-md"
                >
                  <DocumentArrowUpIcon className="w-3.5 h-3.5" />
                  Download Audit Report (.txt)
                </button>
                <button
                  onClick={() => setShowAuditModal(false)}
                  className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded text-xs font-medium"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Auto-Download Completion & Secret Vault Prompt Modal */}
      <AutoDownloadFinishModal
        isOpen={showFinishModal}
        onClose={() => setShowFinishModal(false)}
        title="Country Sorting"
        totalItems={sortedResults.reduce((acc, g) => acc + g.emails.length, 0)}
        categoriesCount={sortedResults.length}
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
          clearSessionCheckpoint('country-sorter');
        }}
        onDatabaseCleared={() => {
          setTempFileId(null);
          setTempFilename(null);
          clearSessionCheckpoint('country-sorter');
        }}
        showToast={showToast}
      />

      {/* Secret Cloud Vault Modal */}
      <SecretCloudVaultModal
        isOpen={showVaultModal}
        onClose={() => setShowVaultModal(false)}
        initialData={vaultInitialData}
        defaultVaultName={`Country_Sorted_${sortedResults.length}_Categories_${new Date().toISOString().slice(0, 10)}`}
        category="Country Sorter"
        itemCount={vaultItemCount}
        onDataLoaded={(data, vaultName) => {
          if (typeof data === 'object' && !Array.isArray(data)) {
            const groups: SortedGroup[] = Object.entries(data).map(([country, emails]) => ({
              country,
              emails: Array.isArray(emails) ? emails : [String(emails)]
            }));
            setSortedResults(groups);
            showToast(`Loaded "${vaultName}" from Secret Cloud Vault into Country Sorter!`);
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
            : 'Upload Email Leads Before Country Sorting?'
        }
        itemDescription={
          pendingPrompt?.kind === 'file'
            ? `${pendingPrompt.file.name} (${(pendingPrompt.file.size / 1024).toFixed(1)} KB)`
            : pendingPrompt?.kind === 'folder'
            ? `${pendingPrompt.files.length} files in selected folder`
            : 'Pasted lead list ready for country sorting'
        }
        uploadButtonLabel={pendingPrompt?.kind === 'run' ? 'Yes, Upload & Sort by Country' : 'Yes, Upload & Prepare'}
        localButtonLabel={pendingPrompt?.kind === 'run' ? 'No, Sort Without Saving to DB' : 'Load Locally Only (No DB Save)'}
        onConfirmUpload={async ({ clearPreviousDb }) => {
          const current = pendingPrompt;
          setPendingPrompt(null);
          if (!current) return;
          if (current.kind === 'file') {
            await executeFileUpload(current.file, true, clearPreviousDb);
          } else if (current.kind === 'folder') {
            await executeFolderLoad(current.files, true, clearPreviousDb);
          } else {
            await executeCountryRun({ uploadFirst: true, clearPreviousDb, ephemeral: false });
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
            await executeCountryRun({ uploadFirst: false, clearPreviousDb, ephemeral: true });
          }
        }}
      />
    </div>
  );
};

export default EmailSorter;
