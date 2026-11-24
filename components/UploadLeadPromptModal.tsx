import React, { useState, useEffect } from 'react';
import { Cloud, Database, Trash2, X, ShieldCheck, Zap, HardDrive } from 'lucide-react';
import {
  useLeadStoragePreferences
} from '../services/leadStoragePreferences';

export interface UploadLeadPromptModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  itemDescription: string;
  /** Called when user chooses to upload leads to the server DB (and optionally clear old DB first) */
  onConfirmUpload: (options: { clearPreviousDb: boolean }) => void;
  /** Called when user chooses to process/load without saving lead files into the persistent server DB */
  onConfirmLocalOnly: (options: { clearPreviousDb: boolean }) => void;
  uploadButtonLabel?: string;
  localButtonLabel?: string;
}

export const UploadLeadPromptModal: React.FC<UploadLeadPromptModalProps> = ({
  isOpen,
  onClose,
  title = 'Upload Email Leads to Server?',
  itemDescription,
  onConfirmUpload,
  onConfirmLocalOnly,
  uploadButtonLabel = 'Yes, Upload & Process on Server',
  localButtonLabel = 'No, Run Without Saving to DB'
}) => {
  const {
    askBeforeUpload,
    autoClearDbOnNewRun,
    setAskBeforeUpload,
    setAutoClearDbOnNewRun
  } = useLeadStoragePreferences();

  const [clearDbFirst, setClearDbFirst] = useState<boolean>(autoClearDbOnNewRun);
  const [dontAskAgain, setDontAskAgain] = useState<boolean>(!askBeforeUpload);

  useEffect(() => {
    if (isOpen) {
      setClearDbFirst(autoClearDbOnNewRun);
      setDontAskAgain(!askBeforeUpload);
    }
  }, [isOpen, autoClearDbOnNewRun, askBeforeUpload]);

  if (!isOpen) return null;

  const applyPrefs = () => {
    setAutoClearDbOnNewRun(clearDbFirst);
    if (dontAskAgain) {
      setAskBeforeUpload(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="relative w-full max-w-lg bg-slate-900 border border-indigo-500/40 rounded-2xl shadow-2xl overflow-hidden text-slate-100">
        {/* Header */}
        <div className="p-5 bg-gradient-to-r from-indigo-950/70 via-slate-900 to-slate-900 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-indigo-500/20 border border-indigo-500/40 text-indigo-400 shrink-0">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">{title}</h3>
              <p className="text-xs text-slate-400 mt-0.5">{itemDescription}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Explanation & Space-Saving Options */}
        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            Do you want to upload this email lead list to the server database before processing?
            Uploading lets the server stream and sort massive lists at full speed across tabs, or you can run without permanently storing the lead file in the database.
          </p>

          <div className="space-y-2.5 p-3.5 rounded-xl bg-slate-950/70 border border-slate-800">
            <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-200 hover:text-white">
              <input
                type="checkbox"
                checked={clearDbFirst}
                onChange={(e) => setClearDbFirst(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-800 text-rose-500 focus:ring-rose-500 w-4 h-4"
              />
              <div>
                <span className="font-semibold flex items-center gap-1.5 text-rose-300">
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear previous database on every new run & upload (Save Space)
                </span>
                <span className="text-[11px] text-slate-400 block mt-0.5">
                  Automatically deletes old uploaded lead files, temp chunks, and checkpoints before saving or running new ones.
                </span>
              </div>
            </label>

            <label className="flex items-center gap-2.5 cursor-pointer text-xs text-slate-400 hover:text-slate-200 pt-1 border-t border-slate-800/80">
              <input
                type="checkbox"
                checked={dontAskAgain}
                onChange={(e) => setDontAskAgain(e.target.checked)}
                className="rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500 w-3.5 h-3.5"
              />
              <span>Remember choice & upload automatically next time (don&apos;t ask again)</span>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                applyPrefs();
                onConfirmUpload({ clearPreviousDb: clearDbFirst });
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/25 transition"
            >
              <Zap className="w-4 h-4" />
              <span>{uploadButtonLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAutoClearDbOnNewRun(clearDbFirst);
                onConfirmLocalOnly({ clearPreviousDb: clearDbFirst });
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 text-xs font-semibold flex items-center justify-center gap-2 transition"
            >
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <span>{localButtonLabel}</span>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-slate-800/50 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            You can toggle &quot;Ask Before Upload&quot; anytime in Cloud File Repository.
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded text-slate-300 hover:text-white hover:bg-slate-700/60 transition"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};
