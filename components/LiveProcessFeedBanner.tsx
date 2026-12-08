import React from 'react';
import type { LiveFeedEntry } from '../services/serverProcessClient';

interface LiveProcessFeedBannerProps {
  title: string;
  statusText: string;
  isPaused?: boolean;
  processed: number;
  total: number;
  progress: number;
  ratePerSec?: number;
  etaSeconds?: number | null;
  liveFeed: LiveFeedEntry[];
  isPartialPreview?: boolean;
  unitLabel?: string;
}

function formatEta(etaSeconds?: number | null): string {
  if (etaSeconds === null || etaSeconds === undefined || !Number.isFinite(etaSeconds) || etaSeconds <= 0) {
    return '—';
  }
  const s = Math.ceil(etaSeconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

function getToneClasses(tone?: LiveFeedEntry['tone']): string {
  switch (tone) {
    case 'good':
      return 'bg-emerald-950/70 text-emerald-300 border-emerald-700/60';
    case 'warn':
      return 'bg-amber-950/70 text-amber-300 border-amber-700/60';
    case 'bad':
      return 'bg-rose-950/70 text-rose-300 border-rose-700/60';
    default:
      return 'bg-blue-950/70 text-blue-300 border-blue-700/60';
  }
}

export const LiveProcessFeedBanner: React.FC<LiveProcessFeedBannerProps> = ({
  title,
  statusText,
  isPaused = false,
  processed,
  total,
  progress,
  ratePerSec = 0,
  etaSeconds = null,
  liveFeed,
  isPartialPreview = false,
  unitLabel = 'items'
}) => {
  const safeTotal = Math.max(0, total);
  const safeProcessed = Math.max(0, processed);
  const pct = Math.max(0, Math.min(100, Math.round(progress || (safeTotal > 0 ? (safeProcessed / safeTotal) * 100 : 0))));
  const recentRows = liveFeed.slice(0, 8);

  return (
    <div className="mb-4 rounded-xl border border-blue-500/40 bg-slate-900/90 shadow-lg overflow-hidden">
      {/* Header row */}
      <div className="px-4 py-2.5 bg-blue-950/50 border-b border-blue-500/20 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            {!isPaused && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
            )}
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                isPaused ? 'bg-amber-400' : 'bg-emerald-400'
              }`}
            />
          </span>
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300 shrink-0">
            {isPaused ? 'PAUSED' : 'LIVE FEED'}
          </span>
          <span className="text-xs font-semibold text-white truncate">{title}</span>
          {isPartialPreview && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-950/80 text-indigo-300 border border-indigo-700/50 shrink-0">
              Streaming preview • full list at finish
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-300 shrink-0">
          <span>
            <strong className="text-white">{safeProcessed.toLocaleString()}</strong>
            {safeTotal > 0 ? ` / ${safeTotal.toLocaleString()}` : ''} {unitLabel}
          </span>
          <span className="text-blue-300 font-bold">{pct}%</span>
          {ratePerSec > 0 && !isPaused && (
            <span className="text-emerald-300">
              {ratePerSec >= 10 ? Math.round(ratePerSec).toLocaleString() : ratePerSec.toFixed(1)}/s
            </span>
          )}
          {!isPaused && etaSeconds !== null && etaSeconds > 0 && (
            <span className="text-slate-400">ETA {formatEta(etaSeconds)}</span>
          )}
        </div>
      </div>

      {/* Progress bar & current status */}
      <div className="px-4 py-2 space-y-1.5">
        <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-200 ${
              isPaused ? 'bg-amber-500' : 'bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-400'
            }`}
            style={{ width: `${Math.max(pct, safeProcessed > 0 ? 2 : 0)}%` }}
          />
        </div>
        <div className="text-[11px] text-slate-300 truncate" title={statusText}>
          {statusText || 'Processing on server...'}
        </div>
      </div>

      {/* Real-time resolved items stream */}
      {recentRows.length > 0 && (
        <div className="border-t border-slate-800 bg-slate-950/60 divide-y divide-slate-800/70 max-h-40 overflow-y-auto custom-scrollbar font-mono text-[11px]">
          {recentRows.map((entry) => (
            <div
              key={entry.seq}
              className="px-4 py-1.5 flex items-center justify-between gap-2 hover:bg-slate-900/60 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[10px] text-slate-500 w-9 text-right shrink-0">#{entry.seq}</span>
                <span className="text-slate-200 truncate" title={entry.item}>
                  {entry.item}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 max-w-[58%]">
                {entry.detail && (
                  <span className="text-[10px] text-slate-400 truncate hidden sm:inline" title={entry.detail}>
                    {entry.detail}
                  </span>
                )}
                <span className={`text-[10px] px-2 py-0.5 rounded border font-semibold whitespace-nowrap ${getToneClasses(entry.tone)}`}>
                  {entry.label}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
