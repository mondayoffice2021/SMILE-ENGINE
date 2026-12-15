export interface SharedFileItem {
  id: string;
  ownerId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sizeFormatted: string;
  title: string;
  description?: string;
  views: number;
  downloads: number;
  createdAt: string;
  expiresAt?: string;
  sharePath: string;
  shareUrl: string;
  downloadUrl: string;
  expired?: boolean;
}

function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  try {
    const token = localStorage.getItem('smile_auth_token');
    if (token) headers['Authorization'] = `Bearer ${token}`;
  } catch {
    // ignore
  }
  return headers;
}

export async function listSharedFiles(): Promise<SharedFileItem[]> {
  const res = await fetch('/api/shares', { headers: getAuthHeaders() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'Failed to load shared files.');
  }
  return (data.shares || []) as SharedFileItem[];
}

export async function uploadSharedFile(
  file: File,
  options?: { title?: string; description?: string; expiresDays?: number }
): Promise<SharedFileItem> {
  const formData = new FormData();
  formData.append('file', file);
  if (options?.title) formData.append('title', options.title);
  if (options?.description) formData.append('description', options.description);
  if (options?.expiresDays) formData.append('expiresDays', String(options.expiresDays));

  const res = await fetch('/api/shares/upload', {
    method: 'POST',
    headers: getAuthHeaders(),
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success || !data?.share) {
    throw new Error(data?.error || `Failed to upload file share (${res.status})`);
  }
  return data.share as SharedFileItem;
}

export async function deleteSharedFile(id: string): Promise<void> {
  const res = await fetch(`/api/shares/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || 'Failed to delete shared file.');
  }
}
