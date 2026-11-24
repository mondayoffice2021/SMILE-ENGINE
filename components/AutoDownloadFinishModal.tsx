import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  FileArchive,
  FolderLock,
  Download,
  X,
  ArrowRight,
  Trash2,
  Database,
  HardDrive
} from 'lucide-react';
import {
  clearServerDatabase,
  deleteCloudFile,
  getServerStorageStats,
  type ServerStorageStats
} from '../services/cloudFilesClient';
import { useLeadStoragePreferences } from '../services/leadStoragePreferences';

export interface AutoDownloadFinishModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  totalItems: number;
  categoriesCount: number;
  autoDownloaded: boolean;
  onDownloadZip: () => void;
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
  const { autoClearDbOnNewRun, setAutoClearDbOnNewRun } = useLeadStoragePreferences();
  const [storageStats, setStorageStats] = useState<ServerStorageStats | null>(null);
  const [isDeletingLead, setIsDeletingLead] = useState(false);
  const [leadDeletedDone, setLeadDeletedDone] = useState(false);
  const [isClearingDb, setIsClearingDb] = useState(false);
  const [dbClearedDone, setDbClearedDone] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setLeadDeletedDone(false);
      setDbClearedDone(false);
      getServerStorageStats().then(setStorageStats);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDeleteCurrentLead = async () => {
    setIsDeletingLead(true);
    try {
      if (onDeleteUploadedLead) {
        await onDeleteUploadedLead();
      } else if (uploadedFileId) {
        await deleteCloudFile(uploadedFileId);
      }
      setLeadDeletedDone(true);
      const updated = await getServerStorageStats();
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
        setStorageStats(await getServerStorageStats());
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl overflow-hidden text-slate-100 max-h-[92vh] flex flex-col">
        {/* Header gradient banner */}
        <div className="p-5 bg-gradient-to-r from-emerald-950/60 via-slate-900 to-amber-950/40 border-b border-slate-800 flex items-start justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 shadow-lg shadow-emerald-500/10">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">{title} Finished!</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Successfully processed <strong className="text-emerald-400">{totalItems.toLocaleString()}</strong> records across <strong className="text-white">{categoriesCount}</strong> categories.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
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
            <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-700 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <FileArchive className="w-5 h-5 text-amber-400 shrink-0" />
                <div>
                  <span className="text-sm font-semibold text-white block">Download All as ZIP</span>
                  <span className="text-xs text-slate-400">Bundle all sorted categories into a single archive</span>
                </div>
              </div>
              <button
                onClick={onDownloadZip}
                className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors shadow-sm shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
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

            <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 hover:text-white pt-2 border-t border-rose-900/40">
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
              onClick={() => {
                onClose();
                onOpenSecretVault();
              }}
              className="w-full px-4 py-2 bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition-all"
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
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
