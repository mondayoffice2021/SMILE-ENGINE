import { useState, useEffect } from 'react';

const ASK_BEFORE_UPLOAD_KEY = 'smile_ask_before_upload';
const AUTO_CLEAR_DB_KEY = 'smile_auto_clear_db_on_run';
const PREF_EVENT = 'smile-lead-storage-prefs-changed';

export interface LeadStoragePreferences {
  askBeforeUpload: boolean;
  autoClearDbOnNewRun: boolean;
}

export function getLeadStoragePreferences(): LeadStoragePreferences {
  try {
    const askRaw = localStorage.getItem(ASK_BEFORE_UPLOAD_KEY);
    const clearRaw = localStorage.getItem(AUTO_CLEAR_DB_KEY);
    return {
      // Default TRUE so user is explicitly asked before uploading email leads
      askBeforeUpload: askRaw === null ? true : askRaw === 'true',
      autoClearDbOnNewRun: clearRaw === 'true'
    };
  } catch {
    return { askBeforeUpload: true, autoClearDbOnNewRun: false };
  }
}

export function setAskBeforeUploadPref(value: boolean): void {
  try {
    localStorage.setItem(ASK_BEFORE_UPLOAD_KEY, value ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
}

export function setAutoClearDbPref(value: boolean): void {
  try {
    localStorage.setItem(AUTO_CLEAR_DB_KEY, value ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent(PREF_EVENT));
  } catch {}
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
    askBeforeUpload: prefs.askBeforeUpload,
    autoClearDbOnNewRun: prefs.autoClearDbOnNewRun,
    setAskBeforeUpload: setAskBeforeUploadPref,
    setAutoClearDbOnNewRun: setAutoClearDbPref
  };
}
