import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Download as ArrowDownTrayIcon,
  RefreshCw as ArrowPathIcon,
  Check as CheckIcon,
  Clipboard as ClipboardIcon,
  Upload as DocumentArrowUpIcon,
  Eye as EyeIcon,
  FolderOpen as FolderOpenIcon,
  Search as MagnifyingGlassIcon,
  Send,
  Square as StopIcon,
  Trash2 as TrashIcon,
  X as XMarkIcon
} from 'lucide-react';
import type { ExtractedEmail } from '../types';
import { extractNormalizedEmailsFromText } from '../services/emailSanitizer';
import { CloudFileHubBar } from './CloudFileHubBar';
import { clearServerDatabase, type CloudFileRecord } from '../services/cloudFilesClient';
import { extractEmailsFromFile } from '../services/fileService';
import { extractEmailsFromFiles } from '../services/folderEmailParser';
import {
  getLeadStoragePreferences,
  runPostDownloadCloudCleanup,
  useLeadStoragePreferences
} from '../services/leadStoragePreferences';
import { downloadFromUrl } from '../services/browserDownload';

export type BatchSortMode =
  | 'alphabetical_asc'
  | 'alphabetical_desc'
  | 'domain_asc'
  | 'country_tld'
  | 'provider_grouped'
  | 'preserve_order';

interface BatchMeta {
  index: number;
  filename: string;
  groupLabel: string;
  count: number;
  sizeBytes: number;
  sizeFormatted: string;
  firstEmail: string;
  lastEmail: string;
}

interface BatchSortJobSummary {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'stopped' | 'failed';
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
  repairedCount?: number;
  duplicatesRemoved: number;
  filteredOut: number;
  uniqueCount: number;
  totalBatches: number;
  totalOutputBytes: number;
  totalOutputFormatted: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

interface BatchSorterExporterProps {
  showToast: (msg: string) => void;
  initialEmails?: string[];
  onSendToEmailSender?: (leads: ExtractedEmail[], meta?: { label?: string; sourceTool?: string }) => void;
}

const DELIMITER_PRESETS: { label: string; symbol: string; hint: string }[] = [
  { label: 'New Line', symbol: '\\n', hint: '1 per line' },
  { label: 'Comma', symbol: ',', hint: 'a@b.com,c@d.com' },
  { label: 'Comma + Space', symbol: ', ', hint: 'a@b.com, c@d.com' },
  { label: 'Semicolon', symbol: ';', hint: 'a@b.com;c@d.com' },
  { label: 'Pipe', symbol: '|', hint: 'a@b.com|c@d.com' },
  { label: 'Tab', symbol: '\\t', hint: 'TSV delimited' }
];

const GROUP_SIZE_PRESETS = [500, 1000, 5000, 10000, 50000, 100000];

const SORT_MODE_OPTIONS: { value: BatchSortMode; label: string; desc: string }[] = [
  { value: 'alphabetical_asc', label: 'Alphabetical (A → Z)', desc: 'Full ascending lexicographical sort across entire dataset' },
  { value: 'alphabetical_desc', label: 'Reverse Alphabetical (Z → A)', desc: 'Descending lexicographical sort' },
  { value: 'domain_asc', label: 'By Company Domain (A → Z)', desc: 'Keeps leads from the same company domain together' },
  { value: 'country_tld', label: 'Group by Country / TLD', desc: 'Splits batches cleanly by .uk, .de, .fr, .com, etc.' },
  { value: 'provider_grouped', label: 'Group by Provider Type', desc: 'Separates Corporate B2B, Webmail, Gov & Edu' },
  { value: 'preserve_order', label: 'Keep Input Order (Deduped)', desc: 'Preserves original order while removing every repeat' }
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${sizes[i]}`;
}

function unescapePreviewDelimiter(raw: string): string {
  if (!raw) return '\n';
  if (raw.trim().toLowerCase() === 'newline') return '\n';
  return raw.replace(/\\r\\n/g, '\r\n').replace(/\\n/g, '\n').replace(/\\t/g, '\t');
}

export const BatchSorterExporter: React.FC<BatchSorterExporterProps> = ({
  showToast,
  initialEmails = [],
  onSendToEmailSender
}) => {
  const [inputText, setInputText] = useState('');
  const [largeFileMode, setLargeFileMode] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [cloudFileId, setCloudFileId] = useState<string | null>(null);
  const [cloudFileName, setCloudFileName] = useState<string | null>(null);
  const rawBufferRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // Sorting, delimiter & grouping configuration
  const [delimiterSymbol, setDelimiterSymbol] = useState<string>('\\n');
  const [groupSizeInput, setGroupSizeInput] = useState<string>('1000');
  const [sortMode, setSortMode] = useState<BatchSortMode>('alphabetical_asc');
  const [fileExtension, setFileExtension] = useState<'txt' | 'csv'>('txt');
  const [filePrefix, setFilePrefix] = useState<string>('sorted_batch');
  const [deduplicate, setDeduplicate] = useState<boolean>(true);
  const [cleanBusinessOnly, setCleanBusinessOnly] = useState<boolean>(false);

  const { saveToCloud, autoClearAfterProcess, autoClearAfterDownload } = useLeadStoragePreferences();

  // Job & results state
  const [isReadingLocal, setIsReadingLocal] = useState(false);
  const [localStatusText, setLocalStatusText] = useState('');
  const [job, setJob] = useState<BatchSortJobSummary | null>(null);
  const [batches, setBatches] = useState<BatchMeta[]>([]);
  const [batchesTotal, setBatchesTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [batchSearch, setBatchSearch] = useState('');
  const [zipClearedNotice, setZipClearedNotice] = useState(false);
  const [excludedBatchIndices, setExcludedBatchIndices] = useState<Set<number>>(new Set());
  const [isSendingToSender, setIsSendingToSender] = useState(false);

  // Range ZIP export
  const [zipRangeStart, setZipRangeStart] = useState<string>('1');
  const [zipRangeEnd, setZipRangeEnd] = useState<string>('');

  // Preview Modal
  const [previewBatch, setPreviewBatch] = useState<{
    meta: BatchMeta;
    text: string;
    truncated: boolean;
  } | null>(null);
  const [copiedPreview, setCopiedPreview] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  const lastAppliedInitialEmailsRef = useRef<string[] | null>(null);

  useEffect(() => {
    setExcludedBatchIndices(new Set());
  }, [job?.id]);

  // Populate initial emails whenever routed from another sorter/validator tab
  useEffect(() => {
    if (!initialEmails || initialEmails.length === 0) return;
    if (lastAppliedInitialEmailsRef.current === initialEmails) return;
    lastAppliedInitialEmailsRef.current = initialEmails;

    setSelectedFile(null);
    setCloudFileId(null);
    setCloudFileName(null);
    setZipClearedNotice(false);

    const joined = initialEmails.join('\n');
    if (initialEmails.length > 1000) {
      rawBufferRef.current = joined;
      setLargeFileMode(true);
      setInputText(
        `[TRANSFERRED LIST: ${initialEmails.length.toLocaleString()} emails]\n` +
        `Preview:\n${initialEmails.slice(0, 8).join('\n')}\n` +
        `...plus ${(initialEmails.length - 8).toLocaleString()} more ready to sort & group.`
      );
    } else {
      rawBufferRef.current = null;
      setLargeFileMode(false);
      setInputText(joined);
    }
    showToast(`Loaded ${initialEmails.length.toLocaleString()} emails into Batch Sorter & Grouper.`);
  }, [initialEmails, showToast]);

  const fetchBatchesPage = useCallback(async (jobId: string, targetPage: number, search: string) => {
    try {
      const qs = new URLSearchParams({
        page: String(targetPage),
        limit: '50',
        search
      });
      const res = await fetch(`/api/batch-sort/${encodeURIComponent(jobId)}/batches?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.success) {
        setBatches(data.batches || []);
        setBatchesTotal(data.total || 0);
        setTotalPages(data.totalPages || 1);
      }
    } catch {}
  }, []);

  // Poll running job status until completion
  useEffect(() => {
    if (!job || (job.status !== 'running' && job.status !== 'queued')) return;

    let lastFetchedBatchCount = 0;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/batch-sort/${encodeURIComponent(job.id)}/status`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (data.success && data.job) {
          const nextJob: BatchSortJobSummary = data.job;
          setJob(nextJob);
          if (nextJob.status === 'running' && nextJob.totalBatches > lastFetchedBatchCount) {
            lastFetchedBatchCount = nextJob.totalBatches;
            void fetchBatchesPage(nextJob.id, 1, batchSearch);
          }
          if (nextJob.status !== 'running' && nextJob.status !== 'queued') {
            clearInterval(timer);
            setPage(1);
            setZipRangeStart('1');
            setZipRangeEnd(String(nextJob.totalBatches || ''));
            await fetchBatchesPage(nextJob.id, 1, batchSearch);
            window.dispatchEvent(new CustomEvent('smile-storage-updated'));
            if (nextJob.status === 'completed') {
              showToast(
                `Sorted ${nextJob.uniqueCount.toLocaleString()} unique emails into ${nextJob.totalBatches.toLocaleString()} groups (${nextJob.totalOutputFormatted}).`
              );
            }
          }
        }
      } catch {}
    }, 350);

    return () => clearInterval(timer);
  }, [job?.id, job?.status, batchSearch, fetchBatchesPage, showToast]);

  // Refetch batch list on pagination / search
  useEffect(() => {
    if (!job || job.status === 'running' || job.status === 'queued' || zipClearedNotice) return;
    const t = setTimeout(() => {
      void fetchBatchesPage(job.id, page, batchSearch);
    }, 150);
    return () => clearTimeout(t);
  }, [job?.id, job?.status, page, batchSearch, zipClearedNotice, fetchBatchesPage]);

  const handleSelectCloudFile = (cloudFile: CloudFileRecord) => {
    setSelectedFile(null);
    rawBufferRef.current = null;
    setCloudFileId(cloudFile.id);
    setCloudFileName(cloudFile.originalName);
    setLargeFileMode(true);
    setInputText(
      `[SHARED CLOUD FILE: ${cloudFile.originalName}]\n` +
      `Size: ${cloudFile.sizeFormatted} | Total Records: ${cloudFile.totalLines.toLocaleString()}\n\n` +
      `Preview:\n${cloudFile.previewLines.slice(0, 8).join('\n')}\n` +
      `...plus ${Math.max(0, cloudFile.totalLines - 8).toLocaleString()} more lines ready to sort & group.`
    );
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!file) return;

    setCloudFileId(null);
    setCloudFileName(null);
    setZipClearedNotice(false);

    const isExcel = /\.(xlsx|xls)$/i.test(file.name);
    if (!isExcel) {
      // Stream TXT / CSV / LOG directly via multipart upload to server (handles GB-scale without browser RAM!)
      setSelectedFile(file);
      rawBufferRef.current = null;
      setLargeFileMode(true);

      // Read small 4KB head snippet for visual confirmation without loading entire file
      let previewSnippet = '';
      try {
        const slice = await file.slice(0, 4096).text();
        previewSnippet = slice.split(/\r?\n/).slice(0, 8).join('\n');
      } catch {}

      setInputText(
        `[STREAMING FILE READY: ${file.name}]\n` +
        `File Size: ${formatBytes(file.size)} | Cloud Save: ${saveToCloud ? 'Enabled (Opt-In)' : 'OFF (Local Temp Only)'}\n\n` +
        (previewSnippet ? `Head Preview:\n${previewSnippet}\n\n` : '') +
        `Click "Sort, Format & Group" to process directly via server streaming engine.`
      );
      showToast(`Attached ${file.name} (${formatBytes(file.size)}) for streaming sort.`);
      return;
    }

    // Excel .xlsx / .xls fallback extraction
    setIsReadingLocal(true);
    setLocalStatusText(`Extracting emails from Excel file ${file.name}...`);
    try {
      const emails = await extractEmailsFromFile(file, {
        onProgress: (stats) => setLocalStatusText(`Reading ${file.name} (${stats.percent}%)...`)
      });
      if (emails.length === 0) {
        showToast('No emails found in selected Excel workbook.');
        return;
      }
      setSelectedFile(null);
      const joined = emails.join('\n');
      if (emails.length > 800) {
        rawBufferRef.current = joined;
        setLargeFileMode(true);
        setInputText(
          `[EXCEL EXTRACTED: ${file.name}]\n` +
          `Unique Emails Extracted: ${emails.length.toLocaleString()}\n\n` +
          `Preview:\n${emails.slice(0, 8).join('\n')}\n` +
          `...plus ${(emails.length - 8).toLocaleString()} more ready to sort & group.`
        );
      } else {
        rawBufferRef.current = null;
        setLargeFileMode(false);
        setInputText(joined);
      }
      showToast(`Extracted ${emails.length.toLocaleString()} emails from ${file.name}.`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to read Excel file.');
    } finally {
      setIsReadingLocal(false);
      setLocalStatusText('');
    }
  };

  const handleFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? (Array.from(e.target.files) as File[]) : [];
    if (folderInputRef.current) folderInputRef.current.value = '';
    if (files.length === 0) return;

    setCloudFileId(null);
    setCloudFileName(null);
    setSelectedFile(null);
    setZipClearedNotice(false);
    setIsReadingLocal(true);
    setLocalStatusText(`Scanning folder (${files.length} files)...`);
    try {
      const { emails, fileCount } = await extractEmailsFromFiles(files, (curr, total, name) => {
        setLocalStatusText(`Scanning ${curr}/${total}: ${name}`);
      });
      if (emails.length === 0) {
        showToast('No emails found in selected folder.');
        return;
      }
      const joined = emails.join('\n');
      if (emails.length > 800) {
        rawBufferRef.current = joined;
        setLargeFileMode(true);
        setInputText(
          `[FOLDER EXTRACTED: ${fileCount} files]\n` +
          `Emails Found: ${emails.length.toLocaleString()}\n\n` +
          `Preview:\n${emails.slice(0, 8).join('\n')}`
        );
      } else {
        rawBufferRef.current = null;
        setLargeFileMode(false);
        setInputText(joined);
      }
      showToast(`Loaded ${emails.length.toLocaleString()} emails from ${fileCount} folder files.`);
    } catch (err: any) {
      showToast(err?.message || 'Folder scan failed.');
    } finally {
      setIsReadingLocal(false);
      setLocalStatusText('');
    }
  };

  const handleStartBatchSort = async () => {
    const textPayload = largeFileMode && rawBufferRef.current ? rawBufferRef.current : (!largeFileMode ? inputText : '');
    if (!selectedFile && !cloudFileId && !textPayload.trim()) {
      showToast('Paste emails or load a file / folder first.');
      return;
    }

    const parsedSize = Math.max(1, Math.min(5000000, parseInt(groupSizeInput.replace(/,/g, ''), 10) || 1000));
    const prefs = getLeadStoragePreferences();

    // Clean up any prior batch job temp dir before starting a new one
    if (job?.id) {
      fetch(`/api/batch-sort/${encodeURIComponent(job.id)}`, { method: 'DELETE' }).catch(() => {});
    }

    setZipClearedNotice(false);
    setBatches([]);
    setBatchesTotal(0);
    setPreviewBatch(null);

    try {
      const fd = new FormData();
      if (selectedFile) {
        fd.append('file', selectedFile);
      } else if (cloudFileId) {
        fd.append('cloudFileId', cloudFileId);
      } else {
        fd.append('rawText', textPayload);
        fd.append('filename', 'pasted_emails.txt');
      }

      fd.append('groupSize', String(parsedSize));
      fd.append('delimiterSymbol', delimiterSymbol);
      fd.append('sortMode', sortMode);
      fd.append('fileExtension', fileExtension);
      fd.append('filePrefix', filePrefix.trim() || 'sorted_batch');
      fd.append('deduplicate', String(deduplicate));
      fd.append('cleanBusinessOnly', String(cleanBusinessOnly));
      fd.append('saveToCloud', String(prefs.saveToCloud));
      fd.append('autoClearAfterProcess', String(prefs.autoClearAfterProcess));
      fd.append('autoClearAfterDownload', String(prefs.autoClearAfterDownload));

      const res = await fetch('/api/batch-sort/start', {
        method: 'POST',
        body: fd
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.job) {
        throw new Error(data.error || `Failed to start sorter (${res.status})`);
      }

      const startedJob: BatchSortJobSummary = data.job;
      setJob(startedJob);
      setPage(1);

      if (startedJob.status === 'completed' || startedJob.status === 'stopped') {
        setZipRangeStart('1');
        setZipRangeEnd(String(startedJob.totalBatches || ''));
        await fetchBatchesPage(startedJob.id, 1, '');
        window.dispatchEvent(new CustomEvent('smile-storage-updated'));
        showToast(
          `Sorted ${startedJob.uniqueCount.toLocaleString()} unique emails into ${startedJob.totalBatches.toLocaleString()} sized groups (${startedJob.totalOutputFormatted}).`
        );
      }
    } catch (err: any) {
      showToast(err?.message || 'Batch sorting failed.');
    }
  };

  const handleStopJob = async () => {
    if (!job) return;
    await fetch(`/api/batch-sort/${encodeURIComponent(job.id)}/stop`, { method: 'POST' }).catch(() => {});
    showToast('Stopping batch sorter...');
  };

  const handleOpenPreview = async (meta: BatchMeta) => {
    if (!job) return;
    try {
      const res = await fetch(`/api/batch-sort/${encodeURIComponent(job.id)}/preview/${meta.index}`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Preview unavailable');
      }
      setPreviewBatch({
        meta: data.meta,
        text: data.previewText || '',
        truncated: !!data.truncated
      });
    } catch (err: any) {
      showToast(err?.message || 'Could not load batch preview.');
    }
  };

  const isBatchChecked = (idx: number) => !excludedBatchIndices.has(idx);

  const handleToggleBatch = (idx: number) => {
    setExcludedBatchIndices(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleSelectAllPageBatches = () => {
    setExcludedBatchIndices(prev => {
      const next = new Set(prev);
      for (const b of batches) next.delete(b.index);
      return next;
    });
  };

  const handleUncheckAllPageBatches = () => {
    setExcludedBatchIndices(prev => {
      const next = new Set(prev);
      for (const b of batches) next.add(b.index);
      return next;
    });
  };

  const checkedPageBatches = batches.filter(b => !excludedBatchIndices.has(b.index));
  const allPageBatchesChecked =
    batches.length > 0 && checkedPageBatches.length === batches.length;

  const handleSendBatchesToSender = async (targetBatches: BatchMeta[], customLabel?: string) => {
    if (!job || !onSendToEmailSender || isSendingToSender) return;
    if (targetBatches.length === 0) {
      showToast('Select at least one batch group to send.');
      return;
    }
    setIsSendingToSender(true);
    try {
      const allLeads: ExtractedEmail[] = [];
      const seen = new Set<string>();
      for (const b of targetBatches) {
        const res = await fetch(`/api/batch-sort/${encodeURIComponent(job.id)}/file/${b.index}`);
        if (!res.ok) continue;
        const text = await res.text();
        const extracted = extractNormalizedEmailsFromText(text).emails;
        const feedGroup = b.groupLabel && b.groupLabel !== 'All' && b.groupLabel !== 'Batch'
          ? b.groupLabel
          : b.filename;
        for (const email of extracted) {
          const lower = email.toLowerCase();
          if (seen.has(lower)) continue;
          seen.add(lower);
          const domain = lower.includes('@') ? lower.split('@')[1] : '';
          allLeads.push({
            email: lower,
            domain,
            sourceUrl: domain ? `https://${domain}` : '',
            companyName: domain ? domain.split('.')[0].toUpperCase() : 'Company Contact',
            country: 'N/A',
            isValid: true,
            sourceTool: 'Batch Sorter',
            feedGroup,
          });
        }
      }
      if (allLeads.length === 0) {
        showToast('No emails found in selected batch files.');
        return;
      }
      onSendToEmailSender(allLeads, {
        label: customLabel || `Batch Sorter (${targetBatches.length} group${targetBatches.length === 1 ? '' : 's'})`,
        sourceTool: 'Batch Sorter',
      });
    } catch (err: any) {
      showToast(err?.message || 'Failed to read selected batch files.');
    } finally {
      setIsSendingToSender(false);
    }
  };

  const handleDownloadSingleBatch = async (meta: BatchMeta) => {
    if (!job || downloadingKey || job.status === 'running' || job.status === 'queued') return;
    const key = `file_${meta.index}`;
    setDownloadingKey(key);
    try {
      const url = `/api/batch-sort/${encodeURIComponent(job.id)}/file/${meta.index}`;
      await downloadFromUrl(url, meta.filename, meta.sizeBytes);

      const prefs = getLeadStoragePreferences();
      if (prefs.autoClearAfterDownload) {
        if (job.totalBatches <= 1) {
          setTimeout(async () => {
            await fetch(`/api/batch-sort/${encodeURIComponent(job.id)}`, { method: 'DELETE' }).catch(() => {});
            await runPostDownloadCloudCleanup({
              onCleared: () => {
                setCloudFileId(null);
                setCloudFileName(null);
              }
            });
            setZipClearedNotice(true);
            window.dispatchEvent(new CustomEvent('smile-storage-updated'));
          }, 1500);
          showToast(`Downloaded ${meta.filename} (${meta.sizeFormatted}) — cleared saved/temp server data.`);
        } else {
          await runPostDownloadCloudCleanup({
            onCleared: () => {
              setCloudFileId(null);
              setCloudFileName(null);
            },
            showToast
          });
          showToast(`Downloaded ${meta.filename} (${meta.sizeFormatted}).`);
        }
      } else {
        showToast(`Downloaded ${meta.filename} (${meta.sizeFormatted}).`);
      }
    } catch (err: any) {
      showToast(err?.message || `Failed to download ${meta.filename}.`);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadZip = async (customRange?: { start: number; end: number }) => {
    if (!job || job.totalBatches === 0 || downloadingKey) return;
    if (job.status === 'running' || job.status === 'queued') {
      showToast('Please wait for sorting to finish before downloading the ZIP archive.');
      return;
    }
    const prefs = getLeadStoragePreferences();
    const normStart = customRange ? Math.max(1, Math.min(job.totalBatches, Math.min(customRange.start, customRange.end))) : 1;
    const normEnd = customRange ? Math.max(1, Math.min(job.totalBatches, Math.max(customRange.start, customRange.end))) : job.totalBatches;
    const isFullRange = !customRange || (normStart <= 1 && normEnd >= job.totalBatches);
    const clearAfter = prefs.autoClearAfterDownload && isFullRange;

    const qs = new URLSearchParams();
    if (customRange) {
      qs.set('start', String(normStart));
      qs.set('end', String(normEnd));
    }
    if (clearAfter) {
      qs.set('clearAfter', 'true');
    }

    const zipName = customRange && !isFullRange
      ? `${job.filePrefix}_Groups_${normStart}_to_${normEnd}.zip`
      : `${job.filePrefix}_${job.totalBatches}_Groups.zip`;
    const url = `/api/batch-sort/${encodeURIComponent(job.id)}/download-zip?${qs.toString()}`;

    setDownloadingKey(customRange ? 'range_zip' : 'all_zip');
    try {
      await downloadFromUrl(url, zipName, isFullRange ? job.totalOutputBytes : 0);

      if (clearAfter) {
        setTimeout(() => {
          setCloudFileId(null);
          setCloudFileName(null);
          setZipClearedNotice(true);
          window.dispatchEvent(new CustomEvent('smile-storage-updated'));
        }, 1200);
        showToast(`Downloaded ${zipName} — saved cloud & temp files cleared.`);
      } else {
        showToast(`Downloaded verified ${zipName} (${customRange ? `${normEnd - normStart + 1}` : job.totalBatches} groups).`);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to download ZIP archive.');
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleManualClearAll = async () => {
    if (job?.id) {
      await fetch(`/api/batch-sort/${encodeURIComponent(job.id)}`, { method: 'DELETE' }).catch(() => {});
    }
    const res = await clearServerDatabase();
    setJob(null);
    setBatches([]);
    setBatchesTotal(0);
    setPreviewBatch(null);
    setCloudFileId(null);
    setCloudFileName(null);
    setZipClearedNotice(false);
    window.dispatchEvent(new CustomEvent('smile-storage-updated'));
    showToast(res ? `Cleared all cloud & batch temp data (${res.freedFormatted} freed).` : 'Cleared cloud & temporary batch data.');
  };

  const handleClearInput = () => {
    setInputText('');
    setSelectedFile(null);
    setCloudFileId(null);
    setCloudFileName(null);
    setLargeFileMode(false);
    rawBufferRef.current = null;
  };

  const previewFormattedString = ['alice@acme-corp.com', 'bob@globaltrade.de', 'carol@nordic.se'].join(
    unescapePreviewDelimiter(delimiterSymbol)
  );
  const parsedGroupSize = Math.max(1, parseInt(groupSizeInput.replace(/,/g, ''), 10) || 1000);
  const isRunning = job?.status === 'running' || job?.status === 'queued';

  return (
    <div className="space-y-4">
      <CloudFileHubBar
        currentTabName="Batch Sorter & Delimiter Formatter"
        sourceTabId="batch-sorter"
        activeFileId={cloudFileId}
        activeFileName={cloudFileName}
        onSelectFile={handleSelectCloudFile}
        onDatabaseCleared={() => {
          setCloudFileId(null);
          setCloudFileName(null);
        }}
        showToast={showToast}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Input & Sort/Delimiter Rules */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white tracking-tight">
                  Batch Email Sorter &amp; Delimiter Formatter
                </h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Sort, auto-repair (<code className="text-cyan-300">U003</code> prefixes &amp; <code className="text-cyan-300">&lt;&gt;</code> symbols), strictly deduplicate, format with New Line, Comma, or custom symbol, and split into verified downloadable ZIP groups.
                </p>
              </div>
              {(inputText || selectedFile || cloudFileId) && (
                <button
                  type="button"
                  onClick={handleClearInput}
                  disabled={isRunning || isReadingLocal}
                  className="text-xs text-slate-400 hover:text-rose-300 px-2 py-1 rounded border border-slate-700 hover:border-rose-500/40 transition shrink-0"
                >
                  Clear Input
                </button>
              )}
            </div>

            <textarea
              value={inputText}
              onChange={(e) => {
                if (largeFileMode) {
                  setLargeFileMode(false);
                  rawBufferRef.current = null;
                }
                setSelectedFile(null);
                setCloudFileId(null);
                setCloudFileName(null);
                setInputText(e.target.value);
              }}
              readOnly={largeFileMode}
              disabled={isRunning || isReadingLocal}
              rows={6}
              placeholder="Paste emails or messy text containing emails, or load a file (.txt, .csv, .xlsx) / folder below..."
              className={`w-full p-3.5 bg-slate-950/80 border border-slate-700 rounded-lg text-xs font-mono text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500 resize-y ${
                largeFileMode ? 'opacity-80' : ''
              }`}
            />

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isRunning || isReadingLocal}
                className="flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-lg text-xs font-semibold transition disabled:opacity-50"
              >
                <DocumentArrowUpIcon className="w-4 h-4 text-cyan-400" />
                Load File (TXT / CSV / XLSX)
              </button>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".txt,.csv,.tsv,.log,.xlsx,.xls"
                className="hidden"
              />

              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                disabled={isRunning || isReadingLocal}
                className="flex items-center justify-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded-lg text-xs font-semibold transition disabled:opacity-50"
              >
                <FolderOpenIcon className="w-4 h-4 text-teal-400" />
                Load Folder
              </button>
              <input
                type="file"
                ref={folderInputRef}
                onChange={handleFolderChange}
                {...({ webkitdirectory: '', directory: '', multiple: true } as any)}
                className="hidden"
              />
            </div>

            {isReadingLocal && (
              <div className="text-xs text-cyan-300 font-mono flex items-center gap-2 bg-cyan-950/30 border border-cyan-500/30 rounded-lg px-3 py-2">
                <ArrowPathIcon className="w-4 h-4 animate-spin shrink-0" />
                <span className="truncate">{localStatusText || 'Reading local file...'}</span>
              </div>
            )}

            {/* OUTPUT DELIMITER FORMATTER */}
            <div className="pt-3 border-t border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  Output Separator / Delimiter Symbol
                </label>
                <span className="text-[11px] text-slate-400 font-mono">
                  Choose preset or type any symbol
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {DELIMITER_PRESETS.map((preset) => {
                  const isActive = delimiterSymbol === preset.symbol;
                  return (
                    <button
                      key={preset.symbol}
                      type="button"
                      onClick={() => setDelimiterSymbol(preset.symbol)}
                      title={preset.hint}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition text-center truncate ${
                        isActive
                          ? 'bg-cyan-600/25 border-cyan-400 text-cyan-200'
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 shrink-0">Custom Symbol:</span>
                <input
                  type="text"
                  value={delimiterSymbol}
                  onChange={(e) => setDelimiterSymbol(e.target.value)}
                  placeholder="Type , or \n or ; or | ..."
                  className="flex-1 px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>

              <div className="bg-slate-950/90 border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                  Output Preview
                </div>
                <pre className="text-[11px] font-mono text-emerald-300 whitespace-pre-wrap break-all leading-snug max-h-16 overflow-hidden">
                  {previewFormattedString}
                </pre>
              </div>
            </div>

            {/* GROUP SIZE & SORTING STRATEGY */}
            <div className="pt-3 border-t border-slate-800 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-200 mb-1">
                    Emails Per Group (Batch Size)
                  </label>
                  <input
                    type="text"
                    value={groupSizeInput}
                    onChange={(e) => setGroupSizeInput(e.target.value.replace(/[^\d,]/g, ''))}
                    placeholder="e.g. 1000"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {GROUP_SIZE_PRESETS.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setGroupSizeInput(String(sz))}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition ${
                          parsedGroupSize === sz
                            ? 'bg-cyan-600/25 border-cyan-500/60 text-cyan-200'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {sz >= 1000 ? `${sz / 1000}k` : sz}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-200 mb-1">
                    File Format &amp; Prefix
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={fileExtension}
                      onChange={(e) => setFileExtension(e.target.value as 'txt' | 'csv')}
                      className="px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
                    >
                      <option value="txt">.txt</option>
                      <option value="csv">.csv</option>
                    </select>
                    <input
                      type="text"
                      value={filePrefix}
                      onChange={(e) => setFilePrefix(e.target.value.replace(/[^a-zA-Z0-9._-]/g, '_'))}
                      placeholder="sorted_batch"
                      className="flex-1 min-w-0 px-2.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                    />
                  </div>
                  <p className="text-[10px] text-slate-400 mt-1.5 font-mono truncate">
                    Files: {filePrefix || 'sorted_batch'}_0001.{fileExtension}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-200 mb-1">
                  Sort &amp; Grouping Order
                </label>
                <select
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as BatchSortMode)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-medium text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
                >
                  {SORT_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.desc}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer hover:border-emerald-500/40 transition">
                  <input
                    type="checkbox"
                    checked={deduplicate}
                    onChange={(e) => setDeduplicate(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600 bg-slate-800 text-emerald-500"
                  />
                  <div>
                    <div className="text-xs font-semibold text-emerald-300">No Duplicates / Repeats</div>
                    <div className="text-[10px] text-slate-400">64-partition sharded unique dedup</div>
                  </div>
                </label>

                <label className="flex items-start gap-2 p-2.5 rounded-lg bg-slate-950/70 border border-slate-800 cursor-pointer hover:border-cyan-500/40 transition">
                  <input
                    type="checkbox"
                    checked={cleanBusinessOnly}
                    onChange={(e) => setCleanBusinessOnly(e.target.checked)}
                    className="mt-0.5 rounded border-slate-600 bg-slate-800 text-cyan-500"
                  />
                  <div>
                    <div className="text-xs font-semibold text-slate-200">Pure B2B Filter Only</div>
                    <div className="text-[10px] text-slate-400">Strip bots, UUIDs, QQ, webmail</div>
                  </div>
                </label>
              </div>
            </div>

            {/* RUN / STOP ACTIONS */}
            <div className="pt-2 flex gap-2">
              {!isRunning ? (
                <button
                  type="button"
                  onClick={handleStartBatchSort}
                  disabled={isReadingLocal || (!selectedFile && !cloudFileId && !inputText.trim() && !rawBufferRef.current)}
                  className="flex-1 py-2.5 px-4 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-sm font-bold shadow-lg shadow-cyan-950/50 transition disabled:opacity-50"
                >
                  Sort, Format &amp; Group into {parsedGroupSize.toLocaleString()}-Lead Batches
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStopJob}
                  className="flex-1 py-2.5 px-4 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-sm font-bold flex items-center justify-center gap-2 transition"
                >
                  <StopIcon className="w-4 h-4" /> Stop Sorting
                </button>
              )}
            </div>

            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>Cloud Save: <strong className={saveToCloud ? 'text-emerald-300' : 'text-slate-200'}>{saveToCloud ? 'ON (Opt-In)' : 'OFF'}</strong></span>
              <span>·</span>
              <span>After Process: <strong className="text-slate-200">{autoClearAfterProcess ? 'Auto-Clear' : 'Keep'}</strong></span>
              <span>·</span>
              <span>After Download: <strong className="text-slate-200">{autoClearAfterDownload ? 'Auto-Clear' : 'Keep'}</strong></span>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Progress, Metrics & Sized Batch Explorer */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 shadow-xl min-h-[560px] flex flex-col">
            {/* Header & Global Download Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold text-white">
                  Sized Batch Files &amp; Download Center
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {job
                    ? `${job.sourceName} · Separator: ${job.delimiterDisplay} · ${job.groupSize.toLocaleString()}/group`
                    : 'Every output file displays its exact lead count and byte size before download'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {job && batches.length > 0 && !zipClearedNotice && !isRunning && onSendToEmailSender && (
                  <button
                    type="button"
                    disabled={checkedPageBatches.length === 0 || isSendingToSender}
                    onClick={() => void handleSendBatchesToSender(checkedPageBatches)}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-blue-950/50 transition"
                    title="Transfer checked sorted groups to SMTP Email Sender"
                  >
                    <Send className={`w-3.5 h-3.5 ${isSendingToSender ? 'animate-pulse' : ''}`} />
                    {isSendingToSender
                      ? 'Preparing Batches...'
                      : `Send Checked to SMTP (${checkedPageBatches.length})`}
                  </button>
                )}

                {job && job.totalBatches > 0 && !zipClearedNotice && !isRunning && (
                  <button
                    type="button"
                    disabled={!!downloadingKey}
                    onClick={() => handleDownloadZip()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold shadow-lg shadow-emerald-950/50 transition"
                  >
                    <ArrowDownTrayIcon className={`w-4 h-4 ${downloadingKey === 'all_zip' ? 'animate-bounce' : ''}`} />
                    {downloadingKey === 'all_zip'
                      ? 'Verifying & Saving ZIP...'
                      : `Download All (${job.totalBatches.toLocaleString()} Files · ${job.totalOutputFormatted}) ZIP`}
                  </button>
                )}

                {(job || cloudFileId) && (
                  <button
                    type="button"
                    onClick={handleManualClearAll}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-rose-300 border border-slate-700 hover:border-rose-500/40 text-xs font-semibold transition"
                  >
                    <TrashIcon className="w-3.5 h-3.5" />
                    Clear Server &amp; Cloud Data
                  </button>
                )}
              </div>
            </div>

            {/* Live Progress Bar */}
            {job && isRunning && (
              <div className="my-4 p-4 rounded-xl bg-slate-950/90 border border-cyan-500/30 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-cyan-300 flex items-center gap-2">
                    <ArrowPathIcon className="w-4 h-4 animate-spin" />
                    {job.phase}
                  </span>
                  <span className="font-mono text-white font-bold">{job.progress}%</span>
                </div>
                <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-emerald-500 transition-all duration-300"
                    style={{ width: `${Math.max(4, job.progress)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Metrics Bar */}
            {job && (
              <div className="space-y-2 my-4">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Scanned</div>
                    <div className="text-sm font-bold font-mono text-white mt-0.5">{job.totalScanned.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Duplicates Removed</div>
                    <div className="text-sm font-bold font-mono text-amber-300 mt-0.5">{job.duplicatesRemoved.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Unique Sorted</div>
                    <div className="text-sm font-bold font-mono text-emerald-300 mt-0.5">{job.uniqueCount.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Total Groups</div>
                    <div className="text-sm font-bold font-mono text-cyan-300 mt-0.5">{job.totalBatches.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 col-span-2 sm:col-span-1">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">Total Output Size</div>
                    <div className="text-sm font-bold font-mono text-white mt-0.5">{job.totalOutputFormatted}</div>
                  </div>
                </div>
                {(job.repairedCount || 0) > 0 && (
                  <div className="text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-1.5 font-medium">
                    Auto-repaired <strong className="font-mono">{(job.repairedCount || 0).toLocaleString()}</strong> email{(job.repairedCount || 0) === 1 ? '' : 's'} (stripped <code className="text-emerald-200">U003</code> prefixes / unwrapped <code className="text-emerald-200">&lt;&gt;</code> &amp; separating symbols).
                  </div>
                )}
              </div>
            )}

            {/* Range ZIP Controls for Ultra-Large Multi-Batch Lists */}
            {job && job.totalBatches > 1 && !zipClearedNotice && !isRunning && (
              <div className="mb-3 px-3 py-2 rounded-lg bg-slate-950/60 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-300">
                  <span className="font-semibold text-slate-200">ZIP Range Download:</span>
                  <span>Group</span>
                  <input
                    type="number"
                    min={1}
                    max={job.totalBatches}
                    value={zipRangeStart}
                    onChange={(e) => setZipRangeStart(e.target.value)}
                    className="w-20 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white"
                  />
                  <span>to</span>
                  <input
                    type="number"
                    min={1}
                    max={job.totalBatches}
                    value={zipRangeEnd || String(job.totalBatches)}
                    onChange={(e) => setZipRangeEnd(e.target.value)}
                    className="w-20 px-2 py-1 bg-slate-900 border border-slate-700 rounded text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={!!downloadingKey}
                    onClick={() =>
                      handleDownloadZip({
                        start: parseInt(zipRangeStart, 10) || 1,
                        end: parseInt(zipRangeEnd, 10) || job.totalBatches
                      })
                    }
                    className="px-2.5 py-1 rounded bg-cyan-600/25 hover:bg-cyan-600/40 disabled:opacity-50 text-cyan-200 border border-cyan-500/40 font-semibold transition"
                  >
                    {downloadingKey === 'range_zip' ? 'Building ZIP...' : 'Download Range ZIP'}
                  </button>
                </div>

                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <MagnifyingGlassIcon className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={batchSearch}
                    onChange={(e) => {
                      setBatchSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Filter groups or email..."
                    className="w-full pl-8 pr-2.5 py-1 bg-slate-900 border border-slate-700 rounded text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
                  />
                </div>
              </div>
            )}

            {/* Empty / Cleared / Batch Table */}
            <div className="flex-1 flex flex-col">
              {zipClearedNotice ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 border border-dashed border-emerald-500/30 rounded-xl bg-emerald-950/10">
                  <CheckIcon className="w-10 h-10 text-emerald-400 mb-3" />
                  <h4 className="text-sm font-bold text-white">Download Complete &amp; Cloud Data Cleared</h4>
                  <p className="text-xs text-slate-400 max-w-md mt-1">
                    Your formatted batch files were downloaded cleanly and all temporary batch files plus any saved cloud leads have been deleted from the server.
                  </p>
                </div>
              ) : !job ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 border border-dashed border-slate-800 rounded-xl bg-slate-950/30">
                  <ArrowDownTrayIcon className="w-10 h-10 text-slate-600 mb-3" />
                  <h4 className="text-sm font-semibold text-slate-300">Ready to Sort, Format &amp; Group</h4>
                  <p className="text-xs text-slate-500 max-w-md mt-1">
                    Paste any list or drop a file (up to multi-million / billion-scale streaming partitions), choose comma or new line or any custom symbol, set group count (e.g. 1,000), and download sized files with zero duplicates.
                  </p>
                </div>
              ) : job.status === 'failed' ? (
                <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-500/40 text-xs text-rose-200">
                  {job.error || 'Batch sort failed.'}
                </div>
              ) : batches.length === 0 && !isRunning ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-xs text-slate-400">
                  No matching batch groups found.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-900/80 border border-slate-800 text-xs">
                    <span className="text-slate-300">
                      Checked on page: <strong className="text-blue-300 font-mono">{checkedPageBatches.length}</strong> / {batches.length}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSelectAllPageBatches}
                        className="px-2 py-0.5 rounded bg-blue-900/40 hover:bg-blue-800 text-blue-300 border border-blue-700/50 text-[11px] font-semibold transition"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={handleUncheckAllPageBatches}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white border border-slate-700 text-[11px] font-semibold transition"
                      >
                        Uncheck All
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto border border-slate-800 rounded-xl bg-slate-950/60">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-800 bg-slate-900/90 text-[11px] uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 px-2.5 w-9">
                            <input
                              type="checkbox"
                              checked={allPageBatchesChecked}
                              onChange={() => (allPageBatchesChecked ? handleUncheckAllPageBatches() : handleSelectAllPageBatches())}
                              title={allPageBatchesChecked ? 'Uncheck all shown batches' : 'Select all shown batches'}
                              className="rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                            />
                          </th>
                          <th className="py-2.5 px-3">#</th>
                          <th className="py-2.5 px-3">Batch File</th>
                          <th className="py-2.5 px-3">Email Range</th>
                          <th className="py-2.5 px-3 text-right">Emails</th>
                          <th className="py-2.5 px-3 text-right">File Size</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {batches.map((b) => {
                          const checked = isBatchChecked(b.index);
                          return (
                          <tr key={b.index} className={`hover:bg-slate-900/60 transition ${!checked ? 'opacity-50' : ''}`}>
                            <td className="py-2 px-2.5 w-9">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleBatch(b.index)}
                                className="rounded border-slate-600 bg-slate-900 text-blue-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                              />
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-400">{b.index}</td>
                            <td className="py-2 px-3">
                              <div className="font-mono font-semibold text-white truncate max-w-[200px]" title={b.filename}>
                                {b.filename}
                              </div>
                              {b.groupLabel && b.groupLabel !== 'Batch' && b.groupLabel !== 'All' && (
                                <div className="text-[10px] text-cyan-300 font-medium">{b.groupLabel}</div>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-400">
                              <div className="truncate max-w-[200px]" title={`${b.firstEmail} → ${b.lastEmail}`}>
                                {b.firstEmail} {b.lastEmail && b.lastEmail !== b.firstEmail ? `→ ${b.lastEmail}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold text-emerald-300">
                              {b.count.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-semibold text-slate-200 whitespace-nowrap">
                              {b.sizeFormatted}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {onSendToEmailSender && (
                                  <button
                                    type="button"
                                    disabled={isRunning || isSendingToSender}
                                    onClick={() => void handleSendBatchesToSender([b], `Batch: ${b.groupLabel && b.groupLabel !== 'All' ? b.groupLabel : b.filename}`)}
                                    className="px-2 py-1 rounded bg-blue-900/50 hover:bg-blue-600 disabled:opacity-40 text-blue-300 hover:text-white border border-blue-700/50 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                                    title="Send this sorted batch to SMTP Email Sender"
                                  >
                                    <Send className="w-3 h-3" /> Send
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleOpenPreview(b)}
                                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 transition"
                                >
                                  <EyeIcon className="w-3.5 h-3.5" /> Preview
                                </button>
                                <button
                                  type="button"
                                  disabled={!!downloadingKey || isRunning}
                                  onClick={() => handleDownloadSingleBatch(b)}
                                  className="px-2 py-1 rounded bg-cyan-600/25 hover:bg-cyan-600/40 disabled:opacity-50 text-cyan-200 border border-cyan-500/40 text-[11px] font-semibold inline-flex items-center gap-1 transition"
                                >
                                  <ArrowDownTrayIcon className="w-3.5 h-3.5" />
                                  {downloadingKey === `file_${b.index}` ? 'Saving...' : 'Download'}
                                </button>
                              </div>
                            </td>
                          </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Pagination Controls */}
              {job && totalPages > 1 && !zipClearedNotice && (
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    Showing page <strong className="text-white">{page}</strong> of <strong className="text-white">{totalPages}</strong> ({batchesTotal.toLocaleString()} batches)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Preview Modal */}
      {previewBatch && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-w-2xl w-full flex flex-col max-h-[85vh]">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-white font-mono truncate">{previewBatch.meta.filename}</h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {previewBatch.meta.count.toLocaleString()} emails · {previewBatch.meta.sizeFormatted}
                  {previewBatch.truncated ? ' · Showing first 64 KB' : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(previewBatch.text);
                    setCopiedPreview(true);
                    setTimeout(() => setCopiedPreview(false), 1800);
                    showToast('Copied formatted preview text!');
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1"
                >
                  {copiedPreview ? <CheckIcon className="w-3.5 h-3.5 text-emerald-400" /> : <ClipboardIcon className="w-3.5 h-3.5" />}
                  Copy
                </button>
                {onSendToEmailSender && (
                  <button
                    type="button"
                    disabled={isSendingToSender}
                    onClick={() => {
                      const targetMeta = previewBatch.meta;
                      setPreviewBatch(null);
                      void handleSendBatchesToSender([targetMeta], `Batch: ${targetMeta.filename}`);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white inline-flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" /> Send to SMTP
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownloadSingleBatch(previewBatch.meta)}
                  className="px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold text-white inline-flex items-center gap-1"
                >
                  <ArrowDownTrayIcon className="w-3.5 h-3.5" /> Download
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewBatch(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                >
                  <XMarkIcon className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex-1 bg-slate-950/90">
              <pre className="text-xs font-mono text-emerald-300 whitespace-pre-wrap break-all leading-relaxed">
                {previewBatch.text}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default BatchSorterExporter;
