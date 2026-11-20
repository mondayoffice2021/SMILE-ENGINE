import net from 'net';
import dns from 'dns';
import { promisify } from 'util';

const resolveMx = promisify(dns.resolveMx);
const resolve4 = promisify(dns.resolve4);

export interface MxCacheEntry {
  isLive: boolean;
  hasMx: boolean;
  hasA?: boolean;
  mxHost?: string;
  mxRecords: string[];
  provider: string;
  error?: string;
  expiresAt: number;
}

const mxCache = new Map<string, MxCacheEntry>();
const MX_CACHE_TTL_MS = 30 * 60 * 1000;

export const SERVER_MX_PATTERNS: Array<[string, string[]]> = [
  ['Google Workspace', ['google.com', 'googlemail.com', 'aspmx.l.google.com', 'l.google.com']],
  ['Microsoft 365', ['outlook.com', 'protection.outlook.com', 'hotmail.com', 'microsoft.com', 'office365.com', 'mail.protection.outlook.com']],
  ['Zoho Mail', ['zoho.com', 'zoho.eu', 'zoho.in']],
  ['Mimecast', ['mimecast.com']],
  ['Proofpoint', ['pphosted.com', 'ppe-hosted.com', 'proofpoint.com']],
  ['GoDaddy', ['secureserver.net']],
  ['Namecheap / PrivateEmail', ['registrar-servers.com', 'oxcs.net', 'privateemail.com']],
  ['Fastmail', ['fastmail.com', 'messagingengine.com']],
  ['ProtonMail', ['protonmail.ch', 'proton.me']],
  ['Yandex', ['yandex.net', 'yandex.com', 'yandex.ru']],
  ['Amazon SES / WorkMail', ['amazonses.com', 'awsapps.com']],
  ['Rackspace', ['emailsrvr.com']],
  ['OVHcloud', ['ovh.net', 'ovh.com', 'ovh.ca']],
  ['Mailgun', ['mailgun.org', 'mailgun.com']],
  ['SendGrid', ['sendgrid.net']],
  ['Brevo / Sendinblue', ['sendinblue.com', 'brevo.com']],
  ['Cisco IronPort', ['iphmx.com', 'ironport.com']],
  ['Barracuda', ['barracudanetworks.com', 'ess.barracuda.com']],
  ['Apple iCloud', ['icloud.com', 'apple.com']],
];

export function detectMxProviderName(exchanges: string[]): string {
  for (const [provider, patterns] of SERVER_MX_PATTERNS) {
    for (const ex of exchanges) {
      for (const p of patterns) {
        if (ex.includes(p)) return provider;
      }
    }
  }
  return 'Private / Custom Server';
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

export async function resolveMxCached(domain: string, checkA = false): Promise<MxCacheEntry> {
  const cleanDomain = domain.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?/, '').split('/')[0].trim();
  const now = Date.now();
  const cached = mxCache.get(cleanDomain);
  if (cached && cached.expiresAt > now && (!checkA || cached.hasMx || cached.hasA !== undefined)) {
    return cached;
  }

  let entry: MxCacheEntry;
  try {
    const records = await withTimeout(resolveMx(cleanDomain), 1800, 'DNS query timeout');
    if (records && records.length > 0) {
      records.sort((a, b) => a.priority - b.priority);
      const mxRecords = records.map(r => r.exchange.toLowerCase());
      const provider = detectMxProviderName(mxRecords);
      entry = {
        isLive: true,
        hasMx: true,
        hasA: true,
        mxHost: records[0].exchange,
        mxRecords,
        provider,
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
        provider: 'Private / Custom Server',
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
      provider: 'Private / Custom Server',
      error: hasA ? 'Web domain active (no MX email setup)' : (err.code || err.message || 'Domain resolution failed'),
      expiresAt: now + 5 * 60 * 1000,
    };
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
