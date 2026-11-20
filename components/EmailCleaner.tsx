
import React, { useState, useRef, useEffect } from 'react';
import DocumentArrowUpIcon from './icons/DocumentArrowUpIcon';
import FolderOpenIcon from './icons/FolderOpenIcon';
import ArrowPathIcon from './icons/ArrowPathIcon';
import CheckIcon from './icons/CheckIcon';
import XCircleIcon from './icons/XCircleIcon';
import FunnelIcon from './icons/FunnelIcon';
import JSZip from 'jszip';
import { classifyBusinessEmail } from '../services/businessEmailFilter';
import { extractEmailsFromFile } from '../services/fileService';
import { extractEmailsFromFiles } from '../services/folderEmailParser';
import { CloudFileHubBar } from './CloudFileHubBar';
import { uploadToCloudFiles, uploadTextToCloudFiles, type CloudFileRecord } from '../services/cloudFilesClient';
import { runServerProcessUntilDone } from '../services/serverProcessClient';

interface EmailCleanerProps {
  showToast: (msg: string) => void;
}

interface FilterResult {
  category: string;
  icon: string;
  emails: string[];
}

// 1. Public Domains List
const PUBLIC_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'yahoo.co.uk', 'yahoo.fr', 
  'hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'windowslive.com', 
  'aol.com', 'aim.com', 'icloud.com', 'me.com', 'mac.com',
  'protonmail.com', 'proton.me', 'pm.me', 'tutanota.com', 'tuta.io',
  'zoho.com', 'yandex.com', 'yandex.ru', 'mail.com', 'gmx.com', 'gmx.de',
  'comcast.net', 'sbcglobal.net', 'verizon.net', 'att.net', 'cox.net',
  'bellsouth.net', 'charter.net', 'earthlink.net', 'optonline.net',
  'qq.com', '163.com', '126.com', 'sina.com', 'aliyun.com',
  'naver.com', 'daum.net', 'hanmail.net',
  'web.de', 'freenet.de', 't-online.de', 'libero.it', 'virgilio.it',
  'orange.fr', 'wanadoo.fr', 'sfr.fr', 'free.fr', 'laposte.net',
  'uol.com.br', 'bol.com.br', 'terra.com.br', 'ig.com.br'
]);

// 2. Banking Keywords (Simple heuristic)
const BANK_KEYWORDS = [
  'bank', 'banco', 'banking', 'credit', 'union', 'capital', 'finance', 'invest',
  'chase', 'fargo', 'citi', 'hsbc', 'barclays', 'santander', 'ubs', 'db', 
  'sc.com', 'pnc', 'usbank', 'truist', 'schwab', 'fidelity', 'vanguard',
  'paypal', 'stripe', 'visa', 'mastercard', 'amex', 'americanexpress', 'wallet', 'crypto'
];

const EmailCleaner: React.FC<EmailCleanerProps> = ({ showToast }) => {
  const [inputText, setInputText] = useState('');
  const [results, setResults] = useState<FilterResult[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [largeFileMode, setLargeFileMode] = useState(false);
  const [cloudFileId, setCloudFileId] = useState<string | null>(null);
  const [cloudFilename, setCloudFilename] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const rawFileContent = useRef<string | null>(null);
  const lastUploadedTextRef = useRef<string>('');

  // Auto-upload pasted text to server disk so processing runs directly on the server
  useEffect(() => {
    if (largeFileMode || isProcessing) return;
    const trimmed = inputText.trim();
    if (!trimmed || trimmed === lastUploadedTextRef.current || !trimmed.includes('@')) return;

    const timer = setTimeout(async () => {
      try {
        lastUploadedTextRef.current = trimmed;
        const record = await uploadTextToCloudFiles(trimmed, 'email-cleaner', `cleaner_paste_${new Date().toISOString().slice(0, 10)}.txt`);
        setCloudFileId(record.id);
        setCloudFilename(record.originalName);
      } catch {
        // Fallback smoothly on demand when Clean List runs
      }
    }, 700);

    return () => clearTimeout(timer);
  }, [inputText, largeFileMode, isProcessing]);

  const handleSelectCloudFile = (cloudFile: CloudFileRecord) => {
    setCloudFileId(cloudFile.id);
    setCloudFilename(cloudFile.originalName);
    setLargeFileMode(true);
    rawFileContent.current = null;
    setInputText(
      `[SHARED CLOUD FILE: ${cloudFile.originalName}]\n` +
      `Status: Stored on Server Repository (${cloudFile.sizeFormatted} • ${cloudFile.totalLines.toLocaleString()} records)\n\n` +
      `Preview (first 10 items):\n${cloudFile.previewLines.slice(0, 10).join('\n')}\n` +
      `...plus ${Math.max(0, cloudFile.totalLines - 10).toLocaleString()} more lines ready on server!\n\n` +
      `Ready to clean on server!`
    );
  };

  const handleFolderChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (files && files.length > 0) {
      setIsProcessing(true);
      setStatusText(`Scanning folder (${files.length} files)...`);
      try {
        const { emails, fileCount } = await extractEmailsFromFiles(files);
        if (emails.length === 0) {
          showToast("No emails found across files in selected folder.");
        } else {
          setStatusText('Uploading extracted folder list to server...');
          const joined = emails.join('\n');
          try {
            const record = await uploadTextToCloudFiles(joined, 'email-cleaner', `folder_${fileCount}_files.txt`);
            setCloudFileId(record.id);
            setCloudFilename(record.originalName);
          } catch {}

          const isLarge = emails.length > 800;
          setLargeFileMode(isLarge);
          if (isLarge) {
            rawFileContent.current = joined;
            setInputText(`[FOLDER UPLOADED TO SERVER]\nFiles Scanned: ${fileCount}\nEmails Found: ${emails.length.toLocaleString()}\n\nReady to clean directly on server.`);
          } else {
            rawFileContent.current = null;
            lastUploadedTextRef.current = joined;
            setInputText(joined);
          }
          showToast(`Extracted & uploaded ${emails.length.toLocaleString()} emails from ${fileCount} files to server!`);
        }
      } catch (e: any) {
        showToast("Error extracting emails from folder.");
      } finally {
        setIsProcessing(false);
        setStatusText('');
        if (folderInputRef.current) folderInputRef.current.value = '';
      }
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsProcessing(true);
    setStatusText(`Uploading ${file.name} to Server...`);
    try {
      const cloudRes = await uploadToCloudFiles(file, 'email-cleaner', (pct) => {
        setStatusText(`Uploading ${file.name} to Server (${pct}%)...`);
      });

      setCloudFileId(cloudRes.id);
      setCloudFilename(cloudRes.originalName);
      setLargeFileMode(true);
      rawFileContent.current = null;

      setInputText(
        `[CLOUD FILE STORED: ${cloudRes.originalName}]\n` +
        `Status: Saved on Server (${cloudRes.sizeFormatted} • ${cloudRes.totalLines.toLocaleString()} records)\n\n` +
        `Preview (first 10 items):\n${cloudRes.previewLines.slice(0, 10).join('\n')}\n` +
        `...plus ${Math.max(0, cloudRes.totalLines - 10).toLocaleString()} more lines ready on server!\n\n` +
        `Ready to clean on server!`
      );
      showToast(`Auto-uploaded ${cloudRes.originalName} (${cloudRes.totalLines.toLocaleString()} records) to server!`);
    } catch (uploadErr: any) {
      try {
        const emails = await extractEmailsFromFile(file, {
          onProgress: (stats) => setStatusText(`Streaming ${file.name} (${stats.percent}%) — ${stats.emailsFound.toLocaleString()} found`)
        });

        if (emails.length === 0) {
          showToast("No emails found in the uploaded file.");
          return;
        }

        const isLarge = file.size > 150 * 1024 || emails.length > 800;
        setLargeFileMode(isLarge);
        if (isLarge) {
          rawFileContent.current = emails.join('\n');
          setInputText(
            `[LARGE FILE LOADED]\nName: ${file.name}\nUnique Emails: ${emails.length.toLocaleString()}\nSize: ${(file.size / 1024 / 1024).toFixed(2)} MB\n\nContent hidden for performance. Ready to clean.`
          );
        } else {
          rawFileContent.current = null;
          setInputText(emails.join('\n'));
        }
        showToast(`Loaded ${emails.length.toLocaleString()} unique emails from ${file.name}.`);
      } catch (err: any) {
        showToast(err?.message || "Failed to read file.");
      }
    } finally {
      setIsProcessing(false);
      setStatusText('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const isFakeUsername = (username: string): boolean => {
    // 1. Too many numbers (e.g. john1928374)
    if ((username.match(/\d/g) || []).length > 4) return true;
    
    // 2. Long random looking alphanumeric string (e.g. a83f92k39d) without separators
    // Logic: Length > 7, contains numbers, contains letters, NO dots/underscores/dashes
    if (username.length > 7 && /^[a-z0-9]+$/i.test(username) && /[a-z]/i.test(username) && /[0-9]/.test(username)) {
       // Heuristic: if it looks like a hash
       return true;
    }

    // 3. Repeated patterns or specific bot keywords
    if (username.startsWith('noreply') || username.startsWith('no-reply') || username.startsWith('donotreply')) return true;
    if (/admin|test|temp|trash/i.test(username)) return false; // Allowed but suspicious? Keep for now.

    return false;
  };

  const isBankDomain = (domain: string): boolean => {
    const lower = domain.toLowerCase();
    return BANK_KEYWORDS.some(keyword => lower.includes(keyword));
  };

  const processEmails = async () => {
    const content = largeFileMode && rawFileContent.current ? rawFileContent.current : inputText;

    if (!cloudFileId && !content.trim()) {
      showToast("Please input emails or upload a file first.");
      return;
    }

    setIsProcessing(true);
    setStatusText('Auto-uploading & cleaning on server...');

    try {
      const rawToSend = !largeFileMode ? inputText : (rawFileContent.current || undefined);
      const task = await runServerProcessUntilDone<{ totalUnique: number; cleanCount: number; buckets: FilterResult[] }>(
        {
          mode: 'clean',
          fileId: cloudFileId,
          rawText: rawToSend,
          sourceTab: 'email-cleaner'
        },
        {
          onProgress: (t) => setStatusText(t.statusText)
        }
      );

      if (task.fileId) {
        setCloudFileId(task.fileId);
        setCloudFilename(task.filename);
        if (rawToSend) lastUploadedTextRef.current = rawToSend.trim();
      }

      if (task.result?.buckets) {
        setResults(task.result.buckets);
        showToast(
          `Server cleaned ${task.result.totalUnique.toLocaleString()} emails! Found ${task.result.cleanCount.toLocaleString()} pure business leads.`
        );
        return;
      }
    } catch (serverErr: any) {
      console.warn('Server cleaner fallback:', serverErr?.message);
    }

    if (!content.trim()) {
      setIsProcessing(false);
      setStatusText('');
      return;
    }

    setStatusText('Deduplicating list...');
    await new Promise<void>(r => setTimeout(r, 0));

    try {
      const uniqueSet = new Set<string>();
      const tokens = content.split(/[\s,;]+/);
      for (let i = 0; i < tokens.length; i++) {
        const e = tokens[i].trim().toLowerCase();
        if (e && e.includes('@')) uniqueSet.add(e);
      }

      const uniqueList = Array.from(uniqueSet);
      const clean: string[] = [];
      const urlEncodedEmails: string[] = [];
      const ticketingBotEmails: string[] = [];
      const traceLogEmails: string[] = [];
      const uuidEmails: string[] = [];
      const numericHandleEmails: string[] = [];
      const bankEmails: string[] = [];
      const govEmails: string[] = [];
      const eduEmails: string[] = [];
      const newsEmails: string[] = [];
      const publicEmails: string[] = [];
      const invalidEmails: string[] = [];

      const CHUNK_SIZE = 25000;
      const filterOpts = {
        filterBank: true,
        filterGovernment: true,
        filterEducation: true,
        filterNews: true,
        filterWebmasterBot: true,
        filterComputerGenerated: true,
        filterPublicWebmail: true,
        filterBadSyntax: true,
        filterDisposable: true
      };

      for (let start = 0; start < uniqueList.length; start += CHUNK_SIZE) {
        const end = Math.min(start + CHUNK_SIZE, uniqueList.length);
        for (let i = start; i < end; i++) {
          const email = uniqueList[i];
          const result = classifyBusinessEmail(email, filterOpts);
          if (result.isBusiness) {
            clean.push(email);
          } else if (result.junkSubType === 'url_encoded') {
            urlEncodedEmails.push(email);
          } else if (result.junkSubType === 'mail_trace_log') {
            traceLogEmails.push(email);
          } else if (result.junkSubType === 'uuid_guid') {
            uuidEmails.push(email);
          } else if (result.junkSubType === 'numeric_web_handle') {
            numericHandleEmails.push(email);
          } else if (result.junkSubType === 'ticketing_migration_token') {
            ticketingBotEmails.push(email);
          } else {
            switch (result.category) {
              case 'bank': bankEmails.push(email); break;
              case 'government': govEmails.push(email); break;
              case 'education': eduEmails.push(email); break;
              case 'news': newsEmails.push(email); break;
              case 'webmaster_bot': ticketingBotEmails.push(email); break;
              case 'computer_generated': traceLogEmails.push(email); break;
              case 'public_webmail': publicEmails.push(email); break;
              case 'invalid': invalidEmails.push(email); break;
              default: ticketingBotEmails.push(email); break;
            }
          }
        }
        if (end < uniqueList.length) {
          setStatusText(`Filtering ${end.toLocaleString()} / ${uniqueList.length.toLocaleString()}...`);
          await new Promise<void>(r => setTimeout(r, 0));
        }
      }

      setResults([
        { category: 'Clean Business', icon: '💼', emails: clean },
        { category: 'URL-Encoded Prefixes (%20 / %XX)', icon: '🔗', emails: urlEncodedEmails },
        { category: 'Ticketing, Bots & Migration Tokens', icon: '🎫', emails: ticketingBotEmails },
        { category: 'Log & Mail Trace Strings (.hmail)', icon: '📜', emails: traceLogEmails },
        { category: 'UUID & GUID Strings', icon: '🧬', emails: uuidEmails },
        { category: 'QQ / Sohu & Numeric Handles', icon: '🔢', emails: numericHandleEmails },
        { category: 'Public Consumer Webmail', icon: '🌐', emails: publicEmails },
        { category: 'Bank & Financial', icon: '🏦', emails: bankEmails },
        { category: 'Government & Military', icon: '🏛️', emails: govEmails },
        { category: 'Education & Academic', icon: '🎓', emails: eduEmails },
        { category: 'News & Media', icon: '📰', emails: newsEmails },
        { category: 'Invalid & Malformed', icon: '⚠️', emails: invalidEmails },
      ]);

      showToast(`Processed ${uniqueList.length.toLocaleString()} emails. Found ${clean.length.toLocaleString()} clean business emails.`);
    } finally {
      setIsProcessing(false);
      setStatusText('');
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExport = (category: string, emails: string[]) => {
      const content = emails.join('\n');
      const blob = new Blob([content], { type: 'text/plain' });
      const safeName = category.replace(/[^a-zA-Z0-9]/g, '_');
      downloadBlob(blob, `${safeName}_Emails.txt`);
  };

  const handleCopyGroup = async (category: string, emails: string[]) => {
    if (emails.length === 0) return;
    try {
      await navigator.clipboard.writeText(emails.join('\n'));
      showToast(`Copied ${emails.length.toLocaleString()} ${category} emails!`);
    } catch {
      showToast("Clipboard unavailable.");
    }
  };

  const handleExportZip = async () => {
      const zip = new JSZip();
      const folder = zip.folder("Filtered_Emails");
      if(!folder) return;

      results.forEach(group => {
          if (group.emails.length > 0) {
              const safeName = group.category.replace(/[^a-zA-Z0-9]/g, '_');
              folder.file(`${safeName}_Emails.txt`, group.emails.join('\n'));
          }
      });

      const blob = await zip.generateAsync({ type: "blob" });
      downloadBlob(blob, "Email_Filter_Results.zip");
  };

  const getCategoryColor = (cat: string) => {
      switch(cat) {
          case 'Clean Business': return 'text-green-400 border-green-500/30 bg-green-900/10';
          case 'URL-Encoded Prefixes (%20 / %XX)': return 'text-orange-400 border-orange-500/30 bg-orange-900/10';
          case 'Ticketing, Bots & Migration Tokens': return 'text-red-400 border-red-500/30 bg-red-900/10';
          case 'Log & Mail Trace Strings (.hmail)': return 'text-amber-400 border-amber-500/30 bg-amber-900/10';
          case 'UUID & GUID Strings': return 'text-purple-400 border-purple-500/30 bg-purple-900/10';
          case 'QQ / Sohu & Numeric Handles': return 'text-cyan-400 border-cyan-500/30 bg-cyan-900/10';
          case 'Bank & Financial': return 'text-yellow-400 border-yellow-500/30 bg-yellow-900/10';
          case 'Government & Military': return 'text-emerald-400 border-emerald-500/30 bg-emerald-900/10';
          case 'Education & Academic': return 'text-indigo-400 border-indigo-500/30 bg-indigo-900/10';
          case 'News & Media': return 'text-pink-400 border-pink-500/30 bg-pink-900/10';
          case 'Public Consumer Webmail': return 'text-blue-400 border-blue-500/30 bg-blue-900/10';
          case 'Invalid & Malformed': return 'text-rose-400 border-rose-500/30 bg-rose-900/10';
          default: return 'text-gray-300 border-gray-700 bg-gray-800/30';
      }
  };

  return (
    <div className="space-y-4">
      <CloudFileHubBar
        currentTabName="List Cleaner"
        sourceTabId="email-cleaner"
        activeFileId={cloudFileId}
        activeFileName={cloudFilename}
        onSelectFile={handleSelectCloudFile}
        showToast={showToast}
      />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 h-full">
        {/* INPUT */}
        <div className="lg:col-span-4 flex flex-col h-full space-y-4">
             <div className="bg-gray-800/50 backdrop-blur-sm border border-gray-700 rounded-xl shadow-2xl p-6 flex-grow flex flex-col">
                <div className="mb-4">
                    <h2 className="text-2xl font-bold text-white flex items-center gap-2">
                        <FunnelIcon className="w-6 h-6 text-orange-400" />
                        List Cleaner
                    </h2>
                    <p className="text-gray-400 text-sm mt-2">
                        Auto-uploads pasted or uploaded lists to server disk and separates clean business leads from URL-encoded prefixes, ticketing tokens, .hmail logs, UUID/GUIDs, QQ/Sohu numeric handles, webmails, banks & .gov/.edu.
                    </p>
                </div>

                <textarea
                    value={inputText}
                    onChange={(e) => {
                        if(largeFileMode) { setLargeFileMode(false); rawFileContent.current = null; }
                        setCloudFileId(null);
                        setCloudFilename(null);
                        setInputText(e.target.value);
                    }}
                    placeholder="Paste emails here or load a file (.txt, .csv, .xlsx) — auto-uploaded & cleaned on server..."
                    className={`flex-grow w-full p-4 bg-gray-900/50 border border-gray-600 rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent resize-none text-sm font-mono text-gray-300 custom-scrollbar mb-4 ${largeFileMode ? 'opacity-70' : ''}`}
                    disabled={isProcessing}
                    readOnly={largeFileMode}
                />

                <div className="flex gap-2.5">
                    <button 
                        onClick={() => fileInputRef.current?.click()}
                        className="px-3 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-xs font-medium transition-colors flex items-center justify-center flex-1 border border-gray-600"
                        title="Load email list from single TXT, CSV, or Excel file"
                    >
                        <DocumentArrowUpIcon className="w-4 h-4 mr-1.5" /> Load List
                    </button>
                    <input type="file" ref={fileInputRef} onChange={handleFileChange} accept=".txt,.csv,.xlsx,.xls" className="hidden" />

                    <button 
                        onClick={() => folderInputRef.current?.click()}
                        className="px-3 py-2 bg-teal-700 hover:bg-teal-600 text-white rounded-lg text-xs font-medium transition-colors flex items-center justify-center flex-1 border border-teal-600 shadow-sm"
                        title="Select an entire folder to extract emails from all files"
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
                        disabled={isProcessing || (!inputText && !rawFileContent.current && !cloudFileId)}
                        className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-xs font-bold transition-all flex-1 shadow-lg shadow-orange-900/20 disabled:opacity-50"
                    >
                        {isProcessing ? (statusText || 'Filtering...') : 'Clean List'}
                    </button>
                </div>
             </div>
        </div>

        {/* OUTPUT */}
        <div className="lg:col-span-8 flex flex-col h-full">
            <div className="bg-gray-800/40 backdrop-blur-md border border-gray-700 rounded-xl shadow-2xl flex flex-col h-[80vh]">
                 <div className="p-5 border-b border-gray-700/50 bg-gray-800/30 flex justify-between items-center">
                    <div>
                        <h2 className="text-xl font-bold text-white">Filtered & Sorted Results</h2>
                    </div>
                    {results.length > 0 && (
                        <button 
                            onClick={handleExportZip}
                            className="flex items-center px-3 py-2 text-xs font-bold uppercase tracking-wider rounded-md bg-green-600/80 hover:bg-green-600 text-white transition-all duration-200 shadow-lg"
                        >
                            <FolderOpenIcon className="w-4 h-4 mr-1.5" /> Export All (ZIP)
                        </button>
                    )}
                 </div>

                 <div className="flex-grow overflow-y-auto p-4 custom-scrollbar bg-gray-900/20">
                     {results.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-full text-gray-500 opacity-60">
                            <ArrowPathIcon className="w-12 h-12 mb-3" />
                            <p>Load emails to start filtering & sorting junk types</p>
                        </div>
                     ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {results.map((group) => (
                                <div key={group.category} className={`border rounded-lg p-4 transition-colors ${getCategoryColor(group.category)} bg-opacity-10 border-opacity-30`}>
                                    <div className="flex justify-between items-start mb-3 gap-2">
                                        <div className="flex items-center min-w-0">
                                            <span className="text-xl mr-2 shrink-0">{group.icon}</span>
                                            <div className="min-w-0">
                                                <h3 className="font-bold text-white text-sm truncate">{group.category}</h3>
                                                <span className="text-xs opacity-70">{group.emails.length.toLocaleString()} count</span>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            onClick={() => handleCopyGroup(group.category, group.emails)}
                                            disabled={group.emails.length === 0}
                                            className="px-2 py-1 text-xs font-medium bg-gray-800 hover:bg-gray-700 text-gray-300 rounded transition-all disabled:opacity-0"
                                          >
                                            Copy
                                          </button>
                                          <button 
                                              onClick={() => handleExport(group.category, group.emails)}
                                              disabled={group.emails.length === 0}
                                              className="px-2 py-1 text-xs font-medium bg-gray-800 hover:bg-white hover:text-gray-900 text-gray-300 rounded transition-all disabled:opacity-0"
                                          >
                                              Export
                                          </button>
                                        </div>
                                    </div>
                                    <div className="bg-gray-900/50 rounded p-2 h-48 overflow-y-auto custom-scrollbar">
                                        {group.emails.length > 0 ? (
                                            group.emails.slice(0, 100).map((e, i) => (
                                                <div key={i} className="text-xs text-gray-400 font-mono py-0.5 truncate border-b border-gray-800/50 last:border-0">
                                                    {e}
                                                </div>
                                            ))
                                        ) : (
                                            <div className="text-xs text-gray-600 italic text-center mt-10">No emails in this category</div>
                                        )}
                                        {group.emails.length > 100 && (
                                            <div className="text-xs text-center text-gray-500 mt-2 italic">
                                                ...and {(group.emails.length - 100).toLocaleString()} more
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                     )}
                 </div>
            </div>
        </div>
      </div>
    </div>
  );
};

export default EmailCleaner;
