/**
 * Reliable browser & iframe-safe file download utilities.
 * Appends a temporary anchor to document.body, verifies payload integrity
 * (blocking HTML error pages, truncated transfers, and invalid ZIP headers),
 * and defers URL.revokeObjectURL so sandboxed iframes never abort downloads.
 */

export function sanitizeDownloadFilename(filename: string, fallback = 'download.txt'): string {
  const cleaned = (filename || fallback)
    .replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  return cleaned || fallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const safeName = sanitizeDownloadFilename(filename);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();

  setTimeout(() => {
    try {
      if (anchor.parentNode) {
        anchor.parentNode.removeChild(anchor);
      }
    } catch {}
  }, 500);

  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 60_000);
}

export async function downloadFromUrl(
  url: string,
  filename: string,
  expectedBytes = 0
): Promise<void> {
  const safeName = sanitizeDownloadFilename(filename);

  // For gigantic archives > 350 MB, stream directly via browser download manager
  if (expectedBytes > 350 * 1024 * 1024) {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = safeName;
    anchor.rel = 'noopener noreferrer';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    setTimeout(() => {
      try {
        if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
      } catch {}
    }, 1000);
    return;
  }

  const res = await fetch(url, { cache: 'no-store' });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (!res.ok) {
    let errMsg = `Download failed (HTTP ${res.status})`;
    try {
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (data?.error) errMsg = data.error;
      } else {
        const txt = await res.text();
        if (txt) errMsg = txt.slice(0, 180);
      }
    } catch {}
    throw new Error(errMsg);
  }

  const isZipTarget = safeName.toLowerCase().endsWith('.zip');

  // Guard against SPA fallback returning index.html with HTTP 200
  if (contentType.includes('text/html') && !safeName.toLowerCase().endsWith('.html')) {
    throw new Error('Server returned an unexpected HTML page instead of the download file. Please re-run the sort and try again.');
  }
  if (contentType.includes('application/json') && !safeName.toLowerCase().endsWith('.json')) {
    let errMsg = 'Server returned JSON instead of a file.';
    try {
      const data = await res.json();
      if (data?.error) errMsg = data.error;
    } catch {}
    throw new Error(errMsg);
  }

  const arrayBuffer = await res.arrayBuffer();

  // Verify exact Content-Length when present (and not transparently decompressed by browser)
  const contentLengthHeader = res.headers.get('content-length');
  const contentEncoding = (res.headers.get('content-encoding') || '').toLowerCase();
  if (
    contentLengthHeader &&
    (!contentEncoding || contentEncoding === 'identity')
  ) {
    const declaredLen = parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLen) && declaredLen > 0 && arrayBuffer.byteLength !== declaredLen) {
      throw new Error(
        `Download was interrupted (${arrayBuffer.byteLength.toLocaleString()} of ${declaredLen.toLocaleString()} bytes received). Please retry.`
      );
    }
  }

  if (arrayBuffer.byteLength === 0) {
    throw new Error('Downloaded file is empty (0 bytes).');
  }

  // Verify valid PKZIP signature for .zip files so a corrupted archive is never saved silently
  if (isZipTarget) {
    if (arrayBuffer.byteLength < 22) {
      throw new Error('ZIP archive is incomplete or corrupted (too small). Please retry.');
    }
    const header = new Uint8Array(arrayBuffer, 0, 4);
    const isLocalFileSig = header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04;
    const isEmptyZipSig = header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x05 && header[3] === 0x06;
    if (!isLocalFileSig && !isEmptyZipSig) {
      throw new Error('Downloaded ZIP failed signature verification (corrupted payload). Please re-run the download.');
    }
  }

  const mimeType = isZipTarget
    ? 'application/zip'
    : safeName.toLowerCase().endsWith('.csv')
      ? 'text/csv;charset=utf-8'
      : safeName.toLowerCase().endsWith('.txt')
        ? 'text/plain;charset=utf-8'
        : contentType || 'application/octet-stream';

  const blob = new Blob([arrayBuffer], { type: mimeType });
  triggerBlobDownload(blob, safeName);
}
