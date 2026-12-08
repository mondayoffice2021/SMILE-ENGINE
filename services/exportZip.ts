import JSZip from 'jszip';
import { triggerBlobDownload, sanitizeDownloadFilename } from './browserDownload';

export interface CategoryZipEntry {
  filename: string;
  content: string | Blob;
}

function sanitizeZipPath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .split('/')
    .map(seg => seg.trim().replace(/^\.+$/, '').replace(/[. ]+$/, ''))
    .filter(seg => seg.length > 0 && seg !== '.' && seg !== '..')
    .join('/');
  return cleaned || 'export.txt';
}

function dedupeZipPath(pathName: string, usedLower: Set<string>): string {
  if (!usedLower.has(pathName.toLowerCase())) {
    usedLower.add(pathName.toLowerCase());
    return pathName;
  }
  const slash = pathName.lastIndexOf('/');
  const dir = slash >= 0 ? pathName.slice(0, slash + 1) : '';
  const base = slash >= 0 ? pathName.slice(slash + 1) : pathName;
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : '';
  let n = 2;
  while (true) {
    const candidate = `${dir}${stem}_${n}${ext}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    n++;
  }
}

const yieldFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * Bundles multiple categorized files into a single standards-compliant .zip file
 * and triggers an immediate browser download without freezing the main thread on large exports.
 */
export async function downloadCategoriesAsZip(
  zipFilename: string,
  files: CategoryZipEntry[],
  onProgress?: (percent: number) => void
): Promise<void> {
  const zip = new JSZip();
  const usedLower = new Set<string>();
  let added = 0;
  let totalBytes = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!file.filename) continue;
    if (typeof file.content === 'string') {
      if (file.content.length === 0) continue;
      totalBytes += file.content.length;
    } else if (file.content instanceof Blob) {
      totalBytes += file.content.size;
    } else {
      continue;
    }
    const safePath = dedupeZipPath(sanitizeZipPath(file.filename), usedLower);
    zip.file(safePath, file.content);
    added++;
    if (added % 100 === 0) {
      onProgress?.(Math.min(25, Math.round((i / Math.max(1, files.length)) * 25)));
      await yieldFrame();
    }
  }

  if (added === 0) {
    throw new Error('No files with data available to export as ZIP.');
  }

  // For very large archives (many files or multi-MB text), STORE builds a universally
  // valid PKZIP archive in a fraction of a second without blocking the browser tab.
  const useFastStore = added > 150 || totalBytes > 3 * 1024 * 1024;
  let lastReported = -1;

  const blob = await zip.generateAsync(
    {
      type: 'blob',
      mimeType: 'application/zip',
      streamFiles: true,
      compression: useFastStore ? 'STORE' : 'DEFLATE',
      ...(useFastStore ? {} : { compressionOptions: { level: 3 } })
    },
    (meta) => {
      if (!onProgress) return;
      const pct = Math.min(99, 25 + Math.round((meta.percent || 0) * 0.74));
      if (pct !== lastReported) {
        lastReported = pct;
        onProgress(pct);
      }
    }
  );

  onProgress?.(100);
  const baseName = sanitizeDownloadFilename(zipFilename, 'Export');
  const finalName = baseName.toLowerCase().endsWith('.zip') ? baseName : `${baseName}.zip`;
  triggerBlobDownload(blob, finalName);
}

/**
 * Triggers a download for a single text or CSV file.
 */
export function downloadTextFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, sanitizeDownloadFilename(filename, 'export.txt'));
}
