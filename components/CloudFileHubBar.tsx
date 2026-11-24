import React, { useState, useEffect, useRef } from 'react';
import {
  Cloud,
  Upload,
  ArrowRight,
  Trash2,
  HardDrive,
  RefreshCw,
  CheckCircle2,
  Database
} from 'lucide-react';
import {
  listCloudFiles,
  uploadToCloudFiles,
  deleteCloudFile,
  getServerStorageStats,
  clearServerDatabase,
  type CloudFileRecord,
  type ServerStorageStats
} from '../services/cloudFilesClient';
import { useLeadStoragePreferences } from '../services/leadStoragePreferences';

export interface CloudFileHubBarProps {
  currentTabName: string;
  sourceTabId: string;
  activeFileId?: string | null;
  activeFileName?: string | null;
  onSelectFile: (file: CloudFileRecord) => void;
  onDatabaseCleared?: () => void;
  showToast: (msg: string) => void;
  compact?: boolean;
}

export const CloudFileHubBar: React.FC<CloudFileHubBarProps> = ({
  currentTabName,
  sourceTabId,
  activeFileId,
  activeFileName,
  onSelectFile,
  onDatabaseCleared,
  showToast,
  compact = false
}) => {
  const [cloudFiles, setCloudFiles] = useState<CloudFileRecord[]>([]);
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadPercent, setUploadPercent] = useState<number>(0);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(false);
  const [storageStats, setStorageStats] = useState<ServerStorageStats | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState<boolean>(false);
  const [isClearingDb, setIsClearingDb] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const {
    askBeforeUpload,
    autoClearDbOnNewRun,
    setAskBeforeUpload,
    setAutoClearDbOnNewRun
  } = useLeadStoragePreferences();

  const loadFiles = async () => {
    setIsLoadingList(true);
    try {
      const [files, stats] = await Promise.all([listCloudFiles(), getServerStorageStats()]);
      setCloudFiles(files);
      setStorageStats(stats);
      if (files.length > 0 && (!selectedFileId || !files.some(f => f.id === selectedFileId))) {
        setSelectedFileId(files[0].id);
      } else if (files.length === 0) {
        setSelectedFileId('');
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingList(false);
    }
  };

  useEffect(() => {
    loadFiles();
    const onStorageUpdated = () => {
      loadFiles();
    };
    window.addEventListener('smile-storage-updated', onStorageUpdated);
    return () => window.removeEventListener('smile-storage-updated', onStorageUpdated);
  }, []);

  // Update selected dropdown if activeFileId changes and refresh list if newly auto-uploaded
  useEffect(() => {
    if (activeFileId) {
      setSelectedFileId(activeFileId);
      if (!cloudFiles.some(f => f.id === activeFileId)) {
        loadFiles();
      }
    }
  }, [activeFileId]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    setUploadPercent(0);

    try {
      showToast(
        autoClearDbOnNewRun
          ? `Clearing old database & uploading ${file.name} to Cloud Server...`
          : `Uploading ${file.name} to Cloud Server Repository...`
      );
      const record = await uploadToCloudFiles(
        file,
        sourceTabId,
        (pct) => setUploadPercent(pct),
        autoClearDbOnNewRun
      );

      showToast(`Saved ${record.originalName} (${record.sizeFormatted}, ${record.totalLines.toLocaleString()} records) to Cloud Server!`);
      await loadFiles();
      setSelectedFileId(record.id);
      onSelectFile(record);
    } catch (err: any) {
      showToast(`Cloud Upload notice: ${err?.message || 'Failed to upload'}`);
    } finally {
      setIsUploading(false);
      setUploadPercent(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplySelected = () => {
    const found = cloudFiles.find(f => f.id === selectedFileId);
    if (!found) {
      showToast("Please select a cloud file first.");
      return;
    }
    onSelectFile(found);
    showToast(`Loaded "${found.originalName}" into ${currentTabName}!`);
  };

  const handleDeleteSelected = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectedFileId) return;
    const found = cloudFiles.find(f => f.id === selectedFileId);
    if (!found) return;

    const ok = await deleteCloudFile(selectedFileId);
    if (ok) {
      showToast(`Deleted "${found.originalName}" from Cloud Repository.`);
      if (activeFileId === selectedFileId) {
        onDatabaseCleared?.();
      }
      await loadFiles();
    } else {
      showToast("Failed to delete file.");
    }
  };

  const handleClearEntireDb = async () => {
    if (!confirmClearAll) {
      setConfirmClearAll(true);
      setTimeout(() => setConfirmClearAll(false), 4000);
      return;
    }
    setConfirmClearAll(false);
    setIsClearingDb(true);
    try {
      const res = await clearServerDatabase();
      await loadFiles();
      onDatabaseCleared?.();
      showToast(
        res
          ? `Cleared database (${res.deletedCloudFiles} files, freed ${res.freedFormatted}).`
          : 'Lead database cleared.'
      );
    } finally {
      setIsClearingDb(false);
    }
  };

  return (
    <div className={`p-3 rounded-xl bg-slate-900/90 border border-indigo-500/30 shadow-lg text-xs space-y-2.5 ${compact ? 'text-xs' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Cloud Files Title & Active Indicator */}
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <div className="p-2 rounded-lg bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center shrink-0">
            <Cloud className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-white text-xs flex items-center gap-1.5">
                Cloud File Repository
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  Shared Across All Tabs
                </span>
              </span>
              {storageStats && (
                <span className="px-2 py-0.2 rounded-full text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700 flex items-center gap-1">
                  <HardDrive className="w-3 h-3 text-indigo-400" />
                  DB: {storageStats.sizeFormatted} • {storageStats.cloudFilesCount} {storageStats.cloudFilesCount === 1 ? 'file' : 'files'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {activeFileName ? (
                <span className="text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  Active in {currentTabName}: <strong>{activeFileName}</strong>
                </span>
              ) : (
                "Upload once to the cloud server, use instantly anywhere in the app"
              )}
            </p>
          </div>
        </div>

        {/* Right: Cloud File Selector & Upload Controls */}
        <div className="flex items-center gap-2 flex-wrap ml-auto">
          {cloudFiles.length > 0 && (
            <div className="flex items-center gap-1.5">
              <select
                value={selectedFileId}
                onChange={(e) => setSelectedFileId(e.target.value)}
                className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500 max-w-[210px] sm:max-w-[260px] truncate"
              >
                {cloudFiles.map(f => (
                  <option key={f.id} value={f.id}>
                    {f.originalName} ({f.totalLines.toLocaleString()} records • {f.sizeFormatted})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleApplySelected}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition flex items-center gap-1 shadow-sm shadow-indigo-600/30"
                title="Load this cloud file into current tab"
              >
                <span>Use in {currentTabName}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleDeleteSelected}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 border border-slate-700 hover:border-rose-700/60 transition"
                title="Delete selected file from cloud repository"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Upload New File Button */}
          <div>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              accept=".txt,.csv,.xlsx,.xls,.log,.json"
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/40 font-semibold transition flex items-center gap-1.5 shadow-sm disabled:opacity-50"
              title="Upload file directly to the Cloud File Repository so it can be used anywhere"
            >
              {isUploading ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                  <span>Uploading {uploadPercent}%...</span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Upload to Cloud</span>
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={loadFiles}
            disabled={isLoadingList}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition"
            title="Refresh cloud files list"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingList ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Bottom Preferences & DB Space Cleanup Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80 text-[11px]">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 cursor-pointer text-slate-300 hover:text-white select-none">
            <input
              type="checkbox"
              checked={askBeforeUpload}
              onChange={(e) => {
                setAskBeforeUpload(e.target.checked);
                showToast(
                  e.target.checked
                    ? 'Enabled: Will ask before uploading leads to the server database.'
                    : 'Disabled: Will upload & run automatically without prompting.'
                );
              }}
              className="rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-0 w-3.5 h-3.5"
            />
            <span>Ask before uploading email leads</span>
          </label>

          <label className="flex items-center gap-1.5 cursor-pointer text-slate-300 hover:text-white select-none">
            <input
              type="checkbox"
              checked={autoClearDbOnNewRun}
              onChange={(e) => {
                setAutoClearDbOnNewRun(e.target.checked);
                showToast(
                  e.target.checked
                    ? 'Auto-Clear DB enabled: Previous leads & files will be cleared on every new run & upload to save space.'
                    : 'Auto-Clear DB disabled.'
                );
              }}
              className="rounded border-slate-600 bg-slate-800 text-rose-500 focus:ring-0 w-3.5 h-3.5"
            />
            <span className={autoClearDbOnNewRun ? 'text-rose-300 font-semibold' : ''}>
              Clear DB on every new run &amp; upload (Save Space)
            </span>
          </label>
        </div>

        <button
          type="button"
          onClick={handleClearEntireDb}
          disabled={isClearingDb}
          className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1.5 border transition ${
            confirmClearAll
              ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400 animate-pulse'
              : 'bg-slate-800/90 hover:bg-rose-950/60 text-rose-300 border-rose-500/30'
          }`}
          title="Delete all uploaded lead files, temp chunks, stored leads, and checkpoints from server database to free disk space"
        >
          <Database className="w-3 h-3" />
          <span>
            {isClearingDb
              ? 'Clearing DB...'
              : confirmClearAll
              ? 'Click Again to Confirm Clear All DB'
              : 'Clear Lead Database Now'}
          </span>
        </button>
      </div>
    </div>
  );
};
