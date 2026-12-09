import { isPublicDomain } from '../constants/domains';
import { safeFetchJson, resolveDomainMxClientSide } from './safeFetch';
import { cleanEmailToken } from './emailSanitizer';

export type NonBusinessCategory = 
  | 'bank' 
  | 'government' 
  | 'education' 
  | 'news' 
  | 'webmaster_bot' 
  | 'computer_generated'
  | 'public_webmail'
  | 'invalid'
  | 'dead_mx';

export type JunkSubType =
  | 'url_encoded'
  | 'ticketing_migration_token'
  | 'mail_trace_log'
  | 'uuid_guid'
  | 'numeric_web_handle'
  | 'automated_bot'
  | 'alphanumeric_hash'
  | 'scraping_artifact'
  | 'dummy_account';

export interface BusinessFilterOptions {
  filterBank?: boolean;
  filterGovernment?: boolean;
  filterEducation?: boolean;
  filterNews?: boolean;
  filterWebmasterBot?: boolean;
  filterComputerGenerated?: boolean;
  filterPublicWebmail?: boolean;
  filterBadSyntax?: boolean;
  filterDisposable?: boolean;
}

export const DEFAULT_BUSINESS_FILTER_OPTIONS: BusinessFilterOptions = {
  filterBank: true,
  filterGovernment: true,
  filterEducation: true,
  filterNews: true,
  filterWebmasterBot: true,
  filterComputerGenerated: true,
  filterPublicWebmail: true, // Clean public emails like Gmail by default in sender hygiene
  filterBadSyntax: true,
  filterDisposable: true,
};

export interface BusinessFilterResult {
  isBusiness: boolean;
  category: 'business' | NonBusinessCategory;
  junkSubType?: JunkSubType;
  reason?: string;
  matchedRule?: string;
}

// Protected business usernames that should NEVER be filtered as junk or bots
// User requested: "the username should be name@ or first.lastname@ or like office@ etc", "leave info, sales, order"
export const PROTECTED_BUSINESS_USERNAMES = new Set([
  'name', 'info', 'information', 'sales', 'order', 'orders', 'orderdesk',
  'contact', 'contacts', 'support', 'help', 'service', 'services',
  'inquiry', 'inquiries', 'enquiry', 'enquiries',
  'export', 'exports', 'import', 'imports',
  'procurement', 'purchasing', 'purchase', 'buyer',
  'billing', 'invoice', 'invoices', 'accounting', 'finance',
  'office', 'hello', 'general', 'commercial', 'marketing',
  'operations', 'logistics', 'quotes', 'quotation', 'rfq', 'rfqs',
  'booking', 'bookings', 'reservations', 'customercare', 'team'
]);

export function isProtectedBusinessUser(user: string): boolean {
  const cleanUser = (user || '').toLowerCase().trim();
  if (PROTECTED_BUSINESS_USERNAMES.has(cleanUser)) return true;
  // Handle dotted, hyphenated or prefixed variations like info.uk, sales-team, order.usa, contact_eu
  const baseUser = cleanUser.split(/[._-]/)[0];
  return PROTECTED_BUSINESS_USERNAMES.has(baseUser);
}

// 1. Bank & Financial institutions
const BANK_KEYWORDS = [
  'bank', 'banco', 'banque', 'banca', 'banking', 'creditunion', 'credit-union',
  'capital', 'finance', 'financial', 'invest', 'investment', 'chase', 'wellsfargo',
  'citi', 'citibank', 'citigroup', 'hsbc', 'barclays', 'santander', 'ubs', 'deutschebank',
  'standardchartered', 'pnc', 'usbank', 'truist', 'schwab', 'fidelity',
  'vanguard', 'paypal', 'stripe', 'visa', 'mastercard', 'amex', 'americanexpress',
  'klarna', 'revolut', 'wise.com', 'monzo', 'n26', 'crypto', 'binance', 'coinbase',
  'kraken', 'blockchain', 'wallet', 'treasury', 'lending', 'mortgage', 'wealth',
  'goldmansachs', 'morganstanley', 'blackrock', 'bofa', 'bankofamerica',
  'jpmorgan', 'credit-agricole', 'societegenerale', 'bnpparibas', 'commerzbank',
  'rabobank', 'abnamro', 'ingbank', 'caixabank', 'bbva', 'unicredit', 'intesasanpaolo'
];

const EXACT_BANK_DOMAINS = new Set([
  'chase.com', 'wellsfargo.com', 'citi.com', 'citibank.com', 'citigroup.com', 'hsbc.com',
  'barclays.com', 'barclays.co.uk', 'santander.com', 'santander.co.uk', 'ubs.com', 'db.com', 'sc.com',
  'pnc.com', 'usbank.com', 'truist.com', 'schwab.com', 'fidelity.com',
  'vanguard.com', 'paypal.com', 'stripe.com', 'visa.com', 'mastercard.com',
  'americanexpress.com', 'revolut.com', 'wise.com', 'binance.com', 'coinbase.com',
  'bankofamerica.com', 'goldmansachs.com', 'morganstanley.com', 'blackrock.com',
  'jpmorgan.com', 'jpmorganchase.com', 'td.com', 'tdbank.com', 'bmo.com', 'rbc.com',
  'scotiabank.com', 'cibc.com', 'commbank.com.au', 'westpac.com.au', 'anz.com', 'nab.com.au',
  'dbs.com', 'ocbc.com', 'uobgroup.com', 'lloydsbank.com', 'natwest.com', 'rbs.co.uk'
]);

// 2. Government & Military
const GOV_TLD_SUBSTRINGS = [
  '.gov', '.mil', '.gouv.', '.gob.', '.go.jp', '.go.kr', '.go.id', '.go.th',
  '.gv.at', '.admin.ch', '.gov.uk', '.gov.in', '.gov.cn', '.gov.au', '.gov.br',
  '.gov.it', '.gov.za', '.europa.eu', '.belgium.be', '.etat.', '.bund.',
  '.gc.ca', '.gob.mx', '.gov.sg', '.gov.my', '.govt.nz', '.gov.pl', '.gov.tr',
  '.gov.ru', '.gov.ar', '.gov.co', '.gov.cl', '.gov.pe', '.gov.gr', '.gov.ro',
  '.gov.ng', '.gov.ph', '.gov.bd', '.gov.pk', '.gov.vn', '.gov.ae', '.gov.sa',
  '.gov.eg', '.gov.il', '.gov.ie', '.gov.scot', '.gov.wales'
];

const GOV_KEYWORDS = [
  'parliament', 'ministry', 'senate', 'congress', 'embassy', 'consulate',
  'police', 'customs', 'irs.gov', 'fbi.gov', 'cia.gov', 'bundeswehr',
  'bundestag', 'prefecture', 'municipality', 'cityhall', 'state.gov',
  'governance', 'department-of-', 'dept-of-', 'gov-', 'whitehouse', 'pentagon'
];

// 3. Education & Academic
const EDU_TLD_SUBSTRINGS = [
  '.edu', '.ac.uk', '.ac.in', '.ac.jp', '.ac.kr', '.ac.nz', '.ac.za',
  '.ac.at', '.ac.be', '.edu.cn', '.edu.au', '.edu.sg', '.edu.hk',
  '.edu.my', '.edu.tw', '.edu.tr', '.edu.eg', '.edu.ng', '.edu.pk',
  '.edu.ph', '.edu.co', '.edu.ar', '.edu.br', '.edu.mx', '.school.nz',
  '.edu.ca', '.k12.', '.school.'
];

const EDU_KEYWORDS = [
  'university', 'universitaet', 'universidad', 'universite', 'universite',
  'college', 'harvard', 'stanford', 'oxford', 'cambridge', 'mit.edu',
  'school', 'academy', 'campus', 'alumni', 'student', 'faculty',
  'professor', 'k12', 'highschool', 'polytechnic', 'kindergarten',
  'yale.edu', 'princeton.edu', 'columbia.edu', 'berkeley.edu'
];

// 4. News & Media
const NEWS_DOMAINS = new Set([
  'cnn.com', 'bbc.com', 'bbc.co.uk', 'reuters.com', 'bloomberg.com', 'nytimes.com',
  'wsj.com', 'washingtonpost.com', 'theguardian.com', 'apnews.com', 'forbes.com',
  'ft.com', 'spiegel.de', 'lefigaro.fr', 'lemonde.fr', 'corriere.it', 'asahi.com',
  'yomiuri.co.jp', 'xinhuanet.com', 'chinadaily.com.cn', 'huffpost.com', 'buzzfeed.com',
  'foxnews.com', 'nbcnews.com', 'cbsnews.com', 'economist.com', 'politico.com',
  'aljazeera.com', 'dw.com', 'zeit.de', 'faz.net', 'bild.de', 'elpais.com'
]);

const NEWS_DOMAIN_KEYWORDS = [
  'news', 'press', 'gazette', 'tribune', 'media', 'journal', 'times', 'post',
  'herald', 'broadcast', 'chronicle', 'daily', 'magazine', 'reporters',
  'editorial', 'journalism', 'pressrelease', 'wire', 'broadcasting', 'tvnews',
  'radiostation', 'newspaper', 'pubblica'
];

const NEWS_USERNAMES = new Set([
  'press', 'media', 'news', 'editor', 'editorial', 'journalism', 'reporters',
  'journalist', 'newsroom', 'anchors', 'desk', 'breakingnews'
]);

// 5. Webmaster & Automated Bot / Technical Mailboxes
const FORBIDDEN_USERNAMES = new Set([
  'webmaster', 'postmaster', 'hostmaster', 'root', 'abuse', 'noc', 'security',
  'admin', 'administrator', 'helpdesk', 'mailer-daemon', 'mailerdaemon', 'daemon',
  'system', 'sysadmin', 'network', 'dns', 'server', 'ssl', 'cert', 'whois',
  'contact-form', 'donotreply', 'do-not-reply', 'do_not_reply', 'no-reply', 'noreply', 'no_reply',
  'bounce', 'bounces', 'bouncing', 'bounced', 'mailer', 'notification', 'notifications',
  'alert', 'alerts', 'newsletter', 'newsletters', 'marketing-automation',
  'auto-confirm', 'autoconfirm', 'auto-reply', 'autoreply', 'autoresponder', 'support-tickets',
  'tickets', 'zendesk', 'jira', 'gitlab', 'github', 'bitbucket', 'tracking', 'spam', 'bulk',
  'unsubscribe', 'optout', 'automatic', 'reply-to', 'null', 'devnull', 'void',
  'bot', 'robot', 'crawler', 'spider', 'spamtrap', 'honeypot', 'trap', 'cron', 'webhook', 'webhooks',
  // User requested: "junk email like webmaster, user etc"
  'user', 'users', 'username', 'user1', 'user2', 'test', 'testing', 'testuser', 'demo',
  'sample', 'example', 'anonymous', 'dummy', 'fake', 'fakemail', 'noemail', 'nobody', 'temp',
  'placeholder', 'trash', 'junk', 'none'
]);

const JUNK_USER_PATTERNS = [
  /^image\d+/i,
  /^part\d+/i,
  /^attachment\d+/i,
  /^frame\d+/i,
  /^thumb\d+/i,
  /^clip\d+/i,
  /^img\d+/i,
  /^file\d+/i,
  /^document\d+/i,
  /^scan\d+/i,
  /^button\d+/i,
  /^icon\d+/i,
  /^logo\d+/i,
  /^asset\d+/i
];

// 6. Disposable Domains
const DISPOSABLE_DOMAINS = new Set([
  'temp-mail.org', 'tempmail.com', 'tempmail.net', '10minutemail.com', 'guerrillamail.com',
  'guerrillamail.org', 'guerrillamail.net', 'mailinator.com', 'sharklasers.com', 'dispostable.com',
  'yopmail.com', 'yopmail.fr', 'throwawaymail.com', 'fakeinbox.com', 'trashmail.com',
  'trashmail.net', 'trashmail.org', 'generator.email', 'crazymailing.com', 'inboxbear.com',
  'emailondeck.com', 'burnermail.io', 'getnada.com', 'maildrop.cc', 'mohmal.com', 'getairmail.com',
  'mytemp.email', 'tempail.com', 'trash-mail.com', 'trashinbox.com', 'mailnesia.com', 'mintemail.com'
]);

// 7. Common Webmail Typos & Placeholder Domains (Malformed / Fake Domains)
const WEBMAIL_TYPOS = new Set([
  'gamil.com', 'gmal.com', 'gmial.com', 'gmaul.com', 'gnail.com', 'gmaill.com', 'gamail.com',
  'gamil.co', 'gmaill.co', 'gmal.co', 'gmail.con', 'gmail.cm', 'gmail.om', 'gmail.co',
  'hotmial.com', 'hotmial.co', 'hotmaill.com', 'hotmil.com', 'hormail.com', 'hotmal.com',
  'hotmai.com', 'hotmail.con',
  'outlok.com', 'outloo.com', 'outlock.com', 'outllok.com', 'outlok.co', 'outlook.con',
  'yaho.com', 'yahou.com', 'yhaoo.com', 'yahooo.com', 'yhoo.com', 'yahoo.con',
  'icoud.com', 'iclud.com', 'iclould.com', 'prtonmail.com', 'prton.me', 'protonmail.con'
]);

const INVALID_PLACEHOLDER_DOMAINS = new Set([
  'example.com', 'example.org', 'example.net', 'test.com', 'invalid.com', 'domain.com',
  'email.com', 'yoursite.com', 'yourdomain.com', 'company.com', 'website.com', 'sample.com',
  'localhost', 'sentry.io', 'ingest.sentry.io', 'wixpress.com', 'placeholder.com', 'none.com'
]);

const INVALID_TLDS = new Set([
  'local', 'invalid', 'test', 'example', 'localhost', 'lan', 'home', 'internal', 'onion', 'arpa'
]);

// Precompiled single-pass RegExes for O(1) keyword/pattern matching
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const GOV_TLD_REGEX = new RegExp(
  `(?:^|\\.)(?:gov|gouv|gob|mil|gv|bund|etat)(?:$|\\.)|(?:^|\\.)(?:admin\\.ch|europa\\.eu)$|(?:${GOV_TLD_SUBSTRINGS.map(escapeRe).join('|')})`,
  'i'
);
const GOV_KEYWORD_REGEX = new RegExp(`(?:${GOV_KEYWORDS.map(escapeRe).join('|')})`, 'i');
const BANK_KEYWORD_REGEX = new RegExp(`(?:${BANK_KEYWORDS.map(escapeRe).join('|')})`, 'i');
const EDU_TLD_REGEX = new RegExp(
  `(?:^|\\.)(?:edu|ac)(?:$|\\.)|\\.school\\.nz$|(?:${EDU_TLD_SUBSTRINGS.map(escapeRe).join('|')})`,
  'i'
);
const EDU_KEYWORD_REGEX = new RegExp(`(?:${EDU_KEYWORDS.map(escapeRe).join('|')})`, 'i');
const NEWS_KEYWORD_REGEX = new RegExp(`(?:${NEWS_DOMAIN_KEYWORDS.map(escapeRe).join('|')})`, 'i');

const EMAIL_SYNTAX_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const BOT_USER_MARKER_REGEX = /(?:noreply|no-reply|no_reply|donotreply|do-not-reply|do_not_reply|newsletter|bounce|bounces|mailerdaemon|mailer-daemon|automated|auto-confirm|autoconfirm|auto-reply|autoreply|autoresponder|notification|notifications|unsubscribe|optout|system|sysadmin|postmaster|webmaster|hostmaster|spamtrap|honeypot|^daemon)/i;
const CLEAN_TARGET_BOT_REGEX = /(?:noreply|no-reply|donotreply|do-not-reply|newsletter|bounce|^daemon)/i;
const JUNK_USER_COMBINED_REGEX = /^(?:image|part|attachment|frame|thumb|clip|img|file|document|scan|button|icon|logo|asset)\d+/i;

const FILE_EXT_USER_REGEX = /\.(?:gif|jpe?g|png|bmp|svg|pdf|docx?|zip|rar|exe|dll|bin|ico|webp|css|js)$/i;
const URL_ENCODED_REGEX = /%[0-9a-f]{2}/i;
const UUID_USER_REGEX = /\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?|^[0-9a-f]{24}$|^[0-9a-f]{32}$|[0-9a-f]{6,}-[0-9a-f]{4,}-[0-9a-f]{4,}/i;
const MAIL_TRACE_SOFTWARE_REGEX = /(?:^|[._-])(?:hmail|hmailserver|postfix|sendmail|exim|qmail|dovecot|amavis|spamassassin|rspamd|procmail|phpmailer|swiftmailer|nodemailer|message-?id|msg-?id|thread-?id|bounce-?id|verp|prvs|srs[01]|smarthost|spooler)(?:$|[._-]|\d)/i;
const UNIX_EPOCH_SEGMENT_REGEX = /(?:^|[._-])1[3-9]\d{8}(?:\d{3})?(?:$|[._-])/;
const MULTI_NUMERIC_TRACE_REGEX = /^\d+(?:[._-]\d+){1,}(?:[._-][a-z0-9_-]+)*$/i;
const MIGRATION_SCRIPT_USER_REGEX = /(?:^|[._-])(?:mig|migration|migrate|o365|0365|m365|autoprovision|provisioning|webhooks?|cron|nagios|zabbix|jenkins|deploy-?bot|faxmachine)(?:$|[._-]|\d)|^(?:tasks?|tickets?|sync)[._-]?\d+$/i;

const TICKETING_TASK_DOMAINS = new Set([
  'teamwork.com', 'zendesk.com', 'freshdesk.com', 'freshservice.com',
  'helpscout.net', 'intercom-mail.com', 'intercom.io', 'asana.com',
  'trello.com', 'atlassian.net', 'jira.com', 'clickup.com', 'monday.com',
  'linear.app', 'basecamp.com', 'wrike.com', 'servicenow.com',
  'hubspotemail.net', 'pardot.com', 'marketo.com', 'mandrillapp.com',
  'sendgrid.net', 'amazonses.com', 'mailgun.org', 'postmarkapp.com',
  'sparkpostmail.com', 'rsgsv.net', 'mcsv.net', 'mcdlv.net'
]);
const AUTOMATED_SUBDOMAIN_REGEX = /^(?:tasks?|tickets?|notify|notifications?|alerts?|mailer|bounce|bounces|noreply|no-reply|donotreply|automated|daemon|webhooks?|verp|tracking|trk|events|msgs?|mg\d*|em\d+)\./i;

const CHINESE_NUMERIC_HANDLE_DOMAINS = new Set([
  'qq.com', 'vip.qq.com', 'foxmail.com', 'sohu.com', 'vip.sohu.com',
  '163.com', '126.com', 'yeah.net', 'sina.com', 'sina.cn', 'vip.sina.com',
  'aliyun.com', '21cn.com', 'tom.com', '139.com', '189.cn', 'wo.cn'
]);
const CHINESE_NUMERIC_USER_REGEX = /^(?:\d{4,}|[a-z]{0,2}\d{5,}|\d+[-_.]\d+(?:[-_.]\d+)*)$/i;

function isTicketingOrAutomatedDomain(domain: string): boolean {
  if (TICKETING_TASK_DOMAINS.has(domain)) return true;
  for (const d of TICKETING_TASK_DOMAINS) {
    if (domain.endsWith('.' + d)) return true;
  }
  const dotCount = domain.split('.').length - 1;
  if (dotCount >= 2 && AUTOMATED_SUBDOMAIN_REGEX.test(domain)) {
    // Avoid false positive on 3-label ccTLD roots like tasks.co.uk
    if (!(dotCount === 2 && /\.(?:co|com|org|net|gov|edu|ac)\.[a-z]{2}$/i.test(domain))) {
      return true;
    }
  }
  return false;
}

function isChineseNumericWebmail(user: string, domain: string): boolean {
  const isCnDomain =
    CHINESE_NUMERIC_HANDLE_DOMAINS.has(domain) ||
    domain.endsWith('.qq.com') ||
    domain.endsWith('.sohu.com') ||
    domain.endsWith('.163.com') ||
    domain.endsWith('.126.com') ||
    domain.endsWith('.sina.com');
  return isCnDomain && CHINESE_NUMERIC_USER_REGEX.test(user);
}

const SYMBOL_USER_REGEX = /[+=%*~!?{}^$#&|/\\]/;
const HYPHEN_NUM_1 = /^\d+[-_.]\d+([-_.]\d+)*$/;
const HYPHEN_NUM_2 = /(^|[-_.])\d{4,}([-_.]|$)/;
const HEX_HASH_1 = /^[0-9a-f]{10,}$/i;
const HEX_HASH_2 = /[0-9a-f]{12,}/i;
const PURE_NUMERIC_REGEX = /^\d{3,}$/;
const YEAR_SUFFIX_REGEX = /^[a-z._-]{2,}(?:19\d{2}|20[0-3]\d)$/i;
const DUMMY_ACCOUNT_REGEX = /^(?:test|demo|sample|asdf|qwerty|123456|testing|fake|foo|bar|null|none|devnull|user|users|username|user1|user2|dummy|placeholder)$/i;

// Domain classification memoization cache (turns repeated domain checks into O(1) lookup)
const domainEvalCache = new Map<string, BusinessFilterResult>();

function getOptionsMask(options: BusinessFilterOptions): number {
  let mask = 0;
  if (options.filterDisposable !== false) mask |= 1;
  if (options.filterBadSyntax !== false) mask |= 2;
  if (options.filterGovernment !== false) mask |= 4;
  if (options.filterBank !== false) mask |= 8;
  if (options.filterEducation !== false) mask |= 16;
  if (options.filterNews !== false) mask |= 32;
  if (options.filterPublicWebmail === true) mask |= 64;
  return mask;
}

const DOMAIN_OK_RESULT: BusinessFilterResult = { isBusiness: true, category: 'business' };

function classifyDomainCached(domain: string, options: BusinessFilterOptions): BusinessFilterResult {
  const mask = getOptionsMask(options);
  const cacheKey = `${mask}:${domain}`;
  const cached = domainEvalCache.get(cacheKey);
  if (cached) return cached;

  let res: BusinessFilterResult = DOMAIN_OK_RESULT;

  if ((mask & 1) && DISPOSABLE_DOMAINS.has(domain)) {
    res = {
      isBusiness: false,
      category: 'invalid',
      reason: 'Temporary / disposable throwaway email service',
      matchedRule: `Disposable domain ${domain}`
    };
  } else if ((mask & 2) && WEBMAIL_TYPOS.has(domain)) {
    res = {
      isBusiness: false,
      category: 'invalid',
      reason: `Misspelled webmail domain (@${domain})`,
      matchedRule: `Typo domain`
    };
  } else if ((mask & 4) && GOV_TLD_REGEX.test(domain)) {
    res = {
      isBusiness: false,
      category: 'government',
      reason: 'Government or military agency domain (.gov/.mil/.gouv/.gob)',
      matchedRule: 'Gov domain'
    };
  } else if ((mask & 4) && GOV_KEYWORD_REGEX.test(domain)) {
    res = {
      isBusiness: false,
      category: 'government',
      reason: 'Government organization keyword in domain',
      matchedRule: 'Gov domain keyword'
    };
  } else if ((mask & 8) && (domain.endsWith('.bank') || domain.endsWith('.creditunion') || EXACT_BANK_DOMAINS.has(domain))) {
    res = {
      isBusiness: false,
      category: 'bank',
      reason: 'Banking or financial service institution',
      matchedRule: `Financial domain ${domain}`
    };
  } else if ((mask & 8) && BANK_KEYWORD_REGEX.test(domain)) {
    res = {
      isBusiness: false,
      category: 'bank',
      reason: 'Bank or financial institution keyword',
      matchedRule: `Bank keyword in ${domain}`
    };
  } else if ((mask & 16) && EDU_TLD_REGEX.test(domain)) {
    res = {
      isBusiness: false,
      category: 'education',
      reason: 'Educational or academic institution domain (.edu/.ac)',
      matchedRule: 'Edu domain'
    };
  } else if ((mask & 16) && EDU_KEYWORD_REGEX.test(domain)) {
    res = {
      isBusiness: false,
      category: 'education',
      reason: 'Academic institution or university keyword',
      matchedRule: 'Edu keyword'
    };
  } else if ((mask & 32) && NEWS_DOMAINS.has(domain)) {
    res = {
      isBusiness: false,
      category: 'news',
      reason: 'News or media outlet domain',
      matchedRule: `News publication ${domain}`
    };
  } else if ((mask & 32) && NEWS_KEYWORD_REGEX.test(domain)) {
    res = {
      isBusiness: false,
      category: 'news',
      reason: 'News, media, or press agency',
      matchedRule: `Media keyword in ${domain}`
    };
  } else if ((mask & 64) && isPublicDomain(domain)) {
    res = {
      isBusiness: false,
      category: 'public_webmail',
      reason: 'Free consumer public webmail provider (Gmail/Yahoo/Outlook/etc.)',
      matchedRule: `Public domain ${domain}`
    };
  }

  if (domainEvalCache.size > 50000) domainEvalCache.clear();
  domainEvalCache.set(cacheKey, res);
  return res;
}

/**
 * Validates whether an email is a legitimate commercial/business email
 * or falls into excluded non-business categories (Bank, Gov, Edu, News, Webmaster/Bot, Computer Generated, Public Webmail, Invalid).
 */
export function classifyBusinessEmail(
  email: string, 
  options: BusinessFilterOptions = DEFAULT_BUSINESS_FILTER_OPTIONS
): BusinessFilterResult {
  const trimmed = cleanEmailToken(email || '');
  
  const atIdx = trimmed.indexOf('@');
  if (!trimmed || atIdx <= 0) {
    return { isBusiness: false, category: 'invalid', reason: 'Missing @ symbol' };
  }

  if (trimmed.indexOf('@', atIdx + 1) !== -1) {
    return { isBusiness: false, category: 'invalid', reason: 'Multiple @ symbols' };
  }

  const user = trimmed.slice(0, atIdx).trim().toLowerCase();
  const domain = trimmed.slice(atIdx + 1).trim().toLowerCase();

  if (!user || !domain || trimmed.length > 254 || user.length > 64) {
    return { isBusiness: false, category: 'invalid', reason: 'Empty or oversized email address' };
  }

  if (user.startsWith('.') || user.endsWith('.') || user.includes('..') || domain.includes('..')) {
    return { isBusiness: false, category: 'invalid', reason: 'Malformed dots in email address' };
  }

  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return { isBusiness: false, category: 'invalid', reason: 'Invalid or missing domain TLD' };
  }

  const domainLabels = domain.split('.');
  const lastTld = domainLabels[domainLabels.length - 1] || '';
  if (
    INVALID_TLDS.has(lastTld) ||
    INVALID_PLACEHOLDER_DOMAINS.has(domain) ||
    (!/^xn--[a-z0-9-]+$/i.test(lastTld) && !/^[a-z]{2,24}$/i.test(lastTld))
  ) {
    return { isBusiness: false, category: 'invalid', reason: `Invalid or placeholder domain (@${domain})` };
  }

  if (!EMAIL_SYNTAX_REGEX.test(trimmed)) {
    return { isBusiness: false, category: 'invalid', reason: 'Malformed email syntax characters' };
  }

  // Explicit junk-prefix & trace detection (runs before public webmail/domain buckets so junk sub-types are surfaced accurately)
  // A. URL-Encoded Prefixes (%20..., %6B%68och...)
  if (URL_ENCODED_REGEX.test(user) || URL_ENCODED_REGEX.test(domain)) {
    return {
      isBusiness: false,
      category: 'computer_generated',
      junkSubType: 'url_encoded',
      reason: `URL-encoded percent-hex prefix/string ("${user}@") artifact`,
      matchedRule: 'URL-encoded prefix (%XX)'
    };
  }

  // B. Automated Ticketing & Task Manager Domains (e.g. tasks.teamwork.com, zendesk, asana, notify.*)
  if (options.filterWebmasterBot !== false && isTicketingOrAutomatedDomain(domain)) {
    return {
      isBusiness: false,
      category: 'webmaster_bot',
      junkSubType: 'ticketing_migration_token',
      reason: `Automated notification / ticketing system domain (@${domain})`,
      matchedRule: `Ticketing/notification domain ${domain}`
    };
  }

  // C. Migration / Script / Provisioning User Tokens (e.g. 0365.mig@, provision@, webhook@)
  if (options.filterWebmasterBot !== false && MIGRATION_SCRIPT_USER_REGEX.test(user)) {
    return {
      isBusiness: false,
      category: 'webmaster_bot',
      junkSubType: 'ticketing_migration_token',
      reason: `System migration / script / ticketing token ("${user}@")`,
      matchedRule: `Migration/ticketing token "${user}"`
    };
  }

  // D. UUID / GUID Strings (e.g. 00e0e83d-d793-36d3-2ce3-4da60678bbe2@...)
  if (options.filterComputerGenerated !== false && UUID_USER_REGEX.test(user)) {
    return {
      isBusiness: false,
      category: 'computer_generated',
      junkSubType: 'uuid_guid',
      reason: 'Database UUID / GUID identifier in username',
      matchedRule: 'UUID / GUID string'
    };
  }

  // E. Log & Mail Server Trace Strings (e.g. 05.32354.1661280799510.hmail..., 1478.1733146500926.hmail...)
  if (
    options.filterComputerGenerated !== false &&
    (MAIL_TRACE_SOFTWARE_REGEX.test(user) || UNIX_EPOCH_SEGMENT_REGEX.test(user) || MULTI_NUMERIC_TRACE_REGEX.test(user))
  ) {
    return {
      isBusiness: false,
      category: 'computer_generated',
      junkSubType: 'mail_trace_log',
      reason: `Mail server log trace / Unix timestamp / sequence ID ("${user}@")`,
      matchedRule: 'Mail trace log string'
    };
  }

  // F. Random QQ / Sohu / Chinese Web Service Numeric Handles (e.g. 1042195826@qq.com, 1243097631283437568@sohu.com)
  if (
    (options.filterComputerGenerated !== false || options.filterPublicWebmail === true) &&
    isChineseNumericWebmail(user, domain)
  ) {
    return {
      isBusiness: false,
      category: 'computer_generated',
      junkSubType: 'numeric_web_handle',
      reason: `Mass-imported numeric user handle from Chinese web service (@${domain})`,
      matchedRule: `QQ/Sohu numeric handle @${domain}`
    };
  }

  // Fast O(1) memoized domain checks (disposable, typo, gov, bank, edu, news, public webmail)
  const domainRes = classifyDomainCached(domain, options);
  if (!domainRes.isBusiness) {
    return domainRes;
  }

  if (options.filterEducation !== false && EDU_KEYWORD_REGEX.test(user)) {
    return {
      isBusiness: false,
      category: 'education',
      reason: 'Academic institution or university keyword',
      matchedRule: 'Edu keyword'
    };
  }

  if (options.filterNews !== false && NEWS_USERNAMES.has(user)) {
    return {
      isBusiness: false,
      category: 'news',
      reason: 'Press/media desk mailbox',
      matchedRule: `Press mailbox "${user}@"`
    };
  }

  // Check if username is an explicitly protected commercial/business mailbox (e.g. info, sales, order, office)
  const isProtected = isProtectedBusinessUser(user);

  // 6. Webmaster, Technical, No-Reply & Bot Filter
  if (options.filterWebmasterBot !== false && !isProtected) {
    if (FORBIDDEN_USERNAMES.has(user)) {
      return { 
        isBusiness: false, 
        category: 'webmaster_bot',
        junkSubType: 'automated_bot',
        reason: 'Technical, generic, or automated system mailbox', 
        matchedRule: `Username "${user}"` 
      };
    }

    if (BOT_USER_MARKER_REGEX.test(user)) {
      return { 
        isBusiness: false, 
        category: 'webmaster_bot',
        junkSubType: 'automated_bot',
        reason: 'Automated notification, no-reply or system bot mailbox', 
        matchedRule: `Contains automated marker in "${user}"` 
      };
    }
  }

  // 7. Computer-Generated / Alphanumeric Hashes / Excessive Numbers / Symbols / Scraping Artifacts
  if (options.filterComputerGenerated !== false && !isProtected) {
    if (user.includes('+')) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'ticketing_migration_token',
        reason: 'Automated plus-address / ticketing token',
        matchedRule: `Plus-addressing "${user}"`
      };
    }

    if (SYMBOL_USER_REGEX.test(user)) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'alphanumeric_hash',
        reason: 'Unwanted alphanumeric symbols in username',
        matchedRule: 'Symbol characters'
      };
    }

    const isJunkPattern = JUNK_USER_COMBINED_REGEX.test(user);
    const hasFileExt = FILE_EXT_USER_REGEX.test(user);
    if (isJunkPattern || hasFileExt) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'scraping_artifact',
        reason: 'Attachment file or scraping artifact',
        matchedRule: isJunkPattern ? 'Attachment pattern' : 'File extension'
      };
    }

    if (HYPHEN_NUM_1.test(user) || HYPHEN_NUM_2.test(user)) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'mail_trace_log',
        reason: 'Numeric timestamp or calendar tracking token ID',
        matchedRule: 'Hyphenated numeric ID'
      };
    }

    if (HEX_HASH_1.test(user) || HEX_HASH_2.test(user)) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'alphanumeric_hash',
        reason: 'Hexadecimal hash / machine-generated mailbox ID',
        matchedRule: 'Hex hash'
      };
    }

    if (PURE_NUMERIC_REGEX.test(user)) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'numeric_web_handle',
        reason: `Pure numeric mailbox ID (${user.length} digits in username)`,
        matchedRule: 'Pure numeric ID'
      };
    }

    let numDigits = 0;
    for (let i = 0; i < user.length; i++) {
      const code = user.charCodeAt(i);
      if (code >= 48 && code <= 57) numDigits++;
    }

    if (numDigits > 0 && !YEAR_SUFFIX_REGEX.test(user)) {
      if (numDigits >= 4) {
        return {
          isBusiness: false,
          category: 'computer_generated',
          junkSubType: 'alphanumeric_hash',
          reason: `Excessive numeric characters (${numDigits} digits in username)`,
          matchedRule: 'Excessive numbers'
        };
      }
      if (user.length >= 4 && (numDigits / user.length) >= 0.25) {
        return {
          isBusiness: false,
          category: 'computer_generated',
          junkSubType: 'alphanumeric_hash',
          reason: `High proportion of numbers (${numDigits} numbers in "${user}")`,
          matchedRule: 'High numeric ratio'
        };
      }
    }

    const segments = user.split(/[._-]/);
    if (segments.length >= 2 || segments[0].length >= 3) {
      const suspiciousSegments: string[] = [];
      for (const seg of segments) {
        if (/^\d{2,}$/.test(seg)) suspiciousSegments.push(seg);
        else if (seg.length >= 2 && seg.length <= 6 && /\d/.test(seg) && /[a-z]/i.test(seg)) suspiciousSegments.push(seg);
        else if (seg.length >= 5 && /^[0-9a-f]+$/i.test(seg)) suspiciousSegments.push(seg);
      }

      if (suspiciousSegments.length >= 1 && (segments.length >= 2 || suspiciousSegments[0].length >= 3)) {
        return {
          isBusiness: false,
          category: 'computer_generated',
          junkSubType: 'alphanumeric_hash',
          reason: `Alphanumeric hash / machine token segment: "${suspiciousSegments.join(', ')}" in "${user}"`,
          matchedRule: 'Alphanumeric hash segments'
        };
      }
    }

    if (DUMMY_ACCOUNT_REGEX.test(user)) {
      return {
        isBusiness: false,
        category: 'computer_generated',
        junkSubType: 'dummy_account',
        reason: 'Generic placeholder or dummy test account',
        matchedRule: 'Dummy account'
      };
    }
  }

  return DOMAIN_OK_RESULT;
}

export interface BatchMxDomainResult {
  isLive: boolean;
  hasMx: boolean;
  hasA?: boolean;
  mxHost?: string;
  mxRecords?: string[];
  provider?: string;
  webmail?: string;
  error?: string;
}

/**
 * Checks DNS MX records for multiple domains via the server batch endpoint (100-worker Node DNS pool + cache),
 * with automatic fallback to client-side DNS-over-HTTPS (DoH) at 30 concurrency.
 */
export async function checkDomainsMxBatch(
  domains: string[],
  options?: { checkA?: boolean; detectWebmail?: boolean }
): Promise<Record<string, BatchMxDomainResult>> {
  if (!domains || domains.length === 0) return {};
  
  const uniqueDomains = Array.from(
    new Set(
      domains
        .filter(d => typeof d === 'string')
        .map(d => d.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?/, '').split('/')[0].split('?')[0].split('#')[0].split(':')[0].trim())
        .filter(d => d && d.includes('.') && !d.includes(' '))
    )
  );

  if (uniqueDomains.length === 0) return {};

  // 1. Try server-side batch endpoint in 400-domain slices for near-instant throughput
  try {
    const combinedResults: Record<string, BatchMxDomainResult> = {};
    const SERVER_CHUNK = 400;
    let serverOk = true;

    for (let i = 0; i < uniqueDomains.length; i += SERVER_CHUNK) {
      const slice = uniqueDomains.slice(i, i + SERVER_CHUNK);
      const res = await safeFetchJson<{ results?: Record<string, BatchMxDomainResult> }>(
        '/api/verify-mx-batch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            domains: slice,
            checkA: Boolean(options?.checkA),
            detectWebmail: Boolean(options?.detectWebmail),
          })
        }
      );

      if (res.ok && res.data && res.data.results && Object.keys(res.data.results).length > 0) {
        Object.assign(combinedResults, res.data.results);
      } else {
        serverOk = false;
        break;
      }
    }

    if (serverOk && Object.keys(combinedResults).length > 0) {
      return combinedResults;
    }
  } catch (err) {
    console.warn('[MX Batch Check] Server endpoint notice, engaging browser DoH fallback:', err);
  }

  // 2. Browser-side DNS-over-HTTPS fallback at high concurrency (30 workers)
  const clientResults: Record<string, BatchMxDomainResult> = {};
  let idx = 0;
  const concurrency = Math.min(30, uniqueDomains.length);
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (true) {
        const current = idx++;
        if (current >= uniqueDomains.length) break;
        const domain = uniqueDomains[current];
        try {
          clientResults[domain] = await resolveDomainMxClientSide(domain);
        } catch (e: any) {
          clientResults[domain] = {
            isLive: false,
            hasMx: false,
            error: e?.message || 'Resolution failed'
          };
        }
      }
    })
  );

  return clientResults;
}

export interface AdvancedHygieneSummary {
  cleanEmails: string[];
  removedEmails: {
    email: string;
    category: NonBusinessCategory;
    reason?: string;
    matchedRule?: string;
  }[];
  counts: {
    total: number;
    clean: number;
    publicWebmail: number;
    bank: number;
    government: number;
    education: number;
    news: number;
    webmasterBot: number;
    computerGenerated: number;
    invalidSyntax: number;
    deadMx: number;
  };
}

/**
 * High-performance full queue hygiene scanner:
 * Checks public webmails, gov, edu, bank, junk, computer generated, syntax, AND live DNS MX records.
 */
export async function runFullQueueHygiene(
  emails: string[],
  options: BusinessFilterOptions & { checkLiveMx?: boolean },
  onProgress?: (progress: number, stage: string) => void
): Promise<AdvancedHygieneSummary> {
  const cleanEmails: string[] = [];
  const removedEmails: AdvancedHygieneSummary['removedEmails'] = [];

  const counts: AdvancedHygieneSummary['counts'] = {
    total: emails.length,
    clean: 0,
    publicWebmail: 0,
    bank: 0,
    government: 0,
    education: 0,
    news: 0,
    webmasterBot: 0,
    computerGenerated: 0,
    invalidSyntax: 0,
    deadMx: 0,
  };

  onProgress?.(15, 'Scanning syntax, public webmails, gov, edu, bank, junk & bot patterns...');

  // Phase 1: Client heuristics
  const survivingCandidates: string[] = [];

  for (const email of emails) {
    const res = classifyBusinessEmail(email, options);
    if (res.isBusiness) {
      survivingCandidates.push(email);
    } else {
      removedEmails.push({
        email,
        category: res.category as NonBusinessCategory,
        reason: res.reason,
        matchedRule: res.matchedRule,
      });

      switch (res.category) {
        case 'public_webmail': counts.publicWebmail++; break;
        case 'bank': counts.bank++; break;
        case 'government': counts.government++; break;
        case 'education': counts.education++; break;
        case 'news': counts.news++; break;
        case 'webmaster_bot': counts.webmasterBot++; break;
        case 'computer_generated': counts.computerGenerated++; break;
        case 'invalid': counts.invalidSyntax++; break;
        default: counts.invalidSyntax++; break;
      }
    }
  }

  // Phase 2: Live DNS MX Resolution (if requested)
  if (options.checkLiveMx !== false && survivingCandidates.length > 0) {
    onProgress?.(45, `Verifying live DNS MX records for ${survivingCandidates.length} domains...`);

    // Extract unique domains
    const domainToEmails = new Map<string, string[]>();
    for (const email of survivingCandidates) {
      const parts = email.split('@');
      if (parts[1]) {
        const d = parts[1].toLowerCase().trim();
        const existing = domainToEmails.get(d) || [];
        existing.push(email);
        domainToEmails.set(d, existing);
      }
    }

    const uniqueDomains = Array.from(domainToEmails.keys());
    onProgress?.(50, `Fast-checking DNS MX records for ${uniqueDomains.length.toLocaleString()} domains (100 concurrent workers)...`);
    const mxResultsMap = await checkDomainsMxBatch(uniqueDomains);

    // Now evaluate surviving candidates against MX results
    for (const email of survivingCandidates) {
      const d = email.split('@')[1]?.toLowerCase().trim();
      const mxInfo = mxResultsMap[d];

      // If MX check explicitly failed (domain is dead / has no MX records)
      if (mxInfo && !mxInfo.isLive) {
        removedEmails.push({
          email,
          category: 'dead_mx',
          reason: mxInfo.error || 'No active DNS MX mail servers (Domain is dead/unresponsive)',
          matchedRule: `Dead MX: ${d}`,
        });
        counts.deadMx++;
      } else {
        cleanEmails.push(email);
        counts.clean++;
      }
    }
  } else {
    // No MX check requested, surviving candidates are clean
    for (const email of survivingCandidates) {
      cleanEmails.push(email);
      counts.clean++;
    }
  }

  onProgress?.(100, 'Queue hygiene audit complete.');

  return {
    cleanEmails,
    removedEmails,
    counts,
  };
}

export interface BusinessBatchFilterSummary {
  businessEmails: string[];
  excludedEmails: {
    email: string;
    category: NonBusinessCategory;
    junkSubType?: JunkSubType;
    reason?: string;
    matchedRule?: string;
  }[];
  counts: {
    total: number;
    business: number;
    bank: number;
    government: number;
    education: number;
    news: number;
    webmaster_bot: number;
    computer_generated: number;
    public_webmail: number;
    invalid: number;
  };
}

/**
 * Filters a list of emails in bulk, separating business contacts from non-relevant emails.
 */
export function filterBusinessEmailsBulk(
  emails: string[], 
  options: BusinessFilterOptions = DEFAULT_BUSINESS_FILTER_OPTIONS
): BusinessBatchFilterSummary {
  const businessEmails: string[] = [];
  const excludedEmails: BusinessBatchFilterSummary['excludedEmails'] = [];

  const counts = {
    total: emails.length,
    business: 0,
    bank: 0,
    government: 0,
    education: 0,
    news: 0,
    webmaster_bot: 0,
    computer_generated: 0,
    public_webmail: 0,
    invalid: 0
  };

  const seenBiz = new Set<string>();
  for (let i = 0; i < emails.length; i++) {
    const rawEmail = emails[i];
    const email = cleanEmailToken(rawEmail || '') || (rawEmail || '').trim();
    const res = classifyBusinessEmail(email, options);
    if (res.isBusiness) {
      if (!seenBiz.has(email)) {
        seenBiz.add(email);
        businessEmails.push(email);
        counts.business++;
      }
    } else {
      excludedEmails.push({
        email,
        category: res.category as NonBusinessCategory,
        junkSubType: res.junkSubType,
        reason: res.reason,
        matchedRule: res.matchedRule
      });
      if (res.category in counts) {
        (counts as any)[res.category]++;
      }
    }
  }

  return {
    businessEmails,
    excludedEmails,
    counts
  };
}

/**
 * Cooperative async version of filterBusinessEmailsBulk for 100k+ email lists so the browser stays responsive.
 */
export async function filterBusinessEmailsBulkAsync(
  emails: string[],
  options: BusinessFilterOptions = DEFAULT_BUSINESS_FILTER_OPTIONS,
  onProgress?: (processed: number, total: number) => void
): Promise<BusinessBatchFilterSummary> {
  const CHUNK_SIZE = 25000;
  if (emails.length <= CHUNK_SIZE) {
    return filterBusinessEmailsBulk(emails, options);
  }

  const businessEmails: string[] = [];
  const excludedEmails: BusinessBatchFilterSummary['excludedEmails'] = [];
  const counts = {
    total: emails.length,
    business: 0,
    bank: 0,
    government: 0,
    education: 0,
    news: 0,
    webmaster_bot: 0,
    computer_generated: 0,
    public_webmail: 0,
    invalid: 0
  };

  for (let start = 0; start < emails.length; start += CHUNK_SIZE) {
    const end = Math.min(start + CHUNK_SIZE, emails.length);
    for (let i = start; i < end; i++) {
      const email = emails[i];
      const res = classifyBusinessEmail(email, options);
      if (res.isBusiness) {
        businessEmails.push(email);
        counts.business++;
      } else {
        excludedEmails.push({
          email,
          category: res.category as NonBusinessCategory,
          junkSubType: res.junkSubType,
          reason: res.reason,
          matchedRule: res.matchedRule
        });
        if (res.category in counts) {
          (counts as any)[res.category]++;
        }
      }
    }
    onProgress?.(end, emails.length);
    if (end < emails.length) {
      await new Promise<void>(r => setTimeout(r, 0));
    }
  }

  return {
    businessEmails,
    excludedEmails,
    counts
  };
}

export interface CleanFilterConfig {
  removePublicEmails: boolean; // gmail, yahoo, hotmail, etc.
  removeBanks: boolean;        // banks & financial institutions
  removeJunkUsers: boolean;    // webmaster, user, admin, etc. (BUT leaves info, sales, order)
  removeGovEdu: boolean;       // .gov, .edu, .mil, .ac.*
  removeDuplicates: boolean;   // remove duplicate entries
}

export const DEFAULT_CLEAN_FILTER_CONFIG: CleanFilterConfig = {
  removePublicEmails: true,
  removeBanks: true,
  removeJunkUsers: true,
  removeGovEdu: true,
  removeDuplicates: true
};

export interface CleanEvaluationResult {
  isClean: boolean;
  category?: 'public_webmail' | 'bank' | 'government' | 'education' | 'webmaster_bot' | 'invalid' | 'duplicate';
  reason?: string;
  matchedRule?: string;
}

const cleanTargetDomainCache = new Map<string, CleanEvaluationResult>();
const CLEAN_OK_RESULT: CleanEvaluationResult = { isClean: true };

function evaluateCleanDomainCached(
  domain: string,
  config: CleanFilterConfig,
  isEmail: boolean
): CleanEvaluationResult {
  let mask = 0;
  if (config.removePublicEmails) mask |= 1;
  if (config.removeBanks) mask |= 2;
  if (config.removeGovEdu) mask |= 4;

  const key = `${mask}:${isEmail ? 1 : 0}:${domain}`;
  const cached = cleanTargetDomainCache.get(key);
  if (cached) return cached;

  const atPrefix = isEmail ? '@' : '';
  let res: CleanEvaluationResult = CLEAN_OK_RESULT;

  if ((mask & 1) && isPublicDomain(domain)) {
    res = {
      isClean: false,
      category: 'public_webmail',
      reason: `Public webmail domain (${atPrefix}${domain}) removed`,
      matchedRule: `Public domain ${domain}`
    };
  } else if (mask & 2) {
    if (domain.endsWith('.bank') || domain.endsWith('.creditunion') || EXACT_BANK_DOMAINS.has(domain)) {
      res = {
        isClean: false,
        category: 'bank',
        reason: `Financial institution domain (${atPrefix}${domain}) removed`,
        matchedRule: `Bank domain ${domain}`
      };
    } else if (BANK_KEYWORD_REGEX.test(domain)) {
      res = {
        isClean: false,
        category: 'bank',
        reason: `Bank keyword in domain (${atPrefix}${domain}) removed`,
        matchedRule: `Bank keyword in ${domain}`
      };
    }
  }

  if (res.isClean && (mask & 4)) {
    if (GOV_TLD_REGEX.test(domain) || GOV_KEYWORD_REGEX.test(domain)) {
      res = {
        isClean: false,
        category: 'government',
        reason: `Government/military domain (${atPrefix}${domain}) removed (.gov/.mil)`,
        matchedRule: `Government domain ${domain}`
      };
    } else if (EDU_TLD_REGEX.test(domain) || EDU_KEYWORD_REGEX.test(domain)) {
      res = {
        isClean: false,
        category: 'education',
        reason: `Educational institution domain (${atPrefix}${domain}) removed (.edu/.ac)`,
        matchedRule: `Education domain ${domain}`
      };
    }
  }

  if (cleanTargetDomainCache.size > 50000) cleanTargetDomainCache.clear();
  cleanTargetDomainCache.set(key, res);
  return res;
}

/**
 * Universal evaluator for emails, domains, and URLs following strict user rules:
 * - Removes public email domains (gmail, yahoo, etc.)
 * - Removes banks & financial institutions
 * - Removes junk email/user prefixes (webmaster, user, etc.) BUT strictly leaves info, sales, order!
 * - Removes .gov and .edu domains
 */
export function evaluateCleanTarget(
  target: string,
  config: CleanFilterConfig = DEFAULT_CLEAN_FILTER_CONFIG
): CleanEvaluationResult {
  const rawTrimmed = (target || '').trim();
  const trimmed = rawTrimmed.includes('@') || /\b(?:at)\b|&#0*64;|&#x0*40;|&commat;|%40|\\u0040|\uFF20/i.test(rawTrimmed)
    ? cleanEmailToken(rawTrimmed)
    : rawTrimmed.replace(/^[<"'\(\[\{]+|[>"'\)\]\};,]+$/g, '');
  if (!trimmed) {
    return { isClean: false, category: 'invalid', reason: 'Empty target' };
  }

  // 1. Email format evaluation
  const atIdx = trimmed.indexOf('@');
  if (atIdx !== -1) {
    if (trimmed.indexOf('@', atIdx + 1) !== -1) {
      return { isClean: false, category: 'invalid', reason: 'Malformed email address' };
    }
    const user = trimmed.slice(0, atIdx).toLowerCase().trim();
    const domain = trimmed.slice(atIdx + 1).toLowerCase().trim();

    if (!user || !domain || !domain.includes('.')) {
      return { isClean: false, category: 'invalid', reason: 'Incomplete email address' };
    }

    // Junk, URL-encoded, ticketing/migration, mail-trace, UUID & numeric handle checks
    // Note: URL-encoded, ticketing domains, UUIDs, mail-trace logs, and QQ/Sohu numeric handles run even before protected-user check
    if (config.removeJunkUsers) {
      if (URL_ENCODED_REGEX.test(user) || URL_ENCODED_REGEX.test(domain)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `URL-encoded prefix ("${user}@") removed (%XX artifact)`,
          matchedRule: 'URL-encoded prefix'
        };
      }

      if (isTicketingOrAutomatedDomain(domain)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Automated notification / ticketing domain (@${domain}) removed`,
          matchedRule: `Ticketing domain ${domain}`
        };
      }

      if (MIGRATION_SCRIPT_USER_REGEX.test(user)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Automated ticketing / migration token ("${user}@") removed`,
          matchedRule: `Migration/ticketing token "${user}"`
        };
      }

      if (UUID_USER_REGEX.test(user)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Database UUID / GUID string ("${user}@") removed`,
          matchedRule: 'UUID / GUID string'
        };
      }

      if (MAIL_TRACE_SOFTWARE_REGEX.test(user) || UNIX_EPOCH_SEGMENT_REGEX.test(user) || MULTI_NUMERIC_TRACE_REGEX.test(user)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Mail server log trace / Unix timestamp ("${user}@") removed`,
          matchedRule: 'Mail trace log string'
        };
      }
    }

    if ((config.removeJunkUsers || config.removePublicEmails) && isChineseNumericWebmail(user, domain)) {
      return {
        isClean: false,
        category: 'webmaster_bot',
        reason: `Random numeric QQ / Sohu / Chinese webmail handle ("${user}@${domain}") removed`,
        matchedRule: `QQ/Sohu numeric handle @${domain}`
      };
    }

    if (config.removeJunkUsers && !isProtectedBusinessUser(user)) {
      if (FORBIDDEN_USERNAMES.has(user)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Junk email prefix ("${user}@") removed. (info, sales, order preserved)`,
          matchedRule: `Junk user "${user}"`
        };
      }
      if (CLEAN_TARGET_BOT_REGEX.test(user)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Automated notification/junk address ("${user}@") removed`,
          matchedRule: `Automated pattern "${user}"`
        };
      }
      if (JUNK_USER_COMBINED_REGEX.test(user)) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Attachment or scrap artifact ("${user}@") removed`,
          matchedRule: `Scrap pattern "${user}"`
        };
      }
      if (
        SYMBOL_USER_REGEX.test(user) ||
        FILE_EXT_USER_REGEX.test(user) ||
        HYPHEN_NUM_1.test(user) ||
        HYPHEN_NUM_2.test(user) ||
        HEX_HASH_1.test(user) ||
        HEX_HASH_2.test(user) ||
        PURE_NUMERIC_REGEX.test(user)
      ) {
        return {
          isClean: false,
          category: 'webmaster_bot',
          reason: `Computer-generated hash, tracking token, or numeric handle ("${user}@") removed`,
          matchedRule: `Computer-generated handle "${user}"`
        };
      }
    }

    return evaluateCleanDomainCached(domain, config, true);
  }

  // 2. Domain or URL evaluation
  let domain = trimmed.toLowerCase();
  domain = domain.replace(/^(?:https?:\/\/)?(?:www\.)?/i, '').split('/')[0].split('?')[0].split('#')[0].trim();
  domain = domain.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, '');

  if (!domain || !domain.includes('.')) {
    return { isClean: false, category: 'invalid', reason: 'Invalid domain syntax' };
  }

  return evaluateCleanDomainCached(domain, config, false);
}

export interface CleanAndDeduplicateResult {
  cleanTargets: string[];
  excludedTargets: { item: string; reason: string; category: string }[];
  counts: {
    total: number;
    clean: number;
    duplicates: number;
    publicWebmail: number;
    bank: number;
    junkUser: number;
    govEdu: number;
    invalid: number;
  };
}

/**
 * Filters and deduplicates any list of items (emails, domains, or URLs).
 * Produces a unified clean set and comprehensive breakdown.
 */
export function cleanAndDeduplicateTargets(
  targets: string[],
  config: CleanFilterConfig = DEFAULT_CLEAN_FILTER_CONFIG
): CleanAndDeduplicateResult {
  const cleanTargets: string[] = [];
  const excludedTargets: { item: string; reason: string; category: string }[] = [];
  const seen = new Set<string>();

  const counts = {
    total: targets.length,
    clean: 0,
    duplicates: 0,
    publicWebmail: 0,
    bank: 0,
    junkUser: 0,
    govEdu: 0,
    invalid: 0
  };

  for (let i = 0; i < targets.length; i++) {
    const rawItem = (targets[i] || '').trim();
    if (!rawItem) continue;
    const item = rawItem.includes('@') || /\b(?:at)\b|&#0*64;|&#x0*40;|&commat;|%40|\\u0040|\uFF20/i.test(rawItem)
      ? (cleanEmailToken(rawItem) || rawItem)
      : rawItem.replace(/^[<"'\(\[\{]+|[>"'\)\]\};,]+$/g, '');
    if (!item) continue;

    if (config.removeDuplicates) {
      let normalizedKey = item.toLowerCase();
      if (!normalizedKey.includes('@')) {
        normalizedKey = normalizedKey.replace(/^(?:https?:\/\/)?(?:www\.)?/, '').replace(/\/+$/, '');
      }
      if (seen.has(normalizedKey)) {
        counts.duplicates++;
        excludedTargets.push({
          item,
          reason: 'Duplicate entry removed',
          category: 'duplicate'
        });
        continue;
      }
      seen.add(normalizedKey);
    }

    const evalResult = evaluateCleanTarget(item, config);
    if (evalResult.isClean) {
      cleanTargets.push(item);
      counts.clean++;
    } else {
      const cat = evalResult.category || 'invalid';
      if (cat === 'public_webmail') counts.publicWebmail++;
      else if (cat === 'bank') counts.bank++;
      else if (cat === 'webmaster_bot') counts.junkUser++;
      else if (cat === 'government' || cat === 'education') counts.govEdu++;
      else counts.invalid++;

      excludedTargets.push({
        item,
        reason: evalResult.reason || 'Filtered by clean criteria',
        category: cat
      });
    }
  }

  return {
    cleanTargets,
    excludedTargets,
    counts
  };
}

/**
 * Cooperative async version of cleanAndDeduplicateTargets for massive 100k+ lists so the UI stays responsive.
 */
export async function cleanAndDeduplicateTargetsAsync(
  targets: string[],
  config: CleanFilterConfig = DEFAULT_CLEAN_FILTER_CONFIG,
  onProgress?: (processed: number, total: number) => void
): Promise<CleanAndDeduplicateResult> {
  const CHUNK_SIZE = 25000;
  if (targets.length <= CHUNK_SIZE) {
    return cleanAndDeduplicateTargets(targets, config);
  }

  const cleanTargets: string[] = [];
  const excludedTargets: { item: string; reason: string; category: string }[] = [];
  const seen = new Set<string>();

  const counts = {
    total: targets.length,
    clean: 0,
    duplicates: 0,
    publicWebmail: 0,
    bank: 0,
    junkUser: 0,
    govEdu: 0,
    invalid: 0
  };

  for (let start = 0; start < targets.length; start += CHUNK_SIZE) {
    const end = Math.min(start + CHUNK_SIZE, targets.length);
    for (let i = start; i < end; i++) {
      const rawItem = (targets[i] || '').trim();
      if (!rawItem) continue;
      const item = rawItem.includes('@') || /\b(?:at)\b|&#0*64;|&#x0*40;|&commat;|%40|\\u0040|\uFF20/i.test(rawItem)
        ? (cleanEmailToken(rawItem) || rawItem)
        : rawItem.replace(/^[<"'\(\[\{]+|[>"'\)\]\};,]+$/g, '');
      if (!item) continue;

      if (config.removeDuplicates) {
        let normalizedKey = item.toLowerCase();
        if (!normalizedKey.includes('@')) {
          normalizedKey = normalizedKey.replace(/^(?:https?:\/\/)?(?:www\.)?/, '').replace(/\/+$/, '');
        }
        if (seen.has(normalizedKey)) {
          counts.duplicates++;
          excludedTargets.push({
            item,
            reason: 'Duplicate entry removed',
            category: 'duplicate'
          });
          continue;
        }
        seen.add(normalizedKey);
      }

      const evalResult = evaluateCleanTarget(item, config);
      if (evalResult.isClean) {
        cleanTargets.push(item);
        counts.clean++;
      } else {
        const cat = evalResult.category || 'invalid';
        if (cat === 'public_webmail') counts.publicWebmail++;
        else if (cat === 'bank') counts.bank++;
        else if (cat === 'webmaster_bot') counts.junkUser++;
        else if (cat === 'government' || cat === 'education') counts.govEdu++;
        else counts.invalid++;

        excludedTargets.push({
          item,
          reason: evalResult.reason || 'Filtered by clean criteria',
          category: cat
        });
      }
    }
    onProgress?.(end, targets.length);
    if (end < targets.length) {
      await new Promise<void>(r => setTimeout(r, 0));
    }
  }

  return {
    cleanTargets,
    excludedTargets,
    counts
  };
}

export interface OutreachValidationResult {
  valid: boolean;
  reasonCategory?: 'wrong_syntax' | 'typo_domain' | 'disposable' | 'placeholder' | 'bot';
  reason?: string;
}

/**
 * Validates whether an email is suitable for campaign outreach (allows commercial role mailboxes like
 * info@/sales@/office@ and optionally public webmail, while rejecting wrong syntax, typo domains,
 * disposable/placeholder domains, and automated bot/daemon/hash/trace usernames).
 */
export function validateEmailForOutreach(rawEmail: string): OutreachValidationResult {
  const email = (rawEmail || '').toLowerCase().trim();
  if (!email || email.length > 254) {
    return { valid: false, reasonCategory: 'wrong_syntax', reason: 'Empty or oversized email' };
  }

  const atIdx = email.indexOf('@');
  if (atIdx <= 0 || email.indexOf('@', atIdx + 1) !== -1) {
    return { valid: false, reasonCategory: 'wrong_syntax', reason: 'Malformed @ symbol' };
  }

  const user = email.slice(0, atIdx).trim();
  const domain = email.slice(atIdx + 1).trim();

  if (!user || !domain || user.length > 64) {
    return { valid: false, reasonCategory: 'wrong_syntax', reason: 'Missing username or domain' };
  }
  if (user.startsWith('.') || user.endsWith('.') || user.includes('..') || domain.includes('..')) {
    return { valid: false, reasonCategory: 'wrong_syntax', reason: 'Invalid consecutive or edge dots' };
  }
  if (!EMAIL_SYNTAX_REGEX.test(email)) {
    return { valid: false, reasonCategory: 'wrong_syntax', reason: 'Invalid email characters' };
  }

  const labels = domain.split('.');
  const lastTld = labels[labels.length - 1] || '';
  if (labels.length < 2 || (!/^xn--[a-z0-9-]+$/i.test(lastTld) && !/^[a-z]{2,24}$/i.test(lastTld))) {
    return { valid: false, reasonCategory: 'wrong_syntax', reason: 'Invalid domain extension' };
  }
  if (INVALID_TLDS.has(lastTld) || INVALID_PLACEHOLDER_DOMAINS.has(domain)) {
    return { valid: false, reasonCategory: 'placeholder', reason: `Placeholder or non-routable domain (@${domain})` };
  }
  if (WEBMAIL_TYPOS.has(domain)) {
    return { valid: false, reasonCategory: 'typo_domain', reason: `Misspelled domain (@${domain})` };
  }
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { valid: false, reasonCategory: 'disposable', reason: `Disposable throwaway domain (@${domain})` };
  }

  // Bot / trace / automated address detection
  if (URL_ENCODED_REGEX.test(user) || URL_ENCODED_REGEX.test(domain)) {
    return { valid: false, reasonCategory: 'bot', reason: 'URL-encoded scraping artifact' };
  }
  if (isTicketingOrAutomatedDomain(domain)) {
    return { valid: false, reasonCategory: 'bot', reason: `Automated ticketing/notification domain (@${domain})` };
  }
  if (MIGRATION_SCRIPT_USER_REGEX.test(user) || UUID_USER_REGEX.test(user)) {
    return { valid: false, reasonCategory: 'bot', reason: 'Automated script/UUID token' };
  }
  if (MAIL_TRACE_SOFTWARE_REGEX.test(user) || UNIX_EPOCH_SEGMENT_REGEX.test(user) || MULTI_NUMERIC_TRACE_REGEX.test(user)) {
    return { valid: false, reasonCategory: 'bot', reason: 'Mail trace or server log identifier' };
  }

  if (!isProtectedBusinessUser(user)) {
    if (
      FORBIDDEN_USERNAMES.has(user) ||
      BOT_USER_MARKER_REGEX.test(user) ||
      JUNK_USER_COMBINED_REGEX.test(user) ||
      FILE_EXT_USER_REGEX.test(user) ||
      DUMMY_ACCOUNT_REGEX.test(user) ||
      PURE_NUMERIC_REGEX.test(user) ||
      HEX_HASH_1.test(user) ||
      HEX_HASH_2.test(user)
    ) {
      return { valid: false, reasonCategory: 'bot', reason: `Automated bot or system username (${user}@)` };
    }
    const segs = user.split(/[._-]/).filter(Boolean);
    if (segs.some((s) => s === 'bot' || s === 'robot' || s === 'noreply' || s === 'donotreply' || s === 'daemon')) {
      return { valid: false, reasonCategory: 'bot', reason: `Automated bot token (${user}@)` };
    }
  }

  return { valid: true };
}


