/**
 * Unified Email Sanitizer & Normalizer
 *
 * Repairs common scraping, JSON/Unicode, RFC header, and obfuscation artifacts
 * so valid emails are recovered instead of dropped into Invalid buckets:
 *  - Escaped Unicode & HTML entities (\u003c, \u003e, \u003d, \u003a, \u003b, &lt;, &gt;, &#64;, etc.)
 *  - Leading "U003" / "u003" / "u003e" / "u003c" / "u003d" / "u003b" / "u003a" prefixes
 *  - Trailing "u003c" / "u003e" / "u003b" / "u003d" suffixes glued to TLDs
 *  - Enclosing angle brackets & symbols: <email>, <<email>>, (email), [email], {email}, «email», "email", 'email'
 *  - Separating symbols around @ and .: <user>@<domain.com>, user<@>domain.com, user[at]domain[dot]com,
 *    user <at> domain <dot> com, user ( @ ) domain . com, <user><@><domain><.><com>
 *  - mailto: prefixes, invisible zero-width characters, fullwidth brackets/symbols
 *
 * Preserves percent-encoded (%20 / %XX) prefixes intact unless they are %40/@ or %2E/.
 * so the Email Cleaner's URL-Encoded Prefixes bucket stays accurate.
 */

const ZERO_WIDTH_REGEX = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;

// Fullwidth / typographic angle brackets & enclosing punctuation
const FULLWIDTH_OPEN_CLOSE_MAP: Record<string, string> = {
  '\uFF1C': '<', // ＜
  '\uFF1E': '>', // ＞
  '\u2039': '<', // ‹
  '\u203A': '>', // ›
  '\u00AB': '<', // «
  '\u00BB': '>', // »
  '\u27E8': '<', // ⟨
  '\u27E9': '>', // ⟩
  '\u3008': '<', // 〈
  '\u3009': '>', // 〉
  '\u300A': '<', // 《
  '\u300B': '>', // 》
  '\uFF08': '(', // （
  '\uFF09': ')', // ）
  '\uFF3B': '[', // ［
  '\uFF3D': ']', // ］
  '\uFF5B': '{', // ｛
  '\uFF5D': '}', // ｝
  '\uFF20': '@', // ＠
  '\u201C': '"', // “
  '\u201D': '"', // ”
  '\u2018': "'", // ‘
  '\u2019': "'", // ’
};
const FULLWIDTH_REGEX = /[\uFF1C\uFF1E\u2039\u203A\u00AB\u00BB\u27E8\u27E9\u3008-\u300B\uFF08\uFF09\uFF3B\uFF3D\uFF5B\uFF5D\uFF20\u201C\u201D\u2018\u2019]/g;

// Common lowercase words starting with c/d/e/f/a/b so "u003contact@" becomes "contact@" (not "ontact@")
// while "u003cinfo@" becomes "info@" and "u003ccontact@" becomes "contact@".
const KEEP_HEX_LETTER_WORD_AFTER_U003: Record<string, RegExp> = {
  c: /^(?:contact|contacts|career|careers|commercial|customer|customercare|compliance|company|ceo|cfo|coo|cto|cmo|cio|corp|corporate|client|clients|cloud|chris|christian|carol|carla|carl|claudia|charles|claire|catherine|camilla|carlos|claims|credit|consulting|creative|communications)/i,
  d: /^(?:david|daniel|director|desk|dev|developer|design|delivery|diana|data|digital|dispatch|distribution|deals|dennis|derek|donna|dominik|dieter|dirk)/i,
  e: /^(?:export|exports|enquir|editor|editorial|elena|emma|erik|eric|emily|edward|eva|elizabeth|esther|event|events|engineering|engineer|exec|executive|europe|eu|ecommerce|energy|email|esteban|elisa)/i,
  f: /^(?:finance|financial|frank|fred|francis|fabian|felix|fiona|florian|feedback|fleet|freight|frontdesk|founder|founders|facilities|fulfillment|factory)/i,
};

const HEX_AB_BOUNDARY_PREFIX_REGEX = /^(?:mailto|info|information|sales|sale|contact|office|support|hello|order|orders|export|import|admin|help|helpdesk|service|services|team|hr|billing|invoice|accounting|finance|marketing|media|press|legal|jobs|careers|inquiry|enquiry|procurement|purchasing|quotes|booking|general|commercial|operations|logistics|mail|post|web|shop|store|noreply|no-reply)/i;

// Standard email finder after text preprocessing
export const CLEAN_EMAIL_EXTRACT_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const LEADING_ENCLOSING_STRIP = /^[\s<>()[\]{}"'`,;:|/\\]+/;
const TRAILING_ENCLOSING_STRIP = /[\s<>()[\]{}"'`,;:|/\\]+$/;
const LEADING_EDGE_DOT_STRIP = /^[.\-_=+:;!?*~]+/;
const TRAILING_EDGE_DOT_STRIP = /[.\-_=+:;!?*~]+$/;

/**
 * Strips leading U003 / \u003x / u0022 / u0027 / u0020 / mailto: artifacts from an email local part
 * while preserving the real first character of names/words (e.g. U003alice@ -> alice@,
 * U003contact@ -> contact@, u003einfo@ -> info@, U003john@ -> john@).
 */
export function stripLeadingU003Artifacts(raw: string): string {
  let s = raw;
  for (let pass = 0; pass < 6; pass++) {
    const prev = s;

    // 1. Strip enclosing brackets/whitespace/quotes that appear between escapes
    s = s.replace(LEADING_ENCLOSING_STRIP, '');

    // 2. Strip mailto: / email: prefixes
    s = s.replace(/^(?:mailto|e-?mail)\s*:\s*/i, '');

    // 3. Explicit backslash-escaped unicode delimiter: \u003c, \\u003e, \u003a, \u003b, \u003d, \u003f, \u0020, \u0022, \u0027, \u002c
    s = s.replace(/^\\+u00(?:3[a-f]|2[027c])/i, '');

    // 4. HTML entities for <, >, quotes, space
    s = s.replace(/^(?:&lt;|&gt;|&quot;|&apos;|&nbsp;|&#0*60;|&#0*62;|&#x0*3c;|&#x0*3e;)/i, '');

    // 5. Unescaped JSON/scraping unicode artifacts without backslash (e.g. u0022info@, u0027info@, u0020info@)
    s = s.replace(/^(?:u0020|u0022|u0027|u002c|x3c|x3e)/i, '');

    // 6. Unescaped U003 / u003 prefix handling
    const u003Match = s.match(/^(u003)([a-z0-9._%+-]*)/i);
    if (u003Match) {
      const prefixToken = u003Match[1]; // exact original casing: "U003" vs "u003"
      const rest = s.slice(4); // everything after U003
      if (rest.length > 0 && rest.includes('@')) {
        const afterU003Local = rest.slice(0, rest.indexOf('@'));
        if (afterU003Local.length >= 1) {
          const ch = rest[0];
          const chLower = ch.toLowerCase();
          const restAfter5 = rest.slice(1);
          const localAfter5 = afterU003Local.slice(1);

          // Exact case-transition check: "U003alice@" or "U003elena@" or "U003contact@" -> prefix is strictly 4-char "U003"
          const isUpperPrefixLowerNext = prefixToken === 'U003' && ch >= 'a' && ch <= 'z';

          if (!isUpperPrefixLowerNext && localAfter5.length >= 1 && (chLower === 'c' || chLower === 'd' || chLower === 'e' || chLower === 'f')) {
            // Double letter (e.g. u003eelena@, u003ccontact@) -> always strip 5-char u003e/u003c
            const keepWordRe = KEEP_HEX_LETTER_WORD_AFTER_U003[chLower];
            if (keepWordRe && keepWordRe.test(afterU003Local)) {
              s = rest; // strip 4 chars: u003contact@ -> contact@
            } else {
              s = restAfter5; // strip 5 chars: u003einfo@ -> info@, u003cjohn@ -> john@, U003Einfo@ -> info@
            }
          } else if (
            !isUpperPrefixLowerNext &&
            localAfter5.length >= 1 &&
            (chLower === 'a' || chLower === 'b') &&
            ((prefixToken === 'U003' && (ch === 'A' || ch === 'B')) || HEX_AB_BOUNDARY_PREFIX_REGEX.test(localAfter5))
          ) {
            s = restAfter5; // u003ainfo@ -> info@, U003Bsales@ -> sales@
          } else {
            // Default user rule: remove the U003 prefix cleanly
            s = rest;
          }
          // Strip stray separator immediately after U003 (e.g. U003-info@, U003_info@, U003:info@)
          s = s.replace(/^[:;=<>_\-\s.]+/, '');
        }
      }
    }

    if (s === prev) break;
  }
  return s;
}

/**
 * Strips trailing unescaped unicode escape sequences glued to the end of a domain TLD
 * (e.g. "info@acme.comu003c" -> "info@acme.com", "info@acme.de\\u003e" -> "info@acme.de").
 */
export function stripTrailingU003Artifacts(domain: string): string {
  let d = domain;
  for (let pass = 0; pass < 4; pass++) {
    const prev = d;
    d = d.replace(TRAILING_ENCLOSING_STRIP, '');
    d = d.replace(/\\+u00(?:3[a-f]|2[027c])$/i, '');
    d = d.replace(/(?:&lt;|&gt;|&quot;|&apos;|&nbsp;|&#0*60;|&#0*62;|&#x0*3c;|&#x0*3e;)$/i, '');
    d = d.replace(/(?:u003[a-f]|u002[027c]|u003)$/i, '');
    d = d.replace(TRAILING_EDGE_DOT_STRIP, '');
    if (d === prev) break;
  }
  return d;
}

/**
 * Fast pre-processor for raw multi-email text/lines.
 * Decodes unicode escapes, HTML entities, fullwidth symbols, and repairs emails wrapped in
 * or separated by <>, (), [], {} and obfuscated [at]/[dot] markers so standard email regex
 * captures them cleanly in a single pass.
 */
export function preprocessRawEmailText(rawText: string): string {
  if (!rawText) return '';
  let s = rawText;

  // Fast check to skip expensive regex passes on already-clean plain email lines
  const needsHeavyPass =
    s.includes('\\u') ||
    s.includes('\\U') ||
    s.includes('u003') ||
    s.includes('U003') ||
    s.includes('u002') ||
    s.includes('U002') ||
    s.includes('u0040') ||
    s.includes('U0040') ||
    s.includes('&') ||
    s.includes('%40') ||
    s.includes('%2e') ||
    s.includes('%2E') ||
    s.includes('<') ||
    s.includes('>') ||
    s.includes('[') ||
    s.includes(']') ||
    s.includes('(') ||
    s.includes(')') ||
    s.includes('{') ||
    s.includes('}') ||
    FULLWIDTH_REGEX.test(s) ||
    ZERO_WIDTH_REGEX.test(s);

  if (!needsHeavyPass) {
    // Still collapse stray spaces around @ if present (e.g. "john @ acme . com")
    if (s.includes(' @') || s.includes('@ ')) {
      s = s.replace(/([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9.-]+)(?:\s*\.\s*([a-zA-Z]{2,}))/g, '$1@$2.$3');
    }
    return s;
  }

  // Remove invisible zero-width / BOM characters
  s = s.replace(ZERO_WIDTH_REGEX, '');

  // Normalize fullwidth / typographic brackets & @
  s = s.replace(FULLWIDTH_REGEX, (ch) => FULLWIDTH_OPEN_CLOSE_MAP[ch] || ch);

  // Decode backslash-escaped JSON/JS unicode sequences
  s = s.replace(/\\+u0040/gi, '@');
  s = s.replace(/\\+u002e/gi, '.');
  s = s.replace(/\\+u003c/gi, ' <');
  s = s.replace(/\\+u003e/gi, '> ');
  s = s.replace(/\\+u00(?:3[abdf]|2[027c])/gi, ' ');

  // Decode unescaped trailing u003c/u003e/u003b glued after a domain (e.g. "acme.comu003c")
  s = s.replace(/(\.[a-zA-Z]{2,15})(?:u003[a-f]|u002[027c]|u003)(?=[^a-zA-Z0-9@]|$)/gi, '$1 ');

  // Decode common HTML entities for <, >, @, ., quotes, spaces
  s = s.replace(/&#0*64;|&#x0*40;|&commat;|%40/gi, '@');
  s = s.replace(/&#0*46;|&#x0*2e;|%2e/gi, '.');
  s = s.replace(/&lt;|&#0*60;|&#x0*3c;/gi, ' <');
  s = s.replace(/&gt;|&#0*62;|&#x0*3e;/gi, '> ');
  s = s.replace(/&quot;|&apos;|&nbsp;|&#0*34;|&#0*39;|&#0*160;/gi, ' ');

  // Re-join emails where open/close symbols separate the local part, @, and domain:
  // e.g. "<user>@<domain.com>", "<user> <@> <domain.com>", "user<@>domain.com",
  //      "user[@]domain.com", "user(@)domain.com", "user{@}domain.com", "user <at> domain <dot> com"
  s = s.replace(/[\s]*[<>()[\]{}]\s*@\s*[<>()[\]{}][\s]*/g, '@');
  s = s.replace(/\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|<\s*at\s*>)\s*/gi, '@');
  s = s.replace(/\s*(?:\[\s*(?:dot|punkt)\s*\]|\(\s*(?:dot|punkt)\s*\)|\{\s*(?:dot|punkt)\s*\}|<\s*(?:dot|punkt)\s*>|\[\s*\.\s*\]|\(\s*\.\s*\)|\{\s*\.\s*\}|<\s*\.\s*>)\s*/gi, '.');

  // Re-join "<user>@domain.com", "user@<domain.com>", "<user>@<domain.com>", "(user)@(domain.com)", "[user]@[domain.com]"
  s = s.replace(
    /([a-zA-Z0-9._%+-]+)\s*[>)\]}]+\s*@\s*[<(\[{]+\s*([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
    '$1@$2'
  );
  s = s.replace(
    /([a-zA-Z0-9._%+-]+)\s*[>)\]}]+\s*@\s*([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
    '$1@$2'
  );
  s = s.replace(
    /([a-zA-Z0-9._%+-]+)\s*@\s*[<(\[{]+\s*([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
    '$1@$2'
  );

  // Re-join empty bracket pair noise around @ or . (e.g. "user<>@<>domain.com", "domain<>.com")
  s = s.replace(/([a-zA-Z0-9._%+-]+)\s*(?:<>|\(\)|\[\]|\{\})\s*@/g, '$1@');
  s = s.replace(/@\s*(?:<>|\(\)|\[\]|\{\})\s*([a-zA-Z0-9.-]+)/g, '@$1');
  s = s.replace(/([a-zA-Z0-9-]+)\s*(?:<>|\(\)|\[\]|\{\})\s*\.\s*([a-zA-Z]{2,})/g, '$1.$2');

  // Collapse spaces inside bracketed emails like "< john.doe @ acme.com >"
  s = s.replace(
    /[<(\[{]\s*([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)\s*[>)\]}]/g,
    (_m, local: string, dom: string) => ` ${local}@${dom.replace(/\s+/g, '')} `
  );

  // Collapse spaces around @ and domain dots in plain text like "john @ acme . com"
  s = s.replace(
    /([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]+(?:\s*\.\s*[a-zA-Z0-9-]+)+)/g,
    (_m, local: string, dom: string) => `${local}@${dom.replace(/\s+/g, '')}`
  );

  // Remove remaining angle brackets around/separating emails so tokens are cleanly separated
  s = s.replace(/[<>]/g, ' ');

  return s;
}

/**
 * Normalizes a single candidate email string:
 * - Unwraps enclosing symbols (<>, (), [], {}, quotes, fullwidth variants)
 * - Removes separating brackets/spaces around @ and .
 * - Strips U003 / \u003x / mailto: prefixes and trailing u003x suffixes
 * - Lowercases and trims leading/trailing punctuation dots
 */
export function normalizeEmailToken(raw: string): { email: string; repaired: boolean } {
  if (!raw) return { email: '', repaired: false };
  const origLower = raw.trim().toLowerCase();

  let s = raw.replace(ZERO_WIDTH_REGEX, '').trim();
  s = s.replace(FULLWIDTH_REGEX, (ch) => FULLWIDTH_OPEN_CLOSE_MAP[ch] || ch);

  // Quick pre-decode if it contains escapes, entities, or separating brackets
  if (
    s.includes('\\') ||
    s.includes('&') ||
    s.includes('<') ||
    s.includes('>') ||
    s.includes('[') ||
    s.includes(']') ||
    s.includes('(') ||
    s.includes(')') ||
    s.includes('{') ||
    s.includes('}') ||
    s.includes('%40') ||
    s.includes('%2e') ||
    s.includes('%2E')
  ) {
    s = preprocessRawEmailText(s).trim();
  }

  // If "Display Name email@domain.com" got passed as a single token, pull the @-bearing token
  if (s.includes(' ') && s.includes('@')) {
    const tokens = s.split(/\s+/).filter(t => t.includes('@'));
    if (tokens.length > 0) {
      s = tokens[tokens.length - 1];
    }
  }

  // Strip enclosing punctuation/brackets first
  s = s.replace(LEADING_ENCLOSING_STRIP, '').replace(TRAILING_ENCLOSING_STRIP, '');

  // Strip leading U003 / \u003x / mailto: BEFORE lowercasing so case transition ("U003alice@") is preserved!
  s = stripLeadingU003Artifacts(s);

  // Remove any remaining angle brackets or empty bracket separators
  s = s.replace(/[<>]/g, '').trim();

  const atIdx = s.indexOf('@');
  if (atIdx > 0 && s.indexOf('@', atIdx + 1) === -1) {
    let local = s.slice(0, atIdx).replace(LEADING_ENCLOSING_STRIP, '').replace(TRAILING_ENCLOSING_STRIP, '');
    local = local.replace(LEADING_EDGE_DOT_STRIP, '').replace(/\.+$/, '');
    let domain = s.slice(atIdx + 1).replace(LEADING_ENCLOSING_STRIP, '').replace(TRAILING_ENCLOSING_STRIP, '');
    domain = stripTrailingU003Artifacts(domain);
    domain = domain.replace(/^\.+|\.+$/g, '').replace(/\.{2,}/g, '.');
    if (local && domain) {
      s = `${local}@${domain}`;
    }
  }

  const finalEmail = s.toLowerCase().trim();
  const repaired = Boolean(finalEmail && origLower && finalEmail !== origLower);
  return { email: finalEmail, repaired };
}

/**
 * Convenience wrapper returning only the normalized email string.
 */
export function cleanEmailToken(raw: string): string {
  return normalizeEmailToken(raw).email;
}

/**
 * Extracts normalized emails from a single line or block of text.
 * Preserves case during U003 stripping for maximum accuracy (e.g. U003alice@ -> alice@).
 */
export function extractNormalizedEmailsFromText(
  rawText: string,
  options?: { includeMalformedAtTokens?: boolean }
): { emails: string[]; repairedCount: number } {
  if (!rawText) return { emails: [], repairedCount: 0 };

  const preprocessed = preprocessRawEmailText(rawText);
  const matches = preprocessed.match(CLEAN_EMAIL_EXTRACT_REGEX);
  const results: string[] = [];
  const seen = new Set<string>();
  let repairedCount = 0;

  // Detect if preprocessing itself altered angle-brackets / unicode / obfuscation
  const textHadArtifacts = preprocessed !== rawText;

  if (matches) {
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const { email, repaired } = normalizeEmailToken(m);
      if (!email || !email.includes('@')) continue;
      if (repaired || (textHadArtifacts && !rawText.toLowerCase().includes(email))) {
        repairedCount++;
      } else if (
        textHadArtifacts &&
        (rawText.includes(`<${m}`) || rawText.includes(`${m}>`) || /u003/i.test(m))
      ) {
        repairedCount++;
      }
      if (!seen.has(email)) {
        seen.add(email);
        results.push(email);
      }
    }
  }

  if (options?.includeMalformedAtTokens && preprocessed.includes('@')) {
    const tokens = preprocessed.split(/[\s,;|\t]+/);
    for (let i = 0; i < tokens.length; i++) {
      const rawTok = tokens[i];
      if (!rawTok || !rawTok.includes('@')) continue;
      const { email, repaired } = normalizeEmailToken(rawTok);
      if (!email || !email.includes('@') || email.length <= 3) continue;
      // Avoid duplicating a valid email that was already extracted cleanly from the same token
      if (seen.has(email)) continue;
      if (repaired) repairedCount++;
      seen.add(email);
      results.push(email);
    }
  }

  return { emails: results, repairedCount };
}
