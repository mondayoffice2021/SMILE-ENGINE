import React, { useState, useRef, useCallback, useMemo } from 'react';
import { extractEmailsFromFile } from '../services/fileService';
import * as XLSX from 'xlsx';
import DocumentArrowUpIcon from './icons/DocumentArrowUpIcon';
import FolderOpenIcon from './icons/FolderOpenIcon';
import ClipboardIcon from './icons/ClipboardIcon';
import CheckIcon from './icons/CheckIcon';
import XCircleIcon from './icons/XCircleIcon';
import ArrowPathIcon from './icons/ArrowPathIcon';
import StopIcon from './icons/StopIcon';
import { useActiveWakeLock } from '../hooks/useWakeLock';
import type { ExtractedEmail } from '../types';
import { extractEmailsFromText } from '../services/dorkHelper';
import { Send } from 'lucide-react';

import { CloudDbActionBar } from './CloudDbActionBar';
import type { UserProfile } from '../services/serverApiClient';
import { AutoDownloadBar } from './AutoDownloadBar';
import { AutoDownloadFinishModal } from './AutoDownloadFinishModal';
import { SecretCloudVaultModal } from './SecretCloudVaultModal';
import { downloadCategoriesAsZip } from '../services/exportZip';
import { uploadFileToCloudTemp, deleteCloudTempFile, fetchLinesFromCloudTemp } from '../services/cloudTempStorageClient';
import { CloudFileHubBar } from './CloudFileHubBar';
import { uploadToCloudFiles, fetchCloudFileLines, type CloudFileRecord } from '../services/cloudFilesClient';
import { getLeadStoragePreferences } from '../services/leadStoragePreferences';

interface FolderExtractorProps {
  showToast: (msg: string) => void;
  onSendToValidator?: (emails: string[]) => void;
  onSendToEmailSender?: (leads: ExtractedEmail[], meta?: { label?: string; sourceTool?: string }) => void;
  onPushToMainLeads?: (leads: ExtractedEmail[]) => void;
  currentUser?: UserProfile | null;
  onOpenAuth?: () => void;
  onNavigateToServerJobs?: () => void;
}

interface ProcessedFile {
  id: string;
  name: string;
  relativePath?: string;
  size: number;
  emailsCount: number;
  status: 'success' | 'skipped' | 'error';
  errorMessage?: string;
}

interface ExtractedEmailItem {
  email: string;
  domain: string;
  sourceFiles: string[];
}

export const FolderExtractor: React.FC<FolderExtractorProps> = ({ 
  showToast, 
  onSendToValidator,
  onSendToEmailSender,
  onPushToMainLeads,
  currentUser,
  onOpenAuth,
  onNavigateToServerJobs
}) => {
  const [processedFiles, setProcessedFiles] = useState<ProcessedFile[]>([]);
  const [extractedEmails, setExtractedEmails] = useState<ExtractedEmailItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);

  // Keep screen awake while files are being uploaded, parsed, and extracted
  useActiveWakeLock(isProcessing, 'Folder Extractor: Processing Files & Archives');
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [statusText, setStatusText] = useState('Idle');
  const [searchQuery, setSearchQuery] = useState('');
  const [fileFilter, setFileFilter] = useState('');
  const [excludedEmailsSet, setExcludedEmailsSet] = useState<Set<string>>(new Set());

  // High performance pagination for huge lists
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  React.useEffect(() => {
    if (extractedEmails.length === 0) setExcludedEmailsSet(new Set());
  }, [extractedEmails.length]);

  // Auto-Download ZIP & Secret Cloud Vault States
  const [autoDownloadZip, setAutoDownloadZip] = useState<boolean>(() => {
    return localStorage.getItem('smile_auto_download_zip') === 'true';
  });
  const [showFinishModal, setShowFinishModal] = useState<boolean>(false);
  const [wasAutoDownloaded, setWasAutoDownloaded] = useState<boolean>(false);
  const [showVaultModal, setShowVaultModal] = useState<boolean>(false);
  const [vaultInitialData, setVaultInitialData] = useState<any>(null);
  const [vaultItemCount, setVaultItemCount] = useState<number>(0);

  const multiFileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Helper to format bytes
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  // Check if a file is supported or skip system/binary folders
  const isSupportedFile = (file: File): boolean => {
    const name = file.name.toLowerCase();
    // Skip hidden files and system trash
    if (name.startsWith('.') || name === 'thumbs.db' || name.startsWith('~$') || name === '.ds_store') {
      return false;
    }
    const ext = name.split('.').pop()?.toLowerCase() || '';
    const allowed = ['txt', 'csv', 'xlsx', 'xls', 'tsv', 'json', 'log', 'xml', 'html', 'htm', 'md'];
    return allowed.includes(ext);
  };

  // Recursively parse entries from dropped items (supports folders)
  const traverseFileSystemEntry = async (entry: any): Promise<File[]> => {
    const files: File[] = [];
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
      if (isSupportedFile(file)) {
        files.push(file);
      }
    } else if (entry.isDirectory) {
      const dirReader = entry.createReader();
      const readAllEntries = async (): Promise<any[]> => {
        let allEntries: any[] = [];
        let batch = await new Promise<any[]>((resolve, reject) => dirReader.readEntries(resolve, reject));
        while (batch.length > 0) {
          allEntries = allEntries.concat(batch);
          batch = await new Promise<any[]>((resolve, reject) => dirReader.readEntries(resolve, reject));
        }
        return allEntries;
      };

      try {
        const entries = await readAllEntries();
        const subFilesPromises = entries.map(childEntry => traverseFileSystemEntry(childEntry));
        const subFilesArrays = await Promise.all(subFilesPromises);
        subFilesArrays.forEach(arr => files.push(...arr));
      } catch (err) {
        console.error("Error reading subdirectory:", err);
      }
    }
    return files;
  };

  const handleStopProcessing = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      showToast("Stopping file parser...");
    }
  };

  // Core Processing Engine
  const processFiles = async (filesToProcess: File[]) => {
    if (filesToProcess.length === 0) {
      showToast("No supported files found to process.");
      return;
    }

    setIsProcessing(true);
    abortControllerRef.current = new AbortController();
    setStatusText(`Preparing to extract from ${filesToProcess.length} files...`);
    setProgress({ current: 0, total: filesToProcess.length });

    const newProcessedFiles: ProcessedFile[] = [];
    // Map of Email -> Set of Source File Names
    const tempEmailsMap = new Map<string, Set<string>>();

    // Load existing items into the map for incremental additions
    extractedEmails.forEach(item => {
      tempEmailsMap.set(item.email, new Set(item.sourceFiles));
    });

    // Process files sequentially with browser event loop yielding
    for (let i = 0; i < filesToProcess.length; i++) {
      if (abortControllerRef.current?.signal.aborted) {
        showToast("Processing stopped by user.");
        break;
      }

      const file = filesToProcess[i];
      setProgress({ current: i + 1, total: filesToProcess.length });
      setStatusText(`Streaming: ${file.name} (${formatBytes(file.size)})...`);

      // Yield control to ensure UI stays silky smooth
      await new Promise(r => setTimeout(r, 0));

      try {
        let emailsExtracted: string[] = [];
        // Zero-RAM Server Temp streaming for large text / csv / log files (> 1.5MB)
        if (file.size > 1.5 * 1024 * 1024 && (file.name.endsWith('.txt') || file.name.endsWith('.csv') || file.name.endsWith('.log'))) {
          try {
            const uploadRes = await uploadFileToCloudTemp(file);
            const tempId = uploadRes.tempId;
            let offset = 0;
            const chunkSize = 10000;
            while (offset < uploadRes.totalLines) {
              if (abortControllerRef.current?.signal.aborted) break;
              const chunk = await fetchLinesFromCloudTemp(tempId, offset, chunkSize);
              const found = extractEmailsFromText(chunk.lines.join('\n'));
              emailsExtracted.push(...found.map(f => f.email));
              offset += chunk.lines.length;
              if (!chunk.hasMore) break;
            }
            await deleteCloudTempFile(tempId).catch(() => {});
          } catch {
            emailsExtracted = await extractEmailsFromFile(file);
          }
        } else {
          emailsExtracted = await extractEmailsFromFile(file);
        }
        
        // Add to processed log (only upload to cloud if explicitly opted in)
        if (getLeadStoragePreferences().saveToCloud) {
          uploadToCloudFiles(file, 'folder-extractor').catch(() => {});
        }
        const fileLog: ProcessedFile = {
          id: Math.random().toString(36).substr(2, 9),
          name: file.name,
          relativePath: (file as any).webkitRelativePath || undefined,
          size: file.size,
          emailsCount: emailsExtracted.length,
          status: 'success'
        };
        newProcessedFiles.push(fileLog);

        // Map extracted emails
        emailsExtracted.forEach(email => {
          const cleanedEmail = email.toLowerCase().trim();
          if (!tempEmailsMap.has(cleanedEmail)) {
            tempEmailsMap.set(cleanedEmail, new Set());
          }
          tempEmailsMap.get(cleanedEmail)?.add(file.name);
        });

      } catch (err: any) {
        console.error(`Error reading ${file.name}:`, err);
        newProcessedFiles.push({
          id: Math.random().toString(36).substr(2, 9),
          name: file.name,
          relativePath: (file as any).webkitRelativePath || undefined,
          size: file.size,
          emailsCount: 0,
          status: 'error',
          errorMessage: err.message || 'Unknown read error'
        });
      }
    }

    // Convert map back to list of unique email items
    const mergedEmails: ExtractedEmailItem[] = Array.from(tempEmailsMap.entries()).map(([email, sourcesSet]) => {
      const domain = email.split('@')[1] || '';
      return {
        email,
        domain,
        sourceFiles: Array.from(sourcesSet)
      };
    });

    // Merge logs and ensure unique file logs by name (latest wins)
    const combinedFileLogsMap = new Map<string, ProcessedFile>();
    processedFiles.forEach(f => combinedFileLogsMap.set(f.name, f));
    newProcessedFiles.forEach(f => combinedFileLogsMap.set(f.name, f));

    setProcessedFiles(Array.from(combinedFileLogsMap.values()));
    setExtractedEmails(mergedEmails);
    setIsProcessing(false);
    setProgress(null);
    setStatusText('Completed');
    abortControllerRef.current = null;

    showToast(`Processed ${filesToProcess.length} file(s). Found ${mergedEmails.length} unique business emails.`);

    // Auto-Download All Categories ZIP & Finish Prompt Trigger
    if (mergedEmails.length > 0) {
      if (autoDownloadZip) {
        setWasAutoDownloaded(true);
        setTimeout(() => {
          handleExportZipWithData(mergedEmails);
        }, 150);
      } else {
        setWasAutoDownloaded(false);
      }
      setShowFinishModal(true);
    }
  };

  // Drag & Drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (isProcessing) {
      showToast("Please wait for current files to finish processing.");
      return;
    }

    const items = e.dataTransfer.items;
    const filesToExtract: File[] = [];

    if (items && items.length > 0) {
      const entryPromises: Promise<File[]>[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (typeof item.webkitGetAsEntry === 'function') {
          const entry = item.webkitGetAsEntry();
          if (entry) {
            entryPromises.push(traverseFileSystemEntry(entry));
          }
        } else {
          const file = item.getAsFile();
          if (file && isSupportedFile(file)) {
            filesToExtract.push(file);
          }
        }
      }

      if (entryPromises.length > 0) {
        setStatusText("Scanning folder directories...");
        const nestedArrays = await Promise.all(entryPromises);
        nestedArrays.forEach(arr => filesToExtract.push(...arr));
      }
    } else if (e.dataTransfer.files) {
      for (let i = 0; i < e.dataTransfer.files.length; i++) {
        const file = e.dataTransfer.files[i];
        if (isSupportedFile(file)) {
          filesToExtract.push(file);
        }
      }
    }

    await processFiles(filesToExtract);
  };

  const handleMultiFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const filesArray = (Array.from(e.target.files) as File[]).filter(isSupportedFile);
      await processFiles(filesArray);
      e.target.value = '';
    }
  };

  const handleFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const filesArray = (Array.from(e.target.files) as File[]).filter(isSupportedFile);
      await processFiles(filesArray);
      e.target.value = '';
    }
  };

  const handleClearAll = () => {
    if (window.confirm("Are you sure you want to clear all processed files and extracted emails?")) {
      setProcessedFiles([]);
      setExtractedEmails([]);
      showToast("Cleared all file extraction history.");
    }
  };

  const handleRemoveEmail = (emailToRemove: string) => {
    setExtractedEmails(prev => prev.filter(item => item.email !== emailToRemove));
    showToast(`Removed ${emailToRemove}`);
  };

  // Filtered emails
  const filteredEmails = useMemo(() => {
    return extractedEmails.filter(item => {
      const matchesSearch = searchQuery === '' || 
        item.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.domain.toLowerCase().includes(searchQuery.toLowerCase());
      
      const matchesFile = fileFilter === '' || item.sourceFiles.includes(fileFilter);

      return matchesSearch && matchesFile;
    });
  }, [extractedEmails, searchQuery, fileFilter]);

  // Reset pagination on filter changes
  React.useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, fileFilter, extractedEmails.length]);

  const isEmailChecked = (email: string) => !excludedEmailsSet.has(email.toLowerCase());

  const handleToggleEmail = (email: string) => {
    const key = email.toLowerCase();
    setExcludedEmailsSet(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSelectAllFilteredEmails = () => {
    setExcludedEmailsSet(prev => {
      const next = new Set(prev);
      for (const item of filteredEmails) next.delete(item.email.toLowerCase());
      return next;
    });
  };

  const handleUncheckAllFilteredEmails = () => {
    setExcludedEmailsSet(prev => {
      const next = new Set(prev);
      for (const item of filteredEmails) next.add(item.email.toLowerCase());
      return next;
    });
  };

  const checkedFilteredEmails = useMemo(
    () => filteredEmails.filter(item => !excludedEmailsSet.has(item.email.toLowerCase())),
    [filteredEmails, excludedEmailsSet]
  );

  const allFilteredChecked =
    filteredEmails.length > 0 && checkedFilteredEmails.length === filteredEmails.length;

  const totalPages = Math.max(1, Math.ceil(filteredEmails.length / pageSize));
  const paginatedEmails = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredEmails.slice(start, start + pageSize);
  }, [filteredEmails, currentPage, pageSize]);

  // Unique list of source files for the dropdown filter
  const uniqueSourceFiles = useMemo(() => {
    const set = new Set<string>();
    extractedEmails.forEach(item => item.sourceFiles.forEach(f => set.add(f)));
    return Array.from(set).sort();
  }, [extractedEmails]);

  // Copy all checked filtered
  const copyToClipboard = () => {
    if (checkedFilteredEmails.length === 0) {
      showToast('No checked emails selected to copy.');
      return;
    }
    const text = checkedFilteredEmails.map(item => item.email).join('\n');
    navigator.clipboard.writeText(text);
    showToast(`Copied ${checkedFilteredEmails.length.toLocaleString()} checked emails to clipboard!`);
  };

  // Download TXT
  const downloadTextFile = () => {
    if (checkedFilteredEmails.length === 0) return;
    const text = checkedFilteredEmails.map(item => item.email).join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `extracted_emails_${checkedFilteredEmails.length}.txt`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
    showToast(`Downloaded ${checkedFilteredEmails.length} checked emails as TXT`);
  };

  // Download CSV
  const downloadCsvFile = () => {
    if (checkedFilteredEmails.length === 0) return;
    const header = "Email,Domain,SourceFiles\n";
    const rows = checkedFilteredEmails.map(item => {
      const escapedSources = `"${item.sourceFiles.join('; ').replace(/"/g, '""')}"`;
      return `${item.email},${item.domain},${escapedSources}`;
    }).join('\n');

    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `extracted_emails_${checkedFilteredEmails.length}.csv`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
    showToast(`Downloaded ${checkedFilteredEmails.length} checked emails as CSV`);
  };

  // Download Excel (.xlsx)
  const downloadExcelFile = () => {
    if (checkedFilteredEmails.length === 0) return;
    const rows = checkedFilteredEmails.map(item => ({
      "Email Address": item.email,
      "Domain": item.domain,
      "Source Documents": item.sourceFiles.join('; ')
    }));
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Extracted Emails");
    XLSX.writeFile(workbook, `extracted_emails_${checkedFilteredEmails.length}.xlsx`);
    showToast(`Downloaded ${checkedFilteredEmails.length} checked emails as Excel (.xlsx)`);
  };

  // Cloud Database synchronization mapping
  const itemsToUploadToCloudDb = useMemo<ExtractedEmail[]>(() => {
    return extractedEmails.map(item => ({
      email: item.email,
      domain: item.domain,
      source: `Folder Archive (${item.sourceFiles.slice(0, 2).join(', ')})`,
      confidence: 0.95,
      isValid: true
    }));
  }, [extractedEmails]);

  const handleLoadLeadsFromCloudDb = (leads: ExtractedEmail[]) => {
    if (leads.length === 0) return;
    const newItems: ExtractedEmailItem[] = leads.map(l => ({
      email: l.email,
      domain: l.domain || (l.email.includes('@') ? l.email.split('@')[1] : ''),
      sourceFiles: ['Cloud Database']
    }));

    setExtractedEmails(prev => {
      const existing = new Set(prev.map(p => p.email.toLowerCase()));
      const filtered = newItems.filter(n => !existing.has(n.email.toLowerCase()));
      return [...filtered, ...prev];
    });

    if (onPushToMainLeads) {
      onPushToMainLeads(leads);
    }
    showToast(`Loaded ${leads.length} contacts from Cloud DB into workspace!`);
  };

  const handleExportZipWithData = async (data: ExtractedEmailItem[]) => {
    if (data.length === 0) {
      showToast("No extracted emails to export.");
      return;
    }
    const dateStr = new Date().toISOString().slice(0, 10);
    const entries: { filename: string; content: string }[] = [];
    
    // Master clean text list
    entries.push({
      filename: `All_Extracted_Emails_${data.length}.txt`,
      content: data.map(item => item.email).join('\n')
    });

    // Master CSV report
    const header = "Email,Domain,SourceFiles\n";
    const rows = data.map(item => {
      const escapedSources = `"${item.sourceFiles.join('; ').replace(/"/g, '""')}"`;
      return `${item.email},${item.domain},${escapedSources}`;
    }).join('\n');
    entries.push({
      filename: `Extracted_Emails_Report_${data.length}.csv`,
      content: header + rows
    });

    // Top domains sub-files
    const domainGroups = new Map<string, string[]>();
    data.forEach(item => {
      if (!domainGroups.has(item.domain)) {
        domainGroups.set(item.domain, []);
      }
      domainGroups.get(item.domain)!.push(item.email);
    });

    Array.from(domainGroups.entries())
      .filter(([_, emails]) => emails.length >= 3)
      .slice(0, 15)
      .forEach(([domain, emails]) => {
        entries.push({
          filename: `domains/${domain.replace(/[^a-zA-Z0-9.-]/g, '_')}_${emails.length}.txt`,
          content: emails.join('\n')
        });
      });

    await downloadCategoriesAsZip(`Folder_Extracted_Leads_${dateStr}`, entries);
    showToast("Downloaded all extracted emails and categories as .ZIP archive!");
  };

  const handleExportZip = () => {
    handleExportZipWithData(extractedEmails);
  };

  const handleToggleAutoDownload = (enabled: boolean) => {
    setAutoDownloadZip(enabled);
    localStorage.setItem('smile_auto_download_zip', enabled ? 'true' : 'false');
    showToast(enabled ? "Auto-Download ZIP enabled: All categories will automatically download on completion." : "Auto-Download ZIP disabled.");
  };

  const handleOpenSecretVaultSave = () => {
    if (extractedEmails.length === 0) {
      showToast("No extracted contacts available to save.");
      return;
    }
    const categoriesMap: Record<string, string[]> = {
      'All Folder Emails': extractedEmails.map(c => c.email)
    };
    extractedEmails.forEach(item => {
      const key = item.domain ? `Domain: ${item.domain}` : 'Unknown Domain';
      if (!categoriesMap[key]) categoriesMap[key] = [];
      categoriesMap[key].push(item.email);
    });
    setVaultInitialData(categoriesMap);
    setVaultItemCount(extractedEmails.length);
    setShowVaultModal(true);
  };

  const handleOpenSecretVaultBrowse = () => {
    setVaultInitialData(null);
    setShowVaultModal(true);
  };

  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [activeFileName, setActiveFileName] = useState<string | null>(null);

  const handleSelectCloudFile = async (cloudFile: CloudFileRecord) => {
    setActiveFileId(cloudFile.id);
    setActiveFileName(cloudFile.originalName);
    showToast(`Loading records from cloud file "${cloudFile.originalName}"...`);
    try {
      const res = await fetchCloudFileLines(cloudFile.id, 0, 10000);
      const fileEmails: string[] = [];
      for (const line of res.lines) {
        const matches = line.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
        if (matches) fileEmails.push(...matches);
      }
      const unique = Array.from(new Set(fileEmails.map(e => e.toLowerCase())));
      if (unique.length > 0) {
        const newItems: ExtractedEmailItem[] = unique.map(email => ({
          email,
          domain: email.split('@')[1] || '',
          sourceFiles: [cloudFile.originalName]
        }));
        setExtractedEmails(prev => {
          const map = new Map<string, ExtractedEmailItem>();
          prev.forEach(item => map.set(item.email, item));
          newItems.forEach(item => {
            if (map.has(item.email)) {
              const existing = map.get(item.email)!;
              if (!existing.sourceFiles.includes(cloudFile.originalName)) {
                existing.sourceFiles.push(cloudFile.originalName);
              }
            } else {
              map.set(item.email, item);
            }
          });
          return Array.from(map.values());
        });
        setProcessedFiles(prev => [
          {
            id: `cloud-${cloudFile.id}`,
            name: cloudFile.originalName,
            size: cloudFile.fileSizeBytes,
            emailsCount: unique.length,
            status: 'success'
          },
          ...prev.filter(p => p.id !== `cloud-${cloudFile.id}`)
        ]);
        showToast(`Extracted ${unique.length.toLocaleString()} emails from Cloud File "${cloudFile.originalName}"!`);
      } else {
        showToast(`No emails detected in cloud file "${cloudFile.originalName}".`);
      }
    } catch (e: any) {
      showToast(`Error reading cloud file: ${e.message}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cloud DB Sync & Server Execution Toolbar */}
      <CloudDbActionBar
        systemName="File & Folder Archive Extractor"
        currentUser={currentUser}
        onOpenAuth={onOpenAuth}
        showToast={showToast}
        itemsToUpload={itemsToUploadToCloudDb}
        onLoadLeads={handleLoadLeadsFromCloudDb}
        onNavigateToServerJobs={onNavigateToServerJobs}
      />

      {/* Central Cloud File Hub (Shared Across All Tabs) */}
      <CloudFileHubBar
        currentTabName="Folder Extractor"
        sourceTabId="folder-extractor"
        activeFileId={activeFileId}
        activeFileName={activeFileName}
        onSelectFile={handleSelectCloudFile}
        showToast={showToast}
      />

      {/* Auto-Download All Categories ZIP & Secret Cloud Vault Bar */}
      <AutoDownloadBar
        autoDownloadZip={autoDownloadZip}
        onToggleAutoDownload={handleToggleAutoDownload}
        onDownloadAllZip={handleExportZip}
        onOpenSecretVaultSave={handleOpenSecretVaultSave}
        onOpenSecretVaultBrowse={handleOpenSecretVaultBrowse}
        totalItemsCount={extractedEmails.length}
        categoryLabel="Folder Files"
        isProcessing={isProcessing}
      />

      {/* Upload Zone Card */}
      <div className="bg-gray-800/40 border border-gray-700 rounded-xl p-6 shadow-xl backdrop-blur-md">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center">
              <FolderOpenIcon className="w-6 h-6 mr-2 text-teal-400" />
              Bulky File & Folder Archive Extractor
            </h2>
            <p className="text-gray-400 text-xs mt-1">
              Recursively extract business contacts from entire folders or massive documents (CSV, XLSX, TXT) with non-blocking streaming.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs bg-teal-950/80 text-teal-300 border border-teal-700/60 px-2.5 py-1 rounded-full font-medium">
              🛡️ Chunked Stream Mode: Zero Freeze
            </span>
          </div>
        </div>

        {/* Drag and Drop Dropzone */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-xl p-8 text-center transition-all flex flex-col items-center justify-center cursor-pointer ${
            isDragging 
              ? 'border-blue-400 bg-blue-900/20' 
              : 'border-gray-600 hover:border-gray-500 bg-gray-900/40'
          }`}
        >
          <DocumentArrowUpIcon className={`w-14 h-14 mb-3 transition-transform ${isDragging ? 'scale-110 text-blue-400' : 'text-gray-400'}`} />
          
          <div className="text-white font-bold text-base mb-1">
            Drag & Drop Bulky Files or Whole Folders Here
          </div>
          <p className="text-gray-400 text-xs max-w-md mb-5">
            Supports <strong className="text-blue-400">TXT, CSV, XLSX, XLS</strong> and logs. Drop folders directly from your desktop to read recursively.
          </p>

          <div className="flex flex-wrap gap-3 justify-center">
            {/* Multi-file Input Trigger */}
            <button
              onClick={() => multiFileInputRef.current?.click()}
              disabled={isProcessing}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg transition-all flex items-center shadow-lg disabled:opacity-50"
            >
              <DocumentArrowUpIcon className="w-4 h-4 mr-1.5" />
              Select Multiple Files
            </button>
            <input
              type="file"
              ref={multiFileInputRef}
              onChange={handleMultiFileChange}
              multiple
              accept=".txt,.csv,.xlsx,.xls,.tsv,.json,.log,.xml,.html,.htm,.md"
              className="hidden"
            />

            {/* Folder Input Trigger */}
            <button
              onClick={() => folderInputRef.current?.click()}
              disabled={isProcessing}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs rounded-lg transition-all flex items-center shadow-lg disabled:opacity-50"
            >
              <FolderOpenIcon className="w-4 h-4 mr-1.5" />
              Select Folder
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
          </div>
        </div>

        {/* Real-time Loader Indicator with Stop Button */}
        {isProcessing && progress && (
          <div className="mt-4 p-4 bg-gray-900/80 border border-gray-700 rounded-lg space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-blue-400 font-medium flex items-center">
                <ArrowPathIcon className="w-4 h-4 mr-2 animate-spin text-blue-400" />
                {statusText}
              </span>
              <div className="flex items-center gap-3">
                <span className="text-gray-400 font-bold">
                  {progress.current} / {progress.total} Files
                </span>
                <button
                  onClick={handleStopProcessing}
                  className="px-2.5 py-1 bg-red-600/30 hover:bg-red-600 text-red-300 hover:text-white rounded text-xs font-bold transition-colors flex items-center gap-1 border border-red-500/40"
                >
                  <StopIcon className="w-3.5 h-3.5" />
                  Halt
                </button>
              </div>
            </div>
            <div className="w-full bg-gray-800 h-2 rounded-full overflow-hidden">
              <div
                className="bg-teal-500 h-full transition-all duration-150"
                style={{ width: `${(progress.current / progress.total) * 100}%` }}
              ></div>
            </div>
          </div>
        )}
      </div>

      {/* Stats and Results Grid */}
      {processedFiles.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          
          {/* File Upload History log (Left Side) */}
          <div className="lg:col-span-4 bg-gray-800/40 border border-gray-700 rounded-xl p-5 shadow-xl">
            <h3 className="text-base font-bold text-white mb-3 flex items-center justify-between">
              <span>Source Files ({processedFiles.length})</span>
              <button
                onClick={handleClearAll}
                className="text-xs text-red-400 hover:text-red-300 transition-colors"
              >
                Clear All Data
              </button>
            </h3>

            <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-2 custom-scrollbar">
              {processedFiles.map(file => (
                <div key={file.id} className="p-3 bg-gray-900/50 border border-gray-800 rounded-lg flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-gray-200 truncate" title={file.relativePath || file.name}>
                      {file.name}
                    </p>
                    <p className="text-gray-500 mt-0.5">
                      {formatBytes(file.size)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    {file.status === 'success' ? (
                      <div>
                        <span className="text-teal-400 font-bold block">{file.emailsCount.toLocaleString()} emails</span>
                        <span className="text-gray-500 text-[10px]">Processed</span>
                      </div>
                    ) : (
                      <div>
                        <span className="text-red-400 font-bold block">Failed</span>
                        <span className="text-gray-500 text-[10px] block max-w-[100px] truncate" title={file.errorMessage}>
                          {file.errorMessage}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Extracted Combined List (Right Side) */}
          <div className="lg:col-span-8 bg-gray-800/40 border border-gray-700 rounded-xl p-5 shadow-xl flex flex-col min-h-[480px]">
            
            {/* Filter and Export Header */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-gray-700 mb-3">
              <div>
                <h3 className="text-lg font-bold text-white">Extracted Email Database</h3>
                <p className="text-xs text-teal-400 mt-0.5 font-semibold">
                  {extractedEmails.length.toLocaleString()} unique emails deduplicated across all documents
                </p>
              </div>

              {/* Download & Transfer Buttons */}
              <div className="flex flex-wrap gap-2 shrink-0">
                {onSendToEmailSender && (
                  <button
                    onClick={() => {
                      if (checkedFilteredEmails.length === 0) {
                        showToast('No checked emails selected to send.');
                        return;
                      }
                      const leads = checkedFilteredEmails.map(e => {
                        const parsed = extractEmailsFromText(e.email);
                        const base = parsed[0] || {
                          email: e.email,
                          domain: e.domain,
                          sourceUrl: `https://${e.domain}`,
                          isValid: true,
                          companyName: e.domain.split('.')[0]?.toUpperCase(),
                          country: 'N/A'
                        };
                        return {
                          ...base,
                          sourceTool: 'Folder Extractor',
                          feedGroup: e.sourceFiles[0] || 'Folder Archive',
                        };
                      });
                      onSendToEmailSender(leads, {
                        label: fileFilter ? `Folder File: ${fileFilter}` : `Folder Extractor (${leads.length.toLocaleString()})`,
                        sourceTool: 'Folder Extractor',
                      });
                    }}
                    disabled={checkedFilteredEmails.length === 0}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-md border border-blue-400/40 disabled:opacity-40"
                    title="Transfer checked emails directly to SMTP Email Sender"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send Clean Leads ({checkedFilteredEmails.length.toLocaleString()})
                  </button>
                )}

                {onPushToMainLeads && (
                  <button
                    onClick={() => {
                      const leads = checkedFilteredEmails.map(e => {
                        const parsed = extractEmailsFromText(e.email);
                        return parsed[0] || {
                          email: e.email,
                          domain: e.domain,
                          sourceUrl: `https://${e.domain}`,
                          isValid: true,
                          companyName: e.domain.split('.')[0]?.toUpperCase(),
                          country: 'N/A'
                        };
                      });
                      onPushToMainLeads(leads);
                    }}
                    disabled={checkedFilteredEmails.length === 0}
                    className="px-3 py-1.5 bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 hover:text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 border border-emerald-500/40 disabled:opacity-40"
                    title="Merge checked emails into main Leads Extractor table"
                  >
                    Merge to Main Table
                  </button>
                )}

                {onSendToValidator && (
                  <button
                    onClick={() => onSendToValidator(checkedFilteredEmails.map(e => e.email))}
                    disabled={checkedFilteredEmails.length === 0}
                    className="px-3 py-1.5 bg-orange-600/30 hover:bg-orange-600 text-orange-200 hover:text-white rounded-lg text-xs font-bold transition-all flex items-center border border-orange-500/50 disabled:opacity-40"
                    title="Send checked emails to Sorter & Validator"
                  >
                    Validate & Sort ({checkedFilteredEmails.length.toLocaleString()})
                  </button>
                )}
                <button
                  onClick={copyToClipboard}
                  disabled={extractedEmails.length === 0}
                  className="px-2.5 py-1.5 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-xs font-bold transition-all flex items-center disabled:opacity-40"
                >
                  <ClipboardIcon className="w-3.5 h-3.5 mr-1" />
                  Copy
                </button>
                <button
                  onClick={downloadTextFile}
                  disabled={extractedEmails.length === 0}
                  className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all flex items-center disabled:opacity-40"
                >
                  TXT
                </button>
                <button
                  onClick={downloadCsvFile}
                  disabled={extractedEmails.length === 0}
                  className="px-2.5 py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-bold transition-all flex items-center disabled:opacity-40"
                >
                  CSV
                </button>
                <button
                  onClick={downloadExcelFile}
                  disabled={extractedEmails.length === 0}
                  className="px-2.5 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-bold transition-all flex items-center disabled:opacity-40"
                >
                  XLSX
                </button>
              </div>
            </div>

            {/* Filter controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
              <div>
                <input
                  type="text"
                  placeholder="Search email or domain..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none text-white"
                />
              </div>
              <div>
                <select
                  value={fileFilter}
                  onChange={(e) => setFileFilter(e.target.value)}
                  className="w-full px-3 py-1.5 bg-gray-900 border border-gray-700 rounded-lg text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none text-gray-300"
                >
                  <option value="">All Source Files ({uniqueSourceFiles.length})</option>
                  {uniqueSourceFiles.map(fn => (
                    <option key={fn} value={fn}>{fn}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Selection Bar */}
            {filteredEmails.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 mb-2 bg-gray-900/70 border border-gray-800 rounded-lg text-xs">
                <span className="text-gray-300">
                  Checked: <strong className="text-teal-300 font-mono">{checkedFilteredEmails.length.toLocaleString()}</strong> / {filteredEmails.length.toLocaleString()}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSelectAllFilteredEmails}
                    className="px-2 py-0.5 rounded bg-teal-900/40 hover:bg-teal-800 text-teal-300 border border-teal-700/50 text-[11px] font-semibold transition"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={handleUncheckAllFilteredEmails}
                    className="px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white border border-gray-700 text-[11px] font-semibold transition"
                  >
                    Uncheck All
                  </button>
                </div>
              </div>
            )}

            {/* Table Area with Paginated Rendering */}
            <div className="flex-1 overflow-x-auto">
              {filteredEmails.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center h-full">
                  <XCircleIcon className="w-10 h-10 text-gray-500 mb-2" />
                  <p className="text-gray-400 text-xs">No emails found matching your filters.</p>
                </div>
              ) : (
                <div className="max-h-[340px] overflow-x-auto overflow-y-auto pr-1 custom-scrollbar">
                  <table className="w-full border-collapse text-left text-xs min-w-[680px]">
                    <thead className="sticky top-0 bg-gray-900/95 backdrop-blur-sm z-10">
                      <tr className="border-b border-gray-800 text-gray-400 font-semibold uppercase tracking-wider">
                        <th className="py-2.5 px-2.5 w-9">
                          <input
                            type="checkbox"
                            checked={allFilteredChecked}
                            onChange={() => (allFilteredChecked ? handleUncheckAllFilteredEmails() : handleSelectAllFilteredEmails())}
                            title={allFilteredChecked ? 'Uncheck all filtered rows' : 'Select all filtered rows'}
                            className="rounded border-gray-600 bg-gray-900 text-teal-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                          />
                        </th>
                        <th className="py-2.5 px-3">Email Address</th>
                        <th className="py-2.5 px-3">Domain</th>
                        <th className="py-2.5 px-3">Source Document(s)</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800">
                      {paginatedEmails.map(item => {
                        const checked = isEmailChecked(item.email);
                        return (
                        <tr key={item.email} className={`hover:bg-gray-800/30 transition-colors ${!checked ? 'opacity-50' : ''}`}>
                          <td className="py-2 px-2.5 w-9">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleEmail(item.email)}
                              className="rounded border-gray-600 bg-gray-900 text-teal-500 focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 font-semibold text-gray-100 select-all truncate max-w-[180px]" title={item.email}>
                            {item.email}
                          </td>
                          <td className="py-2 px-3 text-gray-400 select-all font-mono text-[11px]">
                            {item.domain}
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex flex-wrap gap-1 max-w-[200px]">
                              {item.sourceFiles.map(src => (
                                <span key={src} className="inline-block px-1.5 py-0.5 bg-gray-700/80 text-gray-300 rounded text-[10px] truncate max-w-[120px]" title={src}>
                                  {src}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              onClick={() => handleRemoveEmail(item.email)}
                              className="text-gray-500 hover:text-red-400 p-1 rounded transition-colors"
                              title="Delete Email"
                            >
                              <XCircleIcon className="w-3.5 h-3.5" />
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

            {/* Pagination Footer */}
            {filteredEmails.length > 0 && (
              <div className="border-t border-gray-800 pt-3 mt-3 flex flex-wrap items-center justify-between text-xs text-gray-400 gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <span>
                    Showing <strong className="text-gray-200">{(currentPage - 1) * pageSize + 1}</strong> - <strong className="text-gray-200">{Math.min(currentPage * pageSize, filteredEmails.length)}</strong> of <strong className="text-teal-400 font-mono">{filteredEmails.length.toLocaleString()}</strong> unique emails
                  </span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="bg-gray-900 border border-gray-700 text-gray-300 text-xs rounded px-1.5 py-0.5"
                  >
                    <option value={25}>25 / page</option>
                    <option value={50}>50 / page</option>
                    <option value={100}>100 / page</option>
                    <option value={250}>250 / page</option>
                  </select>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setCurrentPage(1)}
                      disabled={currentPage === 1}
                      className="px-2 py-0.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-30 rounded text-gray-300"
                    >
                      &laquo;
                    </button>
                    <button
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={currentPage === 1}
                      className="px-2 py-0.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-30 rounded text-gray-300"
                    >
                      &lsaquo;
                    </button>
                    <span className="font-mono text-gray-300 px-2">
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                      disabled={currentPage === totalPages}
                      className="px-2 py-0.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-30 rounded text-gray-300"
                    >
                      &rsaquo;
                    </button>
                    <button
                      onClick={() => setCurrentPage(totalPages)}
                      disabled={currentPage === totalPages}
                      className="px-2 py-0.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-30 rounded text-gray-300"
                    >
                      &raquo;
                    </button>
                  </div>
                )}
              </div>
            )}

          </div>
        </div>
      )}

      {/* Auto-Download Completion Modal */}
      <AutoDownloadFinishModal
        isOpen={showFinishModal}
        onClose={() => setShowFinishModal(false)}
        title="Folder Extractor"
        totalItems={extractedEmails.length}
        categoriesCount={1}
        autoDownloaded={wasAutoDownloaded}
        onDownloadZip={handleExportZip}
        onOpenSecretVault={handleOpenSecretVaultSave}
      />

      {/* Secret Cloud Vault Modal (AES-256-GCM) */}
      <SecretCloudVaultModal
        isOpen={showVaultModal}
        onClose={() => setShowVaultModal(false)}
        initialData={vaultInitialData}
        defaultVaultName={`Folder_Extracted_${extractedEmails.length}_Leads_${new Date().toISOString().slice(0, 10)}`}
        category="Folder Extractor"
        itemCount={vaultItemCount}
        onDataLoaded={(data, vaultName) => {
          if (Array.isArray(data)) {
            const items = data.map((e: any) => typeof e === 'string' ? e : e.email).filter(Boolean);
            handleLoadLeadsFromCloudDb(items.map((em: string) => ({ email: em, domain: em.split('@')[1] || '', source: 'Vault', isValid: true })));
          } else if (typeof data === 'object') {
            const all: string[] = [];
            Object.values(data).forEach((v: any) => {
              if (Array.isArray(v)) all.push(...v);
            });
            handleLoadLeadsFromCloudDb(all.map(em => ({ email: em, domain: em.split('@')[1] || '', source: 'Vault', isValid: true })));
          }
          showToast(`Loaded "${vaultName}" from Secret Cloud Vault!`);
        }}
      />

    </div>
  );
};
