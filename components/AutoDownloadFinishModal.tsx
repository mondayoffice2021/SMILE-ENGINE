import React, { useState, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  FileArchive,
  FolderLock,
  Download,
  X,
  ArrowRight,
  Trash2,
  Database,
  HardDrive,
  Loader2
} from 'lucide-react';
import {
  clearServerDatabase,
  deleteCloudFile,
  getServerStorageStats,
  type ServerStorageStats
} from '../services/cloudFilesClient';
import {
  useLeadStoragePreferences,
  runPostDownloadCloudCleanup
} from '../services/leadStoragePreferences';

export interface AutoDownloadFinishModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  totalItems: number;
  categoriesCount: number;
  autoDownloaded: boolean;
  onDownloadZip: (onProgress?: (pct: number) => void) => Promise<void> | void;
  onOpenSecretVault: () => void;
  uploadedFileId?: string | null;
  uploadedFileName?: string | null;
  onDeleteUploadedLead?: () => Promise<void> | void;
  onDatabaseCleared?: () => void;
  showToast?: (msg: string) => void;
}

export const AutoDownloadFinishModal: React.FC<AutoDownloadFinishModalProps> = ({
  isOpen,
  onClose,
  title,
  totalItems,
  categoriesCount,
  autoDownloaded,
  onDownloadZip,
  onOpenSecretVault,
  uploadedFileId,
  uploadedFileName,
  onDeleteUploadedLead,
  onDatabaseCleared,
  showToast
}) => {
  const {
    autoClearDbOnNewRun,
    autoClearAfterDownload,
    setAutoClearDbOnNewRun,
    setAutoClearAfterDownload
  } = useLeadStoragePreferences();
  const [storageStats, setStorageStats] = useState<ServerStorageStats | null>(null);
  const [isDeletingLead, setIsDeletingLead] = useState(false);
  const [leadDeletedDone, setLeadDeletedDone] = useState(false);
  const [isClearingDb, setIsClearingDb] = useState(false);
  const [dbClearedDone, setDbClearedDone] = useState(false);
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [downloadDone, setDownloadDone] = useState(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLeadDeletedDone(false);
    setDbClearedDone(false);
    setIsDownloadingZip(false);
    setDownloadProgress(null);
    setDownloadDone(false);

    getServerStorageStats()
      .then((stats) => {
        if (active) setStorageStats(stats);
      })
      .catch(() => {});

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      active = false;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDownloadClick = async () => {
    if (isDownloadingZip) return;
    setIsDownloadingZip(true);
    setDownloadProgress(0);
    setDownloadDone(false);
    // Let the browser paint the loading state before ZIP generation starts
    await new Promise((r) => setTimeout(r, 25));
    try {
      await onDownloadZip((pct) => {
        setDownloadProgress(Math.max(0, Math.min(100, Math.round(pct))));
      });
      setDownloadDone(true);
      const cleaned = await runPostDownloadCloudCleanup({
        onCleared: () => {
          setDbClearedDone(true);
          setLeadDeletedDone(true);
          onDatabaseCleared?.();
        },
        showToast
      });
      if (cleaned) {
        setStorageStats(await getServerStorageStats().catch(() => null));
      }
    } catch (err: any) {
      showToast?.(err?.message || 'Failed to build ZIP archive. Please try again.');
    } finally {
      setIsDownloadingZip(false);
      setDownloadProgress(null);
    }
  };

  const handleDeleteCurrentLead = async () => {
    setIsDeletingLead(true);
    try {
      if (onDeleteUploadedLead) {
        await onDeleteUploadedLead();
      } else if (uploadedFileId) {
        await deleteCloudFile(uploadedFileId);
      }
      setLeadDeletedDone(true);
      const updated = await getServerStorageStats().catch(() => null);
      setStorageStats(updated);
      showToast?.('Processed lead file deleted from server to save space. Results remain visible until you start a new run.');
    } finally {
      setIsDeletingLead(false);
    }
  };

  const handleClearEntireDb = async () => {
    setIsClearingDb(true);
    try {
      const res = await clearServerDatabase();
      setDbClearedDone(true);
      setLeadDeletedDone(true);
      if (res?.stats) {
        setStorageStats(res.stats);
      } else {
        setStorageStats(await getServerStorageStats().catch(() => null));
      }
      onDatabaseCleared?.();
      showToast?.(
        res
          ? `Database cleared! Freed ${res.freedFormatted} (${res.deletedCloudFiles} files, ${res.deletedTempFiles} temp files).`
          : 'Lead database cleared to save space.'
      );
    } finally {
      setIsClearingDb(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/80"
      role="dialog"
      aria-modal="true"
      aria-labelledby="finish-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="relative w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden text-slate-100 max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header gradient banner */}
        <div className="p-5 bg-gradient-to-r from-emerald-950/60 via-slate-900 to-amber-950/40 border-b border-slate-800 flex items-start justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 shadow-lg shadow-emerald-500/10">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 id="finish-modal-title" className="text-lg font-bold text-white">{title} Finished!</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Successfully processed <strong className="text-emerald-400">{totalItems.toLocaleString()}</strong> records across <strong className="text-white">{categoriesCount.toLocaleString()}</strong> categories.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status & Options */}
        <div className="p-5 space-y-3.5 overflow-y-auto custom-scrollbar">
          {autoDownloaded ? (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center gap-3">
              <FileArchive className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="text-xs">
                <span className="font-semibold block text-sm">ZIP Auto-Downloaded!</span>
                All categorized files have been bundled and saved to your device.
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-700 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <FileArchive className="w-5 h-5 text-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <span className="text-sm font-semibold text-white block">
                      {downloadDone ? 'ZIP Download Started!' : 'Download All as ZIP'}
                    </span>
                    <span className="text-xs text-slate-400 block">
                      {isDownloadingZip
                        ? `Packaging ${categoriesCount.toLocaleString()} files (${downloadProgress ?? 0}%)...`
                        : autoClearAfterDownload
                        ? 'Bundles all files & auto-clears any saved cloud data after download'
                        : 'Bundle all sorted categories into a single archive'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadClick}
                  disabled={isDownloadingZip}
                  className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 disabled:cursor-wait text-black text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors shadow-sm shrink-0 cursor-pointer"
                >
                  {isDownloadingZip ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>{downloadProgress !== null && downloadProgress > 0 ? `${downloadProgress}%` : 'Zipping...'}</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>{downloadDone ? 'Download Again' : 'Download'}</span>
                    </>
                  )}
                </button>
              </div>
              {isDownloadingZip && (
                <div className="w-full bg-slate-900 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-amber-400 h-1.5 rounded-full transition-all duration-150"
                    style={{ width: `${Math.max(8, downloadProgress ?? 0)}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {/* Post-Sorting Lead Delete & Clear Database Option */}
          <div className="p-4 rounded-xl bg-rose-950/20 border border-rose-500/30 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="text-sm font-bold text-white">Delete Lead or Clear Database to Save Space?</span>
              </div>
              {storageStats && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-300 border border-slate-700 shrink-0 flex items-center gap-1">
                  <HardDrive className="w-3 h-3 text-rose-400" />
                  {storageStats.sizeFormatted} ({storageStats.cloudFilesCount} files)
                </span>
              )}
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Your sorted results stay on screen for export. You can delete the uploaded lead file now or auto-clear the server database on every new run and upload.
            </p>

            <div className="flex flex-wrap gap-2">
              {uploadedFileId && !leadDeletedDone && !dbClearedDone && (
                <button
                  type="button"
                  onClick={handleDeleteCurrentLead}
                  disabled={isDeletingLead}
                  className="flex-1 min-w-[170px] px-3 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDeletingLead ? 'Deleting Lead...' : `Delete "${uploadedFileName || 'Lead File'}"`}</span>
                </button>
              )}

              {!dbClearedDone ? (
                <button
                  type="button"
                  onClick={handleClearEntireDb}
                  disabled={isClearingDb}
                  className="flex-1 min-w-[170px] px-3 py-2 rounded-lg bg-slate-800 hover:bg-rose-950/70 text-rose-300 hover:text-rose-200 border border-rose-500/40 text-xs font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isClearingDb ? 'Clearing DB...' : 'Clear Entire Database Now'}</span>
                </button>
              ) : (
                <div className="w-full px-3 py-2 rounded-lg bg-emerald-950/40 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Server database space cleared cleanly!</span>
                </div>
              )}

              {leadDeletedDone && !dbClearedDone && (
                <div className="w-full px-3 py-1.5 rounded-lg bg-emerald-950/30 border border-emerald-500/30 text-emerald-300 text-[11px] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Uploaded lead file deleted from server disk.</span>
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-rose-900/40">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 hover:text-white">
                <input
                  type="checkbox"
                  checked={autoClearAfterDownload}
                  onChange={(e) => {
                    setAutoClearAfterDownload(e.target.checked);
                    showToast?.(
                      e.target.checked
                        ? 'Enabled: Cloud data clears automatically right after download.'
                        : 'Disabled: Cloud data remains after download.'
                    );
                  }}
                  className="rounded border-slate-600 bg-slate-800 text-emerald-500 focus:ring-emerald-500 w-3.5 h-3.5"
                />
                <span>Clear any saved cloud data right after file download</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 hover:text-white">
                <input
                  type="checkbox"
                  checked={autoClearDbOnNewRun}
                  onChange={(e) => {
                    setAutoClearDbOnNewRun(e.target.checked);
                    showToast?.(
                      e.target.checked
                        ? 'Auto-Clear DB enabled: database will automatically clear on every new run & upload.'
                        : 'Auto-Clear DB disabled.'
                    );
                  }}
                  className="rounded border-slate-600 bg-slate-800 text-rose-500 focus:ring-rose-500 w-3.5 h-3.5"
                />
                <span>Auto-clear database on every new run &amp; upload to save space</span>
              </label>
            </div>
          </div>

          {/* Secret Cloud Vault Prompt */}
          <div className="p-3.5 rounded-xl bg-gradient-to-r from-amber-950/30 to-slate-800 border border-amber-500/30 space-y-2.5">
            <div className="flex items-center gap-2">
              <FolderLock className="w-4 h-4 text-amber-400" />
              <span className="text-sm font-bold text-white">Save Secretly to Cloud Vault?</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Protect this finished dataset with AES-256-GCM encryption and a passphrase so you can retrieve it anytime without cluttering active files.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSecretVault();
              }}
              className="w-full px-4 py-2 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition-all cursor-pointer"
            >
              <FolderLock className="w-4 h-4" />
              Save Secretly to Cloud Vault (Name &amp; Password)
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-800/50 border-t border-slate-800 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-slate-700/70 hover:bg-slate-600 text-xs font-semibold text-slate-200 hover:text-white transition-colors cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
