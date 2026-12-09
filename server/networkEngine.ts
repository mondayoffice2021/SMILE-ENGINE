import net from 'net';
import dns from 'dns';
import { promisify } from 'util';
import {
  MX_PROVIDER_PATTERNS,
  detectMxProvider,
  detectProviderFromSpf,
  detectProviderFromAutodiscoverHost,
  detectWebmailFromHttp,
  isEmailSecurityGateway,
  isGenericSelfHostedProvider,
  getParentDomainIfSubdomain,
  extractRegistrableDomain,
  type DetectMxProviderOptions,
} from '../services/mxProviderClassifier';

const resolveMx = promisify(dns.resolveMx);
const resolve4 = promisify(dns.resolve4);
const resolveTxt = promisify(dns.resolveTxt);
const resolveCname = promisify(dns.resolveCname);
const resolveSrv = promisify(dns.resolveSrv);

export interface MxCacheEntry {
  isLive: boolean;
  hasMx: boolean;
  hasA?: boolean;
  mxHost?: string;
  mxRecords: string[];
  provider: string;
  webmail?: string | null;
  webmailChecked?: boolean;
  dnsBackendHint?: string | null;
  dnsHintSource?: 'spf' | 'autodiscover' | null;
  dnsHintChecked?: boolean;
  error?: string;
  expiresAt: number;
}

const mxCache = new Map<string, MxCacheEntry>();
const MX_CACHE_TTL_MS = 30 * 60 * 1000;

export const SERVER_MX_PATTERNS: Array<[string, string[]]> = MX_PROVIDER_PATTERNS;

export function detectMxProviderName(
  exchanges: string[],
  targetDomain?: string,
  options?: DetectMxProviderOptions
): string {
  return detectMxProvider(exchanges, targetDomain, options);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label = 'Timeout'): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label)), ms);
    promise.then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function isBlockedPrivateHost(host: string): boolean {
  const h = host.toLowerCase().trim().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost')) {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(h)) {
    const parts = h.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  }
  if (/^(fc|fd|fe80):/i.test(h)) return true;
  return false;
}

async function isHostSafeToFetch(hostname: string): Promise<boolean> {
  if (isBlockedPrivateHost(hostname)) return false;
  try {
    const ips = await withTimeout(resolve4(hostname), 900, 'DNS guard timeout');
    if (!ips || ips.length === 0) return false;
    return ips.every(ip => !isBlockedPrivateHost(ip));
  } catch {
    return false;
  }
}

async function fetchSnippetForFingerprint(url: string, timeoutMs = 2000, maxBytes = 32768): Promise<string | null> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!(await isHostSafeToFetch(parsed.hostname))) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MXInspector/1.0)',
        'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
    });

    const finalUrl = res.url || url;
    try {
      const finalHost = new URL(finalUrl).hostname;
      if (isBlockedPrivateHost(finalHost)) {
        res.body?.cancel().catch(() => {});
        return null;
      }
    } catch {
      return null;
    }

    const headersObj: Record<string, string | undefined> = {
      server: res.headers.get('server') || undefined,
      'set-cookie': res.headers.get('set-cookie') || undefined,
      'x-powered-by': res.headers.get('x-powered-by') || undefined,
      'x-owa-version': res.headers.get('x-owa-version') || undefined,
      'x-feserver': res.headers.get('x-feserver') || undefined,
    };

    // Fast header/redirect URL match before reading body
    const fastMatch = detectWebmailFromHttp('', headersObj, finalUrl);
    if (fastMatch && fastMatch !== 'Loopia') {
      res.body?.cancel().catch(() => {});
      return fastMatch;
    }

    let html = '';
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let total = 0;
      try {
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          total += value.byteLength;
          html += decoder.decode(value, { stream: true });
        }
      } catch {
        // Ignore read aborts after partial snippet
      } finally {
        reader.cancel().catch(() => {});
      }
    }

    return detectWebmailFromHttp(html, headersObj, finalUrl) || fastMatch;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lightweight HTTP probe to identify webmail frontends (Roundcube, cPanel Webmail,
 * Zimbra, Horde, SOGo/Mailcow, Plesk, Exchange/OWA, Loopia redirects, etc.)
 * that do not advertise themselves in DNS MX records.
 */
export async function probeWebmailSoftware(domain: string): Promise<string | null> {
  const clean = domain.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?/, '').split('/')[0].split(':')[0].trim();
  if (!clean || !clean.includes('.') || isBlockedPrivateHost(clean)) return null;

  const root = extractRegistrableDomain(clean) || clean;
  const candidates: string[] = clean.startsWith('webmail.') || clean.startsWith('roundcube.') || clean.startsWith('mail.')
    ? [`https://${clean}`, `http://${clean}`]
    : [`https://webmail.${root}`, `https://mail.${root}`];

  for (const url of candidates) {
    const detected = await fetchSnippetForFingerprint(url, 1800, 32768);
    if (detected) return detected;
  }
  return null;
}

async function resolveMxWithParentFallback(cleanDomain: string): Promise<dns.MxRecord[]> {
  try {
    const direct = await withTimeout(resolveMx(cleanDomain), 1800, 'DNS query timeout');
    if (direct && direct.length > 0) return direct;
  } catch (err) {
    const parent = getParentDomainIfSubdomain(cleanDomain);
    if (!parent) throw err;
    const parentRecs = await withTimeout(resolveMx(parent), 1500, 'DNS parent MX timeout');
    if (parentRecs && parentRecs.length > 0) return parentRecs;
    throw err;
  }

  const parent = getParentDomainIfSubdomain(cleanDomain);
  if (parent) {
    try {
      const parentRecs = await withTimeout(resolveMx(parent), 1500, 'DNS parent MX timeout');
      if (parentRecs && parentRecs.length > 0) return parentRecs;
    } catch {
      // No parent MX either
    }
  }
  return [];
}

/**
 * Pure passive DNS inspection (TXT SPF + Autodiscover CNAME/SRV) to identify the
 * underlying mail platform behind security gateways or generic own-domain MX hosts.
 * Performs DNS lookups only (no HTTP requests) and returns only a category label.
 */
async function resolvePassiveDnsBackendHint(
  cleanDomain: string
): Promise<{ provider: string; source: 'spf' | 'autodiscover' } | null> {
  if (!cleanDomain || !cleanDomain.includes('.') || isBlockedPrivateHost(cleanDomain)) {
    return null;
  }
  const root = extractRegistrableDomain(cleanDomain) || cleanDomain;
  const DNS_HINT_TIMEOUT_MS = 900;

  const [cnameRes, srvRes, txtRes] = await Promise.allSettled([
    withTimeout(resolveCname(`autodiscover.${root}`), DNS_HINT_TIMEOUT_MS, 'DNS CNAME timeout'),
    withTimeout(resolveSrv(`_autodiscover._tcp.${root}`), DNS_HINT_TIMEOUT_MS, 'DNS SRV timeout'),
    withTimeout(resolveTxt(cleanDomain), DNS_HINT_TIMEOUT_MS, 'DNS TXT timeout'),
  ]);

  if (cnameRes.status === 'fulfilled' && Array.isArray(cnameRes.value)) {
    for (const target of cnameRes.value) {
      const hint = detectProviderFromAutodiscoverHost(target, cleanDomain);
      if (hint) return { provider: hint, source: 'autodiscover' };
    }
  }

  if (srvRes.status === 'fulfilled' && Array.isArray(srvRes.value) && srvRes.value.length > 0) {
    const sorted = [...srvRes.value].sort((a, b) => a.priority - b.priority);
    for (const rec of sorted) {
      const hint = detectProviderFromAutodiscoverHost(rec.name, cleanDomain);
      if (hint) return { provider: hint, source: 'autodiscover' };
    }
  }

  if (txtRes.status === 'fulfilled' && Array.isArray(txtRes.value)) {
    const flatTxt = txtRes.value.map(chunks => (Array.isArray(chunks) ? chunks.join('') : String(chunks)));
    const spfHint = detectProviderFromSpf(flatTxt, cleanDomain);
    if (spfHint) return { provider: spfHint, source: 'spf' };
  }

  return null;
}

export async function resolveMxCached(
  domain: string,
  checkA = false,
  detectWebmail = false,
  deepDns = false
): Promise<MxCacheEntry> {
  const cleanDomain = domain
    .toLowerCase()
    .replace(/^(?:https?:\/\/)?(?:www\.)?/, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .split(':')[0]
    .trim();
  const now = Date.now();
  const cached = mxCache.get(cleanDomain);
  const needsDeepDns = (entry: MxCacheEntry) =>
    deepDns &&
    !entry.dnsHintChecked &&
    entry.hasMx &&
    (isEmailSecurityGateway(entry.provider) || isGenericSelfHostedProvider(entry.provider));
  const needsWebmailProbe = (entry: MxCacheEntry) =>
    detectWebmail &&
    !entry.webmailChecked &&
    ((entry.hasMx && isGenericSelfHostedProvider(entry.provider)) || cleanDomain.startsWith('webmail.'));

  if (cached && cached.expiresAt > now && (!checkA || cached.hasMx || cached.hasA !== undefined)) {
    if (needsDeepDns(cached)) {
      const dnsHint = await resolvePassiveDnsBackendHint(cleanDomain);
      cached.dnsHintChecked = true;
      cached.dnsBackendHint = dnsHint?.provider || null;
      cached.dnsHintSource = dnsHint?.source || null;
      if (dnsHint) {
        cached.provider = detectMxProvider(cached.mxRecords, cleanDomain, {
          hasMx: cached.hasMx,
          webmailHint: cached.webmail,
          dnsBackendHint: dnsHint.provider,
        });
      }
    }
    if (!needsWebmailProbe(cached)) {
      return cached;
    }
    const hint = await probeWebmailSoftware(cleanDomain);
    cached.webmail = hint;
    cached.webmailChecked = true;
    if (hint) {
      cached.provider = detectMxProvider(cached.mxRecords, cleanDomain, {
        hasMx: cached.hasMx,
        webmailHint: hint,
        dnsBackendHint: cached.dnsBackendHint,
      });
    }
    return cached;
  }

  let entry: MxCacheEntry;
  try {
    const records = await resolveMxWithParentFallback(cleanDomain);
    const validRecords = (records || []).filter((r) => {
      const ex = (r.exchange || '').toLowerCase().replace(/\.+$/, '').trim();
      return ex.length > 0 && ex.includes('.') && ex !== 'localhost' && ex !== '0.0.0.0' && ex !== '127.0.0.1';
    });
    if (validRecords.length > 0) {
      validRecords.sort((a, b) => a.priority - b.priority);
      const mxRecords = validRecords.map(r => r.exchange.toLowerCase().replace(/\.+$/, ''));
      const provider = detectMxProvider(mxRecords, cleanDomain, { hasMx: true });
      entry = {
        isLive: true,
        hasMx: true,
        hasA: true,
        mxHost: mxRecords[0],
        mxRecords,
        provider,
        webmail: null,
        webmailChecked: false,
        expiresAt: now + MX_CACHE_TTL_MS,
      };
    } else if (records && records.length > 0) {
      entry = {
        isLive: false,
        hasMx: false,
        hasA: false,
        mxRecords: [],
        provider: 'None / Null MX',
        webmail: null,
        webmailChecked: false,
        error: 'Domain publishes Null MX record (does not accept email)',
        expiresAt: now + MX_CACHE_TTL_MS,
      };
    } else {
      let hasA = false;
      if (checkA) {
        try {
          const aRecs = await withTimeout(resolve4(cleanDomain), 1200, 'DNS A timeout');
          hasA = Boolean(aRecs && aRecs.length > 0);
        } catch {}
      }
      entry = {
        isLive: false,
        hasMx: false,
        hasA,
        mxRecords: [],
        provider: detectMxProvider([], cleanDomain, { hasMx: false }),
        webmail: null,
        webmailChecked: false,
        error: hasA ? 'Web domain active (no MX email setup)' : 'No MX records found on domain',
        expiresAt: now + MX_CACHE_TTL_MS,
      };
    }
  } catch (err: any) {
    let hasA = false;
    if (checkA) {
      try {
        const aRecs = await withTimeout(resolve4(cleanDomain), 1200, 'DNS A timeout');
        hasA = Boolean(aRecs && aRecs.length > 0);
      } catch {}
    }
    entry = {
      isLive: false,
      hasMx: false,
      hasA,
      mxRecords: [],
      provider: detectMxProvider([], cleanDomain, { hasMx: false }),
      webmail: null,
      webmailChecked: false,
      error: hasA ? 'Web domain active (no MX email setup)' : (err.code || err.message || 'Domain resolution failed'),
      expiresAt: now + 5 * 60 * 1000,
    };
  }

  if (needsDeepDns(entry)) {
    const dnsHint = await resolvePassiveDnsBackendHint(cleanDomain);
    entry.dnsHintChecked = true;
    entry.dnsBackendHint = dnsHint?.provider || null;
    entry.dnsHintSource = dnsHint?.source || null;
    if (dnsHint) {
      entry.provider = detectMxProvider(entry.mxRecords, cleanDomain, {
        hasMx: entry.hasMx,
        webmailHint: entry.webmail,
        dnsBackendHint: dnsHint.provider,
      });
    }
  }

  if (needsWebmailProbe(entry)) {
    const hint = await probeWebmailSoftware(cleanDomain);
    entry.webmail = hint;
    entry.webmailChecked = true;
    if (hint) {
      entry.provider = detectMxProvider(entry.mxRecords, cleanDomain, {
        hasMx: entry.hasMx,
        webmailHint: hint,
        dnsBackendHint: entry.dnsBackendHint,
      });
    }
  }

  if (mxCache.size > 100000) mxCache.clear();
  mxCache.set(cleanDomain, entry);
  return entry;
}

export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  const count = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        const current = idx++;
        if (current >= items.length) break;
        results[current] = await worker(items[current]);
      }
    })
  );
  return results;
}

let port25ConsecutiveTimeouts = 0;
let port25BlockedUntil = 0;

export function getPort25BlockedUntil(): number {
  return port25BlockedUntil;
}

export function isPort25Blocked(): boolean {
  return Date.now() < port25BlockedUntil;
}

export async function validateSmtp(
  email: string,
  checkSmtp = true
): Promise<{ status: string; detail: string; mxHost?: string; disposable?: boolean; correction?: string }> {
  const [user, domain] = email.split('@');
  if (!user || !domain) return { status: 'invalid', detail: 'Invalid email format' };

  const typoMap: Record<string, string> = {
    'gamil.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.co': 'gmail.com',
    'yaho.com': 'yahoo.com', 'yahou.com': 'yahoo.com',
    'hotmial.com': 'hotmail.com', 'hotmial.co': 'hotmail.com',
    'outlok.com': 'outlook.com', 'outloo.com': 'outlook.com',
    'mson.com': 'msn.com', 'aol.co': 'aol.com'
  };
  const dLower = domain.toLowerCase().trim();
  if (typoMap[dLower]) {
    return { status: 'invalid', detail: `Typo detected. Did you mean @${typoMap[dLower]}?`, correction: typoMap[dLower] };
  }

  const disposableDomains = new Set([
    'temp-mail.org', 'guerrillamail.com', '10minutemail.com', 'mailinator.com', 'sharklasers.com', 'dispostable.com', 'yopmail.com'
  ]);
  if (disposableDomains.has(dLower)) {
    return { status: 'invalid', detail: 'Disposable / temporary email address', disposable: true };
  }

  const mxEntry = await resolveMxCached(dLower, false);
  if (!mxEntry.hasMx || !mxEntry.mxHost) {
    return { status: 'invalid', detail: mxEntry.error || 'No MX records found for domain. Email will bounce.' };
  }

  const bestServer = mxEntry.mxHost;
  const bestServerLower = bestServer.toLowerCase();
  const isOffice365 = bestServerLower.includes('mail.protection.outlook.com') || bestServerLower.includes('outlook.com');
  const isGoogle = bestServerLower.includes('aspmx.l.google.com') || bestServerLower.includes('googlemail.com') || bestServerLower.includes('google.com');

  const fastMxFallbackDetail = isOffice365
    ? 'Microsoft Office 365 Hosted Mailbox (Active MX check ok)'
    : isGoogle
    ? 'Google Workspace Hosted Mailbox (Active MX check ok)'
    : `Active MX check ok (MX: ${bestServer})`;

  if (!checkSmtp || Date.now() < port25BlockedUntil) {
    return { status: 'valid', detail: fastMxFallbackDetail, mxHost: bestServer };
  }

  return new Promise((resolve) => {
    const socket = net.createConnection(25, bestServer);
    let step = 0;
    let resolved = false;
    let connected = false;

    socket.setTimeout(1800);

    const finish = (status: string, detail: string) => {
      if (resolved) return;
      resolved = true;
      socket.destroy();
      resolve({ status, detail, mxHost: bestServer });
    };

    socket.on('connect', () => {
      connected = true;
      port25ConsecutiveTimeouts = 0;
    });

    socket.on('data', (data) => {
      const response = data.toString();
      const code = parseInt(response.substring(0, 3), 10);

      if (step === 0) {
        socket.write(`HELO ${dLower}\r\n`);
        step++;
      } else if (step === 1) {
        socket.write(`MAIL FROM:<validation-test@${dLower}>\r\n`);
        step++;
      } else if (step === 2) {
        socket.write(`RCPT TO:<${email}>\r\n`);
        step++;
      } else if (step === 3) {
        if (code === 250) {
          finish('valid', 'Active mailbox verified on server (HELO 250)');
        } else if (code === 550 || code === 551 || code === 554 || code === 553 || code === 552) {
          finish('invalid', `Mailbox rejected by server: ${response.trim()}`);
        } else {
          finish('valid', `Active MX check ok (Server response code ${code})`);
        }
      }
    });

    socket.on('error', () => {
      if (!connected) {
        port25ConsecutiveTimeouts++;
        if (port25ConsecutiveTimeouts >= 5) {
          port25BlockedUntil = Date.now() + 3 * 60 * 1000;
        }
      }
      finish('valid', fastMxFallbackDetail);
    });

    socket.on('timeout', () => {
      if (!connected) {
        port25ConsecutiveTimeouts++;
        if (port25ConsecutiveTimeouts >= 5) {
          port25BlockedUntil = Date.now() + 3 * 60 * 1000;
        }
      }
      finish('valid', fastMxFallbackDetail);
    });
  });
}
