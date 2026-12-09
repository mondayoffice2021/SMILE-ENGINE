import React, { useState, useRef } from 'react';
import {
  Upload,
  X,
  Layers,
  HelpCircle,
  Plus,
} from 'lucide-react';
import { SmtpRelay } from '../types';

interface BulkSmtpModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddRelays?: (relays: SmtpRelay[]) => void;
  onImportBulk?: (relays: SmtpRelay[]) => void;
  showToast: (msg: string) => void;
}

export const BulkSmtpModal: React.FC<BulkSmtpModalProps> = ({
  isOpen,
  onClose,
  onAddRelays,
  onImportBulk,
  showToast,
}) => {
  const [inputText, setInputText] = useState('');
  const [defaultLimit, setDefaultLimit] = useState(10000);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleLoadFile = async (file: File) => {
    try {
      const text = await file.text();
      if (!text.trim()) {
        showToast('The selected SMTP file is empty.');
        return;
      }
      setInputText((prev) => (prev.trim() ? `${prev.trim()}\n${text.trim()}` : text.trim()));
      const lineCount = text.split(/\r?\n/).filter((l) => l.trim().length > 5 && !l.trim().startsWith('#')).length;
      showToast(`Loaded ${lineCount} line(s) from "${file.name}".`);
    } catch {
      showToast('Could not read the selected file.');
    }
  };

  const detectProviderFromHost = (host: string): SmtpRelay['provider'] => {
    const h = host.toLowerCase();
    if (h.includes('gmail') || h.includes('google')) return 'gmail';
    if (h.includes('office365') || h.includes('outlook')) return 'outlook';
    if (h.includes('sendgrid')) return 'sendgrid';
    if (h.includes('amazonaws') || h.includes('ses')) return 'ses';
    if (h.includes('mailgun')) return 'mailgun';
    if (h.includes('brevo') || h.includes('sendinblue')) return 'brevo';
    if (h.includes('postmark')) return 'postmark';
    if (h.includes('zoho')) return 'zoho';
    if (h.includes('yahoo')) return 'yahoo';
    return 'custom';
  };

  const handleParseAndImport = () => {
    if (!inputText.trim()) {
      showToast('Please paste one or more SMTP server configurations.');
      return;
    }

    const lines = inputText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const parsedRelays: SmtpRelay[] = [];
    let failedLines = 0;

    for (const line of lines) {
      // Ignore comment lines
      if (line.startsWith('#') || line.startsWith('//')) continue;

      let host = '';
      let port = 587;
      let user = '';
      let pass = '';
      let quota = defaultLimit;

      // Format 1: host:port:user:pass:quota OR host:port:user:pass
      if (line.includes(':')) {
        const parts = line.split(':');
        if (parts.length >= 4) {
          host = parts[0].trim();
          port = parseInt(parts[1].trim()) || 587;
          user = parts[2].trim();
          // The password may contain colons if poorly escaped, but usually parts[3]
          pass = parts[3].trim();
          if (parts[4]) {
            const parsedQuota = parseInt(parts[4].trim());
            if (!isNaN(parsedQuota) && parsedQuota > 0) quota = parsedQuota;
          }
        } else if (line.includes('@')) {
          // Format 2: user:pass@host:port
          try {
            const atIndex = line.indexOf('@');
            const authPart = line.substring(0, atIndex);
            const hostPart = line.substring(atIndex + 1);

            const [u, p] = authPart.split(':');
            const [h, prt] = hostPart.split(':');

            if (u && p && h) {
              user = u.trim();
              pass = p.trim();
              host = h.trim();
              port = parseInt(prt?.trim()) || 587;
            }
          } catch {
            failedLines++;
            continue;
          }
        } else if (line.includes(',')) {
          // Format 3: CSV: host,port,user,pass,quota
          const parts = line.split(',').map(p => p.trim());
          if (parts.length >= 4) {
            host = parts[0];
            port = parseInt(parts[1]) || 587;
            user = parts[2];
            pass = parts[3];
            if (parts[4]) quota = parseInt(parts[4]) || defaultLimit;
          }
        }
      }

      if (host && user && pass) {
        // Auto-detect secure: port 465 is SSL/TLS, 587/25 is STARTTLS
        const secure = port === 465;

        const provider = detectProviderFromHost(host);
        const name = `${provider.toUpperCase()} (${user.split('@')[0]})`;

        parsedRelays.push({
          id: `relay-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
          name,
          host,
          port,
          secure,
          user,
          pass,
          provider,
          dailyQuota: quota,
          sentCount: 0,
          errorCount: 0,
          weight: 1,
          status: 'active',
          senderName: user.split('@')[0],
          fromEmail: user,
        });
      } else {
        failedLines++;
      }
    }

    if (parsedRelays.length === 0) {
      showToast('Could not recognize any valid SMTP configurations. Please check formatting.');
      return;
    }

    const importer = onImportBulk || onAddRelays;
    if (importer) {
      importer(parsedRelays);
    }
    showToast(`Successfully added ${parsedRelays.length} SMTP relay(s) to the rotational pool!`);
    if (failedLines > 0) {
      showToast(`Notice: ${failedLines} line(s) could not be parsed.`);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden text-slate-200">
        {/* Header */}
        <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-900 border border-slate-700 flex items-center justify-center text-blue-400">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">Bulk Import SMTP Servers</h3>
              <p className="text-xs text-slate-400">
                Load multiple SMTP relays from paste or file — each sends up to its individual limit
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bulk import"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 text-xs">
          {/* Instructions */}
          <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 space-y-1.5 text-slate-300">
            <span className="font-medium text-slate-200 flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5 text-blue-400" />
              Supported line formats (one server per line · optional per-server limit overrides default):
            </span>
            <ul className="text-[11px] space-y-1 font-mono text-slate-400 list-disc list-inside">
              <li><code className="text-slate-200">host:port:username:password:limit</code> (e.g. smtp.mailgun.org:587:user@domain:pass:10000)</li>
              <li><code className="text-slate-200">host:port:username:password</code> (uses default limit below)</li>
              <li><code className="text-slate-200">username:password@host:port</code> (e.g. user:pass@mail.server.com:465)</li>
              <li><code className="text-slate-200">host,port,username,password,limit</code> (CSV format)</li>
            </ul>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-300">
                  SMTP accounts
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.csv,.tsv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleLoadFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-950 hover:bg-slate-800 border border-slate-700 rounded-md text-[11px] font-medium text-slate-200 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3 h-3 text-slate-400" />
                  <span>Load .txt / .csv</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">Default limit per server:</span>
                <input
                  type="number"
                  min={1}
                  max={250000}
                  value={defaultLimit}
                  onChange={(e) => setDefaultLimit(Math.max(1, Math.min(250000, parseInt(e.target.value, 10) || 10000)))}
                  className="w-24 px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white font-mono tabular-nums text-right"
                />
                <span className="text-[11px] text-slate-400">emails</span>
              </div>
            </div>

            <textarea
              rows={8}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={'smtp.mailgun.org:587:user1@domain.com:secret1:15000\nsmtp-relay.brevo.com:587:user2@domain.com:secret2:15000\nsmtp.sendgrid.net:587:apikey:SG.xxxxx:20000'}
              className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-xl font-mono text-xs text-white placeholder-slate-600 focus:outline-none focus:border-blue-500 leading-relaxed resize-y"
            />
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-800">
            <span className="text-[11px] text-slate-400 tabular-nums">
              {inputText.split(/\r?\n/).filter((l) => l.trim().length > 5 && !l.trim().startsWith('#')).length} line(s) detected
            </span>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleParseAndImport}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-medium text-xs rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Servers to Pool</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
