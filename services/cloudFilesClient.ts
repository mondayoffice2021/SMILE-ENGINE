/**
 * Central Cloud File Repository Client
 * Stores and manages files on the cloud server so they can be immediately
 * used across any tab (Country Sorter, MX Sorter, Validator, Extractor, Email Sender).
 */

export interface CloudFileRecord {
  id: string;
  originalName: string;
  filePath: string;
  fileSizeBytes: number;
  sizeFormatted: string;
  totalLines: number;
  previewLines: string[];
  uploadedBy?: string;
  sourceTab?: string;
  createdAt: string;
}

export interface CloudFileLinesChunk {
  success: boolean;
  lines: string[];
  totalLines: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset: number;
}

const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB chunks (well below 32 MB Cloud Run / proxy limit)
const CHUNK_THRESHOLD_BYTES = 2 * 1024 * 1024;

export async function uploadFileInChunks<T = any>(
  file: File,
  options: {
    kind?: 'cloud' | 'temp' | 'ephemeral';
    sourceTab?: string;
    clearPreviousDb?: boolean;
    onProgress?: (percent: number) => void;
  } = {}
): Promise<T> {
  const kind = options.kind || 'cloud';
  const chunkSize = CHUNK_SIZE_BYTES;
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));

  const initRes = await fetch('/api/cloud-files/upload-chunk/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: file.name,
      fileSize: file.size,
      totalChunks,
      chunkSize,
      sourceTab: options.sourceTab || 'global',
      clearPreviousDb: Boolean(options.clearPreviousDb),
      kind
    })
  });
  const initData = await initRes.json().catch(() => ({}));
  if (!initRes.ok || !initData?.success || !initData?.sessionId) {
    throw new Error(initData?.error || `Failed to start chunk upload (status ${initRes.status})`);
  }

  const sessionId = String(initData.sessionId);

  for (let idx = 0; idx < totalChunks; idx++) {
    const start = idx * chunkSize;
    const end = Math.min(file.size, start + chunkSize);
    const slice = file.slice(start, end);

    let uploaded = false;
    let lastErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const chunkRes = await fetch(
          `/api/cloud-files/upload-chunk/${encodeURIComponent(sessionId)}?index=${idx}&offset=${start}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Chunk-Index': String(idx),
              'X-Chunk-Offset': String(start)
            },
            body: slice
          }
        );
        const chunkData = await chunkRes.json().catch(() => ({}));
        if (chunkRes.ok && chunkData?.success) {
          uploaded = true;
          break;
        }
        const retryable = chunkRes.status === 429 || chunkRes.status >= 500;
        lastErr = new Error(chunkData?.error || `Chunk ${idx + 1}/${totalChunks} failed (status ${chunkRes.status})`);
        if (!retryable) break;
      } catch (err: any) {
        lastErr = new Error(err?.message || `Network error on chunk ${idx + 1}/${totalChunks}`);
      }
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }

    if (!uploaded) {
      throw lastErr || new Error(`Failed uploading chunk ${idx + 1} of ${totalChunks}`);
    }

    options.onProgress?.(Math.min(99, Math.round(((idx + 1) / totalChunks) * 100)));
  }

  const completeRes = await fetch(`/api/cloud-files/upload-chunk/${encodeURIComponent(sessionId)}/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  });
  const completeData = await completeRes.json().catch(() => ({}));
  if (!completeRes.ok || !completeData?.success) {
    throw new Error(completeData?.error || `Failed finalizing upload (status ${completeRes.status})`);
  }

  options.onProgress?.(100);
  if (kind === 'cloud') {
    window.dispatchEvent(new CustomEvent('smile-storage-updated'));
  }
  return completeData as T;
}

function uploadSingleShotXhr(
  file: File,
  sourceTab: string,
  onProgress?: (percent: number) => void,
  clearPreviousDb: boolean = false
): Promise<CloudFileRecord> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('file', file, file.name);
    formData.append('sourceTab', sourceTab);
    if (clearPreviousDb) {
      formData.append('clearPreviousDb', 'true');
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        const pct = Math.round((evt.loaded / evt.total) * 100);
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const res = JSON.parse(xhr.responseText);
          if (res.success && res.file) {
            window.dispatchEvent(new CustomEvent('smile-storage-updated'));
            resolve(res.file);
          } else {
            reject(new Error(res.error || 'Failed to register cloud file'));
          }
        } catch (e: any) {
          reject(new Error(`Failed to parse response: ${e.message}`));
        }
      } else {
        try {
          const errRes = JSON.parse(xhr.responseText);
          const err: any = new Error(errRes.error || `Upload failed with status ${xhr.status}`);
          err.status = xhr.status;
          reject(err);
        } catch {
          const err: any = new Error(`Upload failed with status ${xhr.status}`);
          err.status = xhr.status;
          reject(err);
        }
      }
    };

    xhr.onerror = () => {
      const err: any = new Error('Network error uploading file to cloud');
      err.isNetworkError = true;
      reject(err);
    };
    xhr.open('POST', '/api/cloud-files/upload');
    xhr.send(formData);
  });
}

export async function uploadToCloudFiles(
  file: File,
  sourceTab: string = 'global',
  onProgress?: (percent: number) => void,
  clearPreviousDb: boolean = false
): Promise<CloudFileRecord> {
  if (file.size >= CHUNK_THRESHOLD_BYTES) {
    const res = await uploadFileInChunks<{ success: boolean; file: CloudFileRecord }>(file, {
      kind: 'cloud',
      sourceTab,
      clearPreviousDb,
      onProgress,
    });
    return res.file;
  }

  try {
    return await uploadSingleShotXhr(file, sourceTab, onProgress, clearPreviousDb);
  } catch (err: any) {
    const status = Number(err?.status || 0);
    if (err?.isNetworkError || status === 413 || status >= 500 || status === 0) {
      const res = await uploadFileInChunks<{ success: boolean; file: CloudFileRecord }>(file, {
        kind: 'cloud',
        sourceTab,
        clearPreviousDb,
        onProgress,
      });
      return res.file;
    }
    throw err;
  }
}

export async function uploadTextToCloudFiles(
  content: string,
  sourceTab: string = 'global',
  filename?: string,
  clearPreviousDb: boolean = false
): Promise<CloudFileRecord> {
  const safeName = (filename && filename.trim()) || `pasted_${sourceTab || 'leads'}_${new Date().toISOString().slice(0, 10)}.txt`;
  if (content.length >= CHUNK_THRESHOLD_BYTES) {
    const file = new File([content], safeName, { type: 'text/plain' });
    return uploadToCloudFiles(file, sourceTab, undefined, clearPreviousDb);
  }

  try {
    const res = await fetch('/api/cloud-files/upload-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, sourceTab, filename: safeName, clearPreviousDb })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success && data?.file) {
      window.dispatchEvent(new CustomEvent('smile-storage-updated'));
      return data.file as CloudFileRecord;
    }
    if (res.status !== 413 && res.status < 500) {
      throw new Error(data?.error || `Text upload failed with status ${res.status}`);
    }
  } catch (err: any) {
    if (err?.message && !/fetch|network|status 413|status 5\d\d/i.test(err.message)) {
      throw err;
    }
  }

  const fallbackFile = new File([content], safeName, { type: 'text/plain' });
  return uploadToCloudFiles(fallbackFile, sourceTab, undefined, clearPreviousDb);
}

export async function listCloudFiles(): Promise<CloudFileRecord[]> {
  try {
    const res = await fetch('/api/cloud-files');
    if (!res.ok) return [];
    const data = await res.json();
    return data.files || [];
  } catch (err) {
    console.warn('[Cloud Files] Failed to list files:', err);
    return [];
  }
}

export async function mergeCloudFiles(
  fileIds: string[],
  filename?: string
): Promise<{ file: CloudFileRecord; uniqueCount: number; duplicatesRemoved: number; mergedFileCount: number }> {
  const res = await fetch('/api/cloud-files/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileIds, filename })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || !data?.file) {
    throw new Error(data?.error || `Failed to merge selected cloud files (${res.status})`);
  }
  window.dispatchEvent(new CustomEvent('smile-storage-updated'));
  return {
    file: data.file as CloudFileRecord,
    uniqueCount: Number(data.uniqueCount || 0),
    duplicatesRemoved: Number(data.duplicatesRemoved || 0),
    mergedFileCount: Number(data.mergedFileCount || fileIds.length)
  };
}

export async function getCloudFile(id: string): Promise<CloudFileRecord | null> {
  try {
    const res = await fetch(`/api/cloud-files/${id}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.file || null;
  } catch {
    return null;
  }
}

export async function fetchCloudFileLines(
  fileId: string,
  offset: number = 0,
  limit: number = 5000
): Promise<CloudFileLinesChunk> {
  let url = `/api/cloud-files/${encodeURIComponent(fileId)}/lines?offset=${offset}&limit=${limit}`;
  let res = await fetch(url);
  if (!res.ok) {
    // Fallback: check temporary files endpoint
    url = `/api/cloud-temp/${encodeURIComponent(fileId)}/lines?offset=${offset}&limit=${limit}`;
    res = await fetch(url);
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to stream from cloud file: ${errText || res.statusText}`);
  }
  return res.json();
}

export async function deleteCloudFile(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/cloud-files/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (data.success) {
      window.dispatchEvent(new CustomEvent('smile-storage-updated'));
    }
    return Boolean(data.success);
  } catch {
    return false;
  }
}

export async function deleteAllCloudFiles(keepFileId?: string): Promise<{
  success: boolean;
  deletedCount: number;
  freedBytes: number;
  freedFormatted: string;
} | null> {
  try {
    const qs = keepFileId ? `?keepFileId=${encodeURIComponent(keepFileId)}` : '';
    const res = await fetch(`/api/cloud-files${qs}`, { method: 'DELETE' });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.success) {
      window.dispatchEvent(new CustomEvent('smile-storage-updated'));
    }
    return data;
  } catch {
    return null;
  }
}

export interface ServerStorageStats {
  totalBytes: number;
  sizeFormatted: string;
  cloudFilesCount: number;
  cloudFilesBytes: number;
  tempFilesCount: number;
  tempFilesBytes: number;
  storedLeadsCount: number;
  storedLeadsBytes: number;
  checkpointsCount: number;
  jobsCount: number;
  uploadsBytes: number;
  exportsBytes: number;
}

export async function getServerStorageStats(): Promise<ServerStorageStats | null> {
  try {
    const res = await fetch('/api/storage/stats');
    if (!res.ok) return null;
    const data = await res.json();
    return data.stats || null;
  } catch {
    return null;
  }
}

export async function clearServerDatabase(keepFileId?: string): Promise<{
  success: boolean;
  freedBytes: number;
  freedFormatted: string;
  deletedCloudFiles: number;
  deletedTempFiles: number;
  stats?: ServerStorageStats;
} | null> {
  try {
    const res = await fetch('/api/storage/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepFileId })
    });
    if (!res.ok) return null;
    const data = await res.json();
    window.dispatchEvent(new CustomEvent('smile-storage-updated'));
    return data;
  } catch {
    return null;
  }
}
