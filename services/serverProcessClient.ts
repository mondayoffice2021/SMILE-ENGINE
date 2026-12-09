import { uploadFileInChunks } from './cloudFilesClient';

export type ServerProcessMode = 'clean' | 'mx-sort' | 'validate' | 'country-sort';

export interface LiveFeedEntry {
  seq: number;
  item: string;
  label: string;
  detail?: string;
  tone?: 'good' | 'warn' | 'bad' | 'info';
  ts: number;
}

export interface ServerProcessTaskResponse<T = any> {
  id: string;
  mode: ServerProcessMode;
  status: 'running' | 'paused' | 'completed' | 'stopped' | 'failed';
  fileId: string;
  filename: string;
  totalItems: number;
  processedItems: number;
  progress: number;
  statusText: string;
  isPaused: boolean;
  rev?: number;
  ratePerSec?: number;
  etaSeconds?: number | null;
  liveFeed?: LiveFeedEntry[];
  liveResult?: T;
  isPartialPreview?: boolean;
  result?: T;
  error?: string;
}

const EPHEMERAL_CHUNK_THRESHOLD = 2 * 1024 * 1024;

export async function startServerProcess<T = any>(params: {
  mode: ServerProcessMode;
  fileId?: string | null;
  rawText?: string;
  file?: File | null;
  filename?: string;
  sourceTab?: string;
  options?: Record<string, any>;
}): Promise<ServerProcessTaskResponse<T>> {
  let ephemeralFileToken: string | undefined;

  if (params.file) {
    if (params.file.size >= EPHEMERAL_CHUNK_THRESHOLD) {
      const staged = await uploadFileInChunks<{ success: boolean; ephemeralFileToken: string }>(params.file, {
        kind: 'ephemeral',
        sourceTab: params.sourceTab || params.mode,
      });
      ephemeralFileToken = staged.ephemeralFileToken;
    } else {
      try {
        const fd = new FormData();
        fd.append('file', params.file);
        fd.append('mode', params.mode);
        fd.append('sourceTab', params.sourceTab || params.mode);
        fd.append('options', JSON.stringify(params.options || {}));

        const res = await fetch('/api/server-process/start-file', {
          method: 'POST',
          body: fd
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data?.success && data?.task) {
          return data.task as ServerProcessTaskResponse<T>;
        }
        if (res.status !== 413 && res.status < 500) {
          throw new Error(data?.error || `Ephemeral file process failed (${res.status})`);
        }
      } catch (err: any) {
        if (err?.message && !/fetch|network|failed|413|5\d\d/i.test(err.message)) {
          throw err;
        }
      }
      const staged = await uploadFileInChunks<{ success: boolean; ephemeralFileToken: string }>(params.file, {
        kind: 'ephemeral',
        sourceTab: params.sourceTab || params.mode,
      });
      ephemeralFileToken = staged.ephemeralFileToken;
    }
  } else if (!params.fileId && params.rawText && params.rawText.length >= EPHEMERAL_CHUNK_THRESHOLD && params.options?.ephemeral) {
    const safeName = params.filename || `ephemeral_${params.mode}.txt`;
    const file = new File([params.rawText], safeName, { type: 'text/plain' });
    const staged = await uploadFileInChunks<{ success: boolean; ephemeralFileToken: string }>(file, {
      kind: 'ephemeral',
      sourceTab: params.sourceTab || params.mode,
    });
    ephemeralFileToken = staged.ephemeralFileToken;
  }

  const res = await fetch('/api/server-process/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: params.mode,
      fileId: params.fileId || undefined,
      ephemeralFileToken,
      rawText: ephemeralFileToken ? undefined : (params.rawText || undefined),
      filename: params.filename || undefined,
      sourceTab: params.sourceTab || params.mode,
      options: params.options || {}
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || !data?.task) {
    throw new Error(data?.error || `Server process failed (${res.status})`);
  }
  return data.task as ServerProcessTaskResponse<T>;
}

export async function getServerProcessStatus<T = any>(
  taskId: string,
  sinceRev?: number
): Promise<ServerProcessTaskResponse<T>> {
  const qs = typeof sinceRev === 'number' && sinceRev > 0 ? `?sinceRev=${sinceRev}` : '';
  const res = await fetch(`/api/server-process/${encodeURIComponent(taskId)}${qs}`, {
    cache: 'no-store'
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || !data?.task) {
    throw new Error(data?.error || `Failed to check server task (${res.status})`);
  }
  return data.task as ServerProcessTaskResponse<T>;
}

export async function pauseServerProcess(taskId: string): Promise<void> {
  await fetch(`/api/server-process/${encodeURIComponent(taskId)}/pause`, { method: 'POST' });
}

export async function stopServerProcess(taskId: string): Promise<void> {
  await fetch(`/api/server-process/${encodeURIComponent(taskId)}/stop`, { method: 'POST' });
}

function isTerminal(status: ServerProcessTaskResponse['status']): boolean {
  return status === 'completed' || status === 'stopped' || status === 'failed';
}

/**
 * Subscribe to real-time SSE stream for a server task.
 * Resolves with the terminal task snapshot, or returns null if SSE drops/is unsupported so polling resumes seamlessly.
 */
function streamViaEventSource<T>(
  taskId: string,
  onUpdate: (task: ServerProcessTaskResponse<T>) => void
): Promise<ServerProcessTaskResponse<T> | null> {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    let receivedAny = false;
    const es = new EventSource(`/api/server-process/${encodeURIComponent(taskId)}/stream`);

    const finish = (val: ServerProcessTaskResponse<T> | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(openTimeout);
      try { es.close(); } catch {}
      resolve(val);
    };

    // If proxy buffers SSE and no event arrives within 1.5s, fall back seamlessly to fast HTTP polling
    const openTimeout = setTimeout(() => {
      if (!receivedAny) {
        finish(null);
      }
    }, 1500);

    es.onmessage = (evt) => {
      receivedAny = true;
      clearTimeout(openTimeout);
      try {
        const payload = JSON.parse(evt.data) as ServerProcessTaskResponse<T>;
        if (!payload || !payload.id) return;
        onUpdate(payload);
        if (isTerminal(payload.status)) {
          finish(payload);
        }
      } catch {
        // Ignore malformed heartbeat frame
      }
    };

    es.onerror = () => {
      // Hand off cleanly to fast polling fallback without throwing
      finish(null);
    };
  });
}

export async function runServerProcessUntilDone<T = any>(
  params: {
    mode: ServerProcessMode;
    fileId?: string | null;
    rawText?: string;
    file?: File | null;
    filename?: string;
    sourceTab?: string;
    options?: Record<string, any>;
  },
  callbacks?: {
    onTaskCreated?: (task: ServerProcessTaskResponse<T>) => void;
    onProgress?: (task: ServerProcessTaskResponse<T>) => void;
  }
): Promise<ServerProcessTaskResponse<T>> {
  let task = await startServerProcess<T>(params);
  let lastRev = task.rev || 0;

  const dispatchProgress = (next: ServerProcessTaskResponse<T>) => {
    task = next;
    if (typeof next.rev === 'number' && next.rev > lastRev) {
      lastRev = next.rev;
    }
    callbacks?.onProgress?.(next);
  };

  callbacks?.onTaskCreated?.(task);
  dispatchProgress(task);

  if (!isTerminal(task.status)) {
    // 1. Primary: Real-time SSE live push stream
    const streamedFinal = await streamViaEventSource<T>(task.id, (update) => {
      dispatchProgress(update);
    });

    if (streamedFinal && isTerminal(streamedFinal.status)) {
      task = streamedFinal;
    }
  }

  // 2. Resilient fast HTTP polling fallback (if SSE unavailable or dropped mid-run)
  let consecutiveErrors = 0;
  while (task.status === 'running' || task.status === 'paused') {
    await new Promise(r => setTimeout(r, 250));
    try {
      const next = await getServerProcessStatus<T>(task.id, lastRev);
      consecutiveErrors = 0;
      dispatchProgress(next);
    } catch (err) {
      consecutiveErrors++;
      if (consecutiveErrors >= 8) {
        throw err;
      }
      await new Promise(r => setTimeout(r, 400));
    }
  }

  if (task.status === 'failed') {
    throw new Error(task.error || 'Server processing failed');
  }

  // If terminal task came from SSE/poll without full result attached, fetch full payload once
  if (task.result === undefined) {
    task = await getServerProcessStatus<T>(task.id, 0);
    callbacks?.onProgress?.(task);
  }

  return task;
}
