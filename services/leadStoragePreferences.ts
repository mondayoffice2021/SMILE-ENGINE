import { useState, useEffect } from 'react';
import { clearServerDatabase, deleteCloudFile } from './cloudFilesClient';

const SAVE_TO_CLOUD_KEY = 'smile_save_to_cloud';
const ASK_BEFORE_UPLOAD_KEY = 'smile_ask_before_upload';
const AUTO_CLEAR_DB_KEY = 'smile_auto_clear_db_on_run';
const AUTO_CLEAR_AFTER_PROCESS_KEY = 'smile_auto_clear_after_process';
const AUTO_CLEAR_AFTER_DOWNLOAD_KEY = 'smile_auto_clear_after_download';
const PREF_EVENT = 'smile-lead-storage-prefs-changed';

export interface LeadStoragePreferences {
  /** Default FALSE: Do not save leads to cloud repository unless explicitly checked by user */
  saveToCloud: boolean;
  /** Default FALSE: Do not prompt to save in cloud unless user enables prompting */
  askBeforeUpload: boolean;
  /** Default TRUE: Automatically clear any saved/temp cloud data after processing ends */
  autoClearAfterProcess: boolean;
  /** Default TRUE: Automatically clear any saved/temp cloud data after downloading exported file */
  autoClearAfterDownload: boolean;
  /** Default TRUE: Clear previous DB on every new run & upload */
  autoClearDbOnNewRun: boolean;
}

function readBoolPref(key: string, defaultValue: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return defaultValue;
    return raw === 'true';
  } catch {
    return defaultValue;
  }
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function getLeadStoragePreferences(): LeadStoragePreferences {
  return {
    saveToCloud: readBoolPref(SAVE_TO_CLOUD_KEY, false),
    askBeforeUpload: readBoolPref(ASK_BEFORE_UPLOAD_KEY, false),
    autoClearAfterProcess: readBoolPref(AUTO_CLEAR_AFTER_PROCESS_KEY, true),
    autoClearAfterDownload: readBoolPref(AUTO_CLEAR_AFTER_DOWNLOAD_KEY, true),
    autoClearDbOnNewRun: readBoolPref(AUTO_CLEAR_DB_KEY, true)
  };
}

export function setSaveToCloudPref(value: boolean): void {
  writeBoolPref(SAVE_TO_CLOUD_KEY, value);
}

export function setAskBeforeUploadPref(value: boolean): void {
  writeBoolPref(ASK_BEFORE_UPLOAD_KEY, value);
}

export function setAutoClearAfterProcessPref(value: boolean): void {
  writeBoolPref(AUTO_CLEAR_AFTER_PROCESS_KEY, value);
}

export function setAutoClearAfterDownloadPref(value: boolean): void {
  writeBoolPref(AUTO_CLEAR_AFTER_DOWNLOAD_KEY, value);
}

export function setAutoClearDbPref(value: boolean): void {
  writeBoolPref(AUTO_CLEAR_DB_KEY, value);
}

export async function runPostProcessCloudCleanup(opts?: {
  fileId?: string | null;
  onCleared?: () => void;
  showToast?: (msg: string) => void;
}): Promise<boolean> {
  const prefs = getLeadStoragePreferences();
  if (!prefs.autoClearAfterProcess) return false;
  try {
    if (opts?.fileId && !opts.fileId.startsWith('tmp_')) {
      await deleteCloudFile(opts.fileId);
    }
    const res = await clearServerDatabase();
    opts?.onCleared?.();
    if (res && (res.deletedCloudFiles > 0 || res.deletedTempFiles > 0 || res.freedBytes > 0)) {
      opts?.showToast?.(`Processing finished — cleared saved cloud data (${res.freedFormatted} freed).`);
    }
    return true;
  } catch {
    return false;
  }
}

export async function runPostDownloadCloudCleanup(opts?: {
  onCleared?: () => void;
  showToast?: (msg: string) => void;
}): Promise<boolean> {
  const prefs = getLeadStoragePreferences();
  if (!prefs.autoClearAfterDownload) return false;
  try {
    const res = await clearServerDatabase();
    opts?.onCleared?.();
    if (res && (res.deletedCloudFiles > 0 || res.deletedTempFiles > 0 || res.freedBytes > 0)) {
      opts?.showToast?.(`Download complete — cleared saved cloud data (${res.freedFormatted} freed).`);
    }
    return true;
  } catch {
    return false;
  }
}

export function useLeadStoragePreferences() {
  const [prefs, setPrefs] = useState<LeadStoragePreferences>(() => getLeadStoragePreferences());

  useEffect(() => {
    const sync = () => setPrefs(getLeadStoragePreferences());
    window.addEventListener(PREF_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(PREF_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return {
    saveToCloud: prefs.saveToCloud,
    askBeforeUpload: prefs.askBeforeUpload,
    autoClearAfterProcess: prefs.autoClearAfterProcess,
    autoClearAfterDownload: prefs.autoClearAfterDownload,
    autoClearDbOnNewRun: prefs.autoClearDbOnNewRun,
    setSaveToCloud: setSaveToCloudPref,
    setAskBeforeUpload: setAskBeforeUploadPref,
    setAutoClearAfterProcess: setAutoClearAfterProcessPref,
    setAutoClearAfterDownload: setAutoClearAfterDownloadPref,
    setAutoClearDbOnNewRun: setAutoClearDbPref
  };
}
