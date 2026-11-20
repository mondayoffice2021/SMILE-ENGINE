export type ServerProcessMode = 'clean' | 'mx-sort' | 'validate' | 'country-sort';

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
  result?: T;
  error?: string;
}

export async function startServerProcess<T = any>(params: {
  mode: ServerProcessMode;
  fileId?: string | null;
  rawText?: string;
  filename?: string;
  sourceTab?: string;
  options?: Record<string, any>;
}): Promise<ServerProcessTaskResponse<T>> {
  const res = await fetch('/api/server-process/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: params.mode,
      fileId: params.fileId || undefined,
      rawText: params.rawText || undefined,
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

export async function getServerProcessStatus<T = any>(taskId: string): Promise<ServerProcessTaskResponse<T>> {
  const res = await fetch(`/api/server-process/${encodeURIComponent(taskId)}`);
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

export async function runServerProcessUntilDone<T = any>(
  params: {
    mode: ServerProcessMode;
    fileId?: string | null;
    rawText?: string;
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
  callbacks?.onTaskCreated?.(task);
  callbacks?.onProgress?.(task);

  while (task.status === 'running' || task.status === 'paused') {
    await new Promise(r => setTimeout(r, 250));
    task = await getServerProcessStatus<T>(task.id);
    callbacks?.onProgress?.(task);
  }

  if (task.status === 'failed') {
    throw new Error(task.error || 'Server processing failed');
  }

  return task;
}
