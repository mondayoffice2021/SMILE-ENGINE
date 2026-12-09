/**
 * Deep Country Resolution Engine
 * Goes deep for ambiguous and generic domains (.com, .net, .org, .io, .co, etc.)
 * by combining:
 * 1. Offline high-speed corporate registry & ccTLD maps (0ms)
 * 2. Live website contact page & impressum deep scraping (Schema.org, tel: dialing codes, postal codes, legal forms)
 * 3. Multi-engine search grounding (DuckDuckGo Instant Answer, Bing Organic Search, Wikipedia Knowledge Graph)
 * 4. DNS MX mail exchanger host country deduction
 */

import dns from 'dns';
import { promisify } from 'util';
import { 
  GLOBAL_COUNTRIES, 
  getCountryFlag, 
  cleanDomainName, 
  analyzeWebsiteHtmlForCountry, 
  analyzeSearchSnippetForCountry,
  type DomainCountryResolution 
} from './countryDetector';
import { classifyCountryOffline, GLOBAL_CORPORATE_DOMAINS, DOMAIN_LOCATION_HINTS, TLD_TO_COUNTRY } from './offlineClassifier';
import { CCTLD_LANGUAGE_MAP } from './countryLanguageDetector';

const resolveMx = promisify(dns.resolveMx);

// In-memory cache to prevent redundant scraping of common domains
const resolutionCache = new Map<string, DomainCountryResolution>();

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9"
};

/**
 * Probe first reachable URL in parallel
 */
async function fetchFirstOk(urls: string[], timeoutMs = 2000): Promise<{ html: string; url: string } | null> {
  try {
    return await Promise.any(
      urls.map(async (url) => {
        const res = await fetch(url, {
          headers: BROWSER_HEADERS,
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await res.text();
        return { html, url };
      })
    );
  } catch {
    return null;
  }
}

/**
 * Probe website homepage and key contact/about/impressum pages in parallel
 */
async function crawlWebsiteForCountry(domain: string): Promise<DomainCountryResolution | null> {
  const cleanDomain = cleanDomainName(domain);
  if (!cleanDomain) return null;

  // 1. Fetch HTTPS variants concurrently, fallback to HTTP only if HTTPS fails
  let homeFetch = await fetchFirstOk([`https://${cleanDomain}`, `https://www.${cleanDomain}`], 2000);
  if (!homeFetch) {
    homeFetch = await fetchFirstOk([`http://${cleanDomain}`], 1800);
  }

  const homepageHtml = homeFetch?.html || '';
  const successfulBase = homeFetch?.url || '';

  // 2. Analyze Homepage Content
  if (homepageHtml) {
    const homeAnalysis = analyzeWebsiteHtmlForCountry(homepageHtml, cleanDomain, successfulBase);
    if (homeAnalysis && homeAnalysis.confidence >= 94) {
      return {
        domain: cleanDomain,
        country: homeAnalysis.country,
        confidence: homeAnalysis.confidence,
        method: homeAnalysis.method,
        evidence: homeAnalysis.evidence,
        flag: getCountryFlag(homeAnalysis.country),
        detectedLanguage: homeAnalysis.detectedLanguage
      };
    }

    // 3. Proactively Probe Contact & Impressum Pages in parallel
    const contactLinksFound = Array.from(
      homepageHtml.matchAll(/<a[^>]+href=["']([^"']*(?:contact|impressum|kontakt|about|locations|offices|legal)[^"']*)["']/gi)
    )
      .map(m => m[1].trim())
      .filter(href => !href.startsWith('#') && !href.startsWith('mailto:') && !href.startsWith('tel:') && !href.startsWith('javascript:'));

    const pagesToProbe = new Set<string>();
    for (const link of contactLinksFound) {
      try {
        if (link.startsWith('http://') || link.startsWith('https://')) {
          pagesToProbe.add(link);
        } else if (successfulBase) {
          pagesToProbe.add(new URL(link, successfulBase).href);
        }
      } catch {}
    }

    const standardPaths = ['/contact', '/contact-us', '/about', '/impressum', '/locations'];
    for (const p of standardPaths) {
      if (successfulBase) pagesToProbe.add(`${successfulBase.replace(/\/$/, '')}${p}`);
    }

    const probeList = Array.from(pagesToProbe).slice(0, 3);
    if (probeList.length > 0) {
      const probeResults = await Promise.allSettled(
        probeList.map(async (pageUrl) => {
          const contactRes = await fetch(pageUrl, {
            headers: BROWSER_HEADERS,
            redirect: 'follow',
            signal: AbortSignal.timeout(2000)
          });
          if (!contactRes.ok) return null;
          const contactHtml = await contactRes.text();
          const contactAnalysis = analyzeWebsiteHtmlForCountry(contactHtml, cleanDomain, pageUrl);
          if (!contactAnalysis) return null;
          const shortPath = pageUrl.replace(/^https?:\/\/[^\/]+/, '') || '/';
          return {
            domain: cleanDomain,
            country: contactAnalysis.country,
            confidence: contactAnalysis.confidence,
            method: contactAnalysis.method,
            evidence: `${contactAnalysis.evidence} (verified on ${shortPath})`,
            flag: getCountryFlag(contactAnalysis.country),
            detectedLanguage: contactAnalysis.detectedLanguage
          } as DomainCountryResolution;
        })
      );

      for (const settled of probeResults) {
        if (settled.status === 'fulfilled' && settled.value) {
          return settled.value;
        }
      }
    }

    if (homeAnalysis) {
      return {
        domain: cleanDomain,
        country: homeAnalysis.country,
        confidence: homeAnalysis.confidence,
        method: homeAnalysis.method,
        evidence: homeAnalysis.evidence,
        flag: getCountryFlag(homeAnalysis.country),
        detectedLanguage: homeAnalysis.detectedLanguage
      };
    }
  }

  return null;
}

/**
 * Multi-Engine Search Grounding for Domain Headquarters (Parallel Execution)
 */
async function searchEngineCountryGrounding(domain: string): Promise<DomainCountryResolution | null> {
  const cleanDomain = cleanDomainName(domain);
  const companyName = cleanDomain
    .replace(/\.[a-z]{2,}(\.[a-z]{2,})?$/i, '')
    .replace(/[-_]/g, ' ')
    .trim();

  const ddgTask = async (): Promise<DomainCountryResolution | null> => {
    try {
      const ddgApiUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(companyName)}&format=json&no_html=1&skip_disambig=1`;
      const ddgRes = await fetch(ddgApiUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(2200)
      });
      if (ddgRes.ok) {
        const data = await ddgRes.json();
        const text = `${data.Heading || ''} ${data.AbstractText || ''}`.trim();
        if (text.length >= 25) {
          const analysis = analyzeSearchSnippetForCountry(text, data.Heading);
          if (analysis) {
            return {
              domain: cleanDomain,
              country: analysis.country,
              confidence: analysis.confidence,
              method: 'search_engine',
              evidence: `Search Engine (DuckDuckGo Knowledge): ${analysis.evidence}`,
              flag: getCountryFlag(analysis.country)
            };
          }
        }
      }
    } catch {}
    return null;
  };

  const bingTask = async (): Promise<DomainCountryResolution | null> => {
    try {
      const bingUrl = `https://www.bing.com/search?q=${encodeURIComponent('"' + cleanDomain + '" company headquarters country')}&setlang=en`;
      const bingRes = await fetch(bingUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9"
        },
        signal: AbortSignal.timeout(2200)
      });
      if (bingRes.ok) {
        const html = await bingRes.text();
        const captions = Array.from(html.matchAll(/<div[^>]+class="[^"]*b_caption[^"]*"[^>]*>([\s\S]*?)<\/div>/gi))
          .map(m => m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
        for (const cap of captions) {
          if (cap.length >= 25) {
            const analysis = analyzeSearchSnippetForCountry(cap);
            if (analysis) {
              return {
                domain: cleanDomain,
                country: analysis.country,
                confidence: analysis.confidence,
                method: 'search_engine',
                evidence: `Search Engine (Bing Grounding): ${analysis.evidence}`,
                flag: getCountryFlag(analysis.country)
              };
            }
          }
        }
      }
    } catch {}
    return null;
  };

  const wikiTask = async (): Promise<DomainCountryResolution | null> => {
    try {
      const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(companyName + ' company headquarters')}&format=json&origin=*`;
      const wikiRes = await fetch(wikiUrl, { signal: AbortSignal.timeout(2200) });
      if (wikiRes.ok) {
        const wikiData = await wikiRes.json();
        const firstHit = wikiData.query?.search?.[0];
        if (firstHit && firstHit.snippet) {
          const cleanSnippet = firstHit.snippet.replace(/<[^>]*>/g, ' ').trim();
          const analysis = analyzeSearchSnippetForCountry(cleanSnippet, firstHit.title);
          if (analysis) {
            return {
              domain: cleanDomain,
              country: analysis.country,
              confidence: analysis.confidence,
              method: 'search_engine',
              evidence: `Wikipedia Knowledge Base: ${analysis.evidence}`,
              flag: getCountryFlag(analysis.country)
            };
          }
        }
      }
    } catch {}
    return null;
  };

  const settled = await Promise.allSettled([ddgTask(), bingTask(), wikiTask()]);
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) return s.value;
  }
  return null;
}

/**
 * Check DNS Mail Exchanger (MX) host for regional country indicators
 */
async function checkDnsMxCountry(domain: string): Promise<DomainCountryResolution | null> {
  const cleanDomain = cleanDomainName(domain);
  try {
    const mxRecords = await resolveMx(cleanDomain);
    if (mxRecords && mxRecords.length > 0) {
      mxRecords.sort((a, b) => a.priority - b.priority);
      for (const record of mxRecords.slice(0, 2)) {
        const mxHost = record.exchange.toLowerCase().replace(/\.$/, '');
        const parts = mxHost.split('.');
        const lastPart = parts[parts.length - 1];

        // Check regional hosting & telecom mail providers
        if (mxHost.includes('iam.net.ma') || mxHost.includes('menara.ma') || mxHost.includes('genious.ma') || mxHost.includes('inwi.ma')) {
          return {
            domain: cleanDomain,
            country: 'Morocco',
            confidence: 88,
            method: 'cctld',
            evidence: `Moroccan MX mail provider: ${record.exchange}`,
            flag: getCountryFlag('Morocco'),
            detectedLanguage: 'French'
          };
        }
        if (mxHost.includes('ovh.net') || mxHost.includes('ovh.com') || mxHost.includes('gandi.net')) {
          return {
            domain: cleanDomain,
            country: 'France',
            confidence: 82,
            method: 'cctld',
            evidence: `Regional French MX mail provider: ${record.exchange}`,
            flag: getCountryFlag('France'),
            detectedLanguage: 'French'
          };
        }
        if (mxHost.includes('hetzner') || mxHost.includes('strato.de') || mxHost.includes('ionos.de')) {
          return {
            domain: cleanDomain,
            country: 'Germany',
            confidence: 82,
            method: 'cctld',
            evidence: `Regional German MX infrastructure: ${record.exchange}`,
            flag: getCountryFlag('Germany'),
            detectedLanguage: 'German'
          };
        }
        if (mxHost.includes('aruba.it') || mxHost.includes('register.it')) {
          return {
            domain: cleanDomain,
            country: 'Italy',
            confidence: 84,
            method: 'cctld',
            evidence: `Regional Italian MX infrastructure: ${record.exchange}`,
            flag: getCountryFlag('Italy'),
            detectedLanguage: 'Italian'
          };
        }
        if (mxHost.includes('transip.nl')) {
          return {
            domain: cleanDomain,
            country: 'Netherlands',
            confidence: 84,
            method: 'cctld',
            evidence: `Regional Dutch MX infrastructure: ${record.exchange}`,
            flag: getCountryFlag('Netherlands'),
            detectedLanguage: 'Dutch'
          };
        }

        // Check if MX host has any distinct ccTLD (.de, .fr, .ma, .dz, .tn, .it, .uk, .jp, .ro, etc.)
        if (!['com', 'net', 'org', 'io', 'co', 'ai', 'app', 'dev', 'cloud'].includes(lastPart)) {
          const langMatch = CCTLD_LANGUAGE_MAP[lastPart];
          if (langMatch) {
            return {
              domain: cleanDomain,
              country: langMatch.country,
              confidence: 85,
              method: 'cctld',
              evidence: `Official MX mail server registered under .${lastPart} (${record.exchange})`,
              flag: getCountryFlag(langMatch.country),
              detectedLanguage: langMatch.language
            };
          }
          const tldCountry = TLD_TO_COUNTRY[lastPart];
          if (tldCountry && tldCountry !== 'European Union') {
            return {
              domain: cleanDomain,
              country: tldCountry,
              confidence: 84,
              method: 'cctld',
              evidence: `Official MX mail server registered under .${lastPart} (${record.exchange})`,
              flag: getCountryFlag(tldCountry)
            };
          }
          for (const [countryName, info] of Object.entries(GLOBAL_COUNTRIES)) {
            if (info.cctld === lastPart) {
              return {
                domain: cleanDomain,
                country: countryName,
                confidence: 85,
                method: 'cctld',
                evidence: `Official MX mail server registered under .${lastPart} (${record.exchange})`,
                flag: info.flag
              };
            }
          }
        }
      }
    }
  } catch {}

  return null;
}

/**
 * Synchronous lookup of already-resolved generic domains in memory cache
 */
export function getCachedDomainCountry(domain: string): DomainCountryResolution | null {
  const clean = cleanDomainName(domain);
  return clean ? (resolutionCache.get(clean) || null) : null;
}

/**
 * Resolve a single domain using all deep non-AI methods sequentially
 */
export async function resolveDomainDeeply(domain: string, _unused?: string): Promise<DomainCountryResolution> {
  const cleanDomain = cleanDomainName(domain);
  if (!cleanDomain) {
    return { domain, country: 'Unknown', confidence: 0, method: 'unknown', flag: '🌐' };
  }

  // 1. Check memory cache
  if (resolutionCache.has(cleanDomain)) {
    return resolutionCache.get(cleanDomain)!;
  }

  // 2. High-speed offline check (ccTLD & Corporate Registry)
  const offlineMatch = classifyCountryOffline(cleanDomain);
  if (offlineMatch) {
    const isCorp = Boolean(GLOBAL_CORPORATE_DOMAINS[cleanDomain]);
    const res: DomainCountryResolution = {
      domain: cleanDomain,
      country: offlineMatch,
      confidence: isCorp ? 99 : 98,
      method: isCorp ? 'corporate_registry' : 'cctld',
      evidence: isCorp ? `Global enterprise corporate registry (${offlineMatch})` : `ccTLD country code extension: .${cleanDomain.split('.').pop()}`,
      flag: getCountryFlag(offlineMatch)
    };
    resolutionCache.set(cleanDomain, res);
    return res;
  }

  // Check domain keyword location hints
  for (const hint of DOMAIN_LOCATION_HINTS) {
    if (hint.pattern.test(cleanDomain)) {
      const res: DomainCountryResolution = {
        domain: cleanDomain,
        country: hint.country,
        confidence: 90,
        method: 'domain_pattern',
        evidence: `Domain title incorporates distinct geographic location pattern: ${hint.country}`,
        flag: getCountryFlag(hint.country)
      };
      resolutionCache.set(cleanDomain, res);
      return res;
    }
  }

  // --- GO DEEPER: Ambiguous generic domains (.com, .net, .org, .io, .co, .app, .ai, etc.) ---

  // Step A: Live Website Contact & Impressum Page Crawling
  try {
    const webResult = await crawlWebsiteForCountry(cleanDomain);
    if (webResult && webResult.country !== 'Unknown' && webResult.confidence >= 80) {
      resolutionCache.set(cleanDomain, webResult);
      return webResult;
    }
  } catch (e: any) {
    console.warn(`[Deep Country] Web crawl notice for ${cleanDomain}:`, e.message);
  }

  // Step B: Multi-Engine Search Grounding (DuckDuckGo / Bing / Wikipedia)
  try {
    const searchResult = await searchEngineCountryGrounding(cleanDomain);
    if (searchResult && searchResult.country !== 'Unknown') {
      resolutionCache.set(cleanDomain, searchResult);
      return searchResult;
    }
  } catch (e: any) {
    console.warn(`[Deep Country] Search grounding notice for ${cleanDomain}:`, e.message);
  }

  // Step C: DNS MX Mail Exchanger Country Indicator
  try {
    const mxResult = await checkDnsMxCountry(cleanDomain);
    if (mxResult && mxResult.country !== 'Unknown') {
      resolutionCache.set(cleanDomain, mxResult);
      return mxResult;
    }
  } catch {}

  // Fallback default for remaining unresolved .com / generic domains
  const fallback: DomainCountryResolution = {
    domain: cleanDomain,
    country: 'Unknown',
    confidence: 0,
    method: 'unknown',
    evidence: 'Generic domain extension (.com/.net/.org) with no public physical contact address or search entity located',
    flag: '🌐'
  };

  resolutionCache.set(cleanDomain, fallback);
  return fallback;
}

/**
 * Resolve a batch of domains concurrently with controlled pool size
 */
export async function resolveBatchDomainsDeeply(
  domains: string[],
  apiKey?: string,
  concurrency = 30,
  onItemResolved?: (item: DomainCountryResolution, isUpgrade?: boolean) => void
): Promise<DomainCountryResolution[]> {
  const cleanDomains = Array.from(new Set(domains.map(cleanDomainName).filter(Boolean)));
  const results: DomainCountryResolution[] = new Array(cleanDomains.length);

  let idx = 0;
  const workerCount = Math.min(concurrency, cleanDomains.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const current = idx++;
        if (current >= cleanDomains.length) break;
        const resolved = await resolveDomainDeeply(cleanDomains[current], apiKey);
        results[current] = resolved;
        if (onItemResolved) {
          try { onItemResolved(resolved, false); } catch {}
        }
      }
    })
  );

  return results;
}
