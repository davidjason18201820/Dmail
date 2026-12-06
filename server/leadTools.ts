import dns from 'node:dns/promises';
import net from 'node:net';
import { isPrivateOrReservedIp, runWithAiFailover, extractJsonString, type AiRoutingConfig } from './aiRouter.ts';
import { getActivePlaybookPromptContext } from './salesTrainer.ts';

export interface EmailValidationResult {
  email: string;
  validSyntax: boolean;
  hasMxRecords: boolean;
  mxProvider: string;
  mxHosts: string[];
  hasSpf: boolean;
  isDisposable: boolean;
  isRoleBased: boolean;
  status: 'valid' | 'risky_role' | 'disposable' | 'no_mx' | 'invalid_syntax';
  score: number;
  reason: string;
}

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'trashmail.com',
  'sharklasers.com',
  'getnada.com',
  'dispostable.com',
  'fakeinbox.com',
  'maildrop.cc',
  'mintemail.com',
  'throwawaymail.com',
  'temp-mail.org',
  'burnermail.io',
]);

const ROLE_PREFIXES = new Set([
  'info',
  'support',
  'sales',
  'contact',
  'hello',
  'admin',
  'help',
  'noreply',
  'no-reply',
  'billing',
  'office',
  'team',
  'careers',
  'jobs',
  'press',
  'media',
  'webmaster',
]);

function inferMxProvider(mxHosts: string[]): string {
  const joined = mxHosts.join(' ').toLowerCase();
  if (joined.includes('google') || joined.includes('aspmx.l.google')) return 'Google Workspace';
  if (joined.includes('outlook') || joined.includes('protection.outlook')) return 'Microsoft 365';
  if (joined.includes('zoho')) return 'Zoho Mail';
  if (joined.includes('protonmail') || joined.includes('proton.ch')) return 'Proton Mail';
  if (joined.includes('mimecast')) return 'Mimecast';
  if (joined.includes('barracuda')) return 'Barracuda';
  if (joined.includes('yahoodns') || joined.includes('icloud')) return 'Consumer Mail';
  return mxHosts.length > 0 ? mxHosts[0] : 'None';
}

const mxCache = new Map<string, { hasMxRecords: boolean; mxHosts: string[]; hasSpf: boolean; fetchedAt: number }>();

export async function validateEmailReal(rawEmail: string, skipExternalDispApi = false): Promise<EmailValidationResult> {
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_REGEX.test(email)) {
    return {
      email,
      validSyntax: false,
      hasMxRecords: false,
      mxProvider: 'None',
      mxHosts: [],
      hasSpf: false,
      isDisposable: false,
      isRoleBased: false,
      status: 'invalid_syntax',
      score: 0,
      reason: 'Invalid email syntax',
    };
  }

  const [localPart, domain] = email.split('@');
  const isRoleBased = ROLE_PREFIXES.has(localPart.toLowerCase());
  let isDisposable = DISPOSABLE_DOMAINS.has(domain.toLowerCase());

  if (!isDisposable && !skipExternalDispApi) {
    try {
      const dispRes = await fetch(
        `https://disposable.debounce.io/?email=${encodeURIComponent(email)}`,
        { signal: AbortSignal.timeout(2000) },
      );
      if (dispRes.ok) {
        const dispJson = await dispRes.json();
        if (dispJson?.disposable === 'true' || dispJson?.disposable === true) {
          isDisposable = true;
        }
      }
    } catch {
      // Fall back silently to local disposable set
    }
  }

  let mxHosts: string[] = [];
  let hasMxRecords = false;
  let hasSpf = false;

  const cached = mxCache.get(domain);
  if (cached && Date.now() - cached.fetchedAt < 10 * 60_000) {
    mxHosts = cached.mxHosts;
    hasMxRecords = cached.hasMxRecords;
    hasSpf = cached.hasSpf;
  } else {
    try {
      const mx = await dns.resolveMx(domain);
      mxHosts = mx
        .sort((a, b) => a.priority - b.priority)
        .map((m) => m.exchange.toLowerCase())
        .filter(Boolean);
      hasMxRecords = mxHosts.length > 0;
    } catch {
      hasMxRecords = false;
    }

    if (hasMxRecords) {
      try {
        const txt = await dns.resolveTxt(domain);
        hasSpf = txt.some((chunks) => chunks.join('').toLowerCase().includes('v=spf1'));
      } catch {
        hasSpf = false;
      }
    }

    if (mxCache.size > 5000) mxCache.clear();
    mxCache.set(domain, { hasMxRecords, mxHosts, hasSpf, fetchedAt: Date.now() });
  }

  const mxProvider = inferMxProvider(mxHosts);

  if (isDisposable) {
    return {
      email,
      validSyntax: true,
      hasMxRecords,
      mxProvider,
      mxHosts,
      hasSpf,
      isDisposable: true,
      isRoleBased,
      status: 'disposable',
      score: 10,
      reason: 'Disposable / temporary email domain',
    };
  }

  if (!hasMxRecords) {
    return {
      email,
      validSyntax: true,
      hasMxRecords: false,
      mxProvider: 'None',
      mxHosts: [],
      hasSpf: false,
      isDisposable: false,
      isRoleBased,
      status: 'no_mx',
      score: 15,
      reason: 'Domain has no DNS MX mail server records',
    };
  }

  if (isRoleBased) {
    return {
      email,
      validSyntax: true,
      hasMxRecords: true,
      mxProvider,
      mxHosts,
      hasSpf,
      isDisposable: false,
      isRoleBased: true,
      status: 'risky_role',
      score: 72,
      reason: `Valid MX (${mxProvider}) · Role-based inbox (${localPart}@)`,
    };
  }

  return {
    email,
    validSyntax: true,
    hasMxRecords: true,
    mxProvider,
    mxHosts,
    hasSpf,
    isDisposable: false,
    isRoleBased: false,
    status: 'valid',
    score: hasSpf ? 98 : 90,
    reason: `Verified MX (${mxProvider})${hasSpf ? ' · SPF active' : ''}`,
  };
}

async function assertSafePublicWebsite(rawUrl: string): Promise<URL | null> {
  try {
    const normalized = rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`;
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      return null;
    }
    if (net.isIP(hostname)) {
      return isPrivateOrReservedIp(hostname) ? null : parsed;
    }
    const addrs = await dns.lookup(hostname, { all: true });
    if (addrs.length === 0 || addrs.some((a) => isPrivateOrReservedIp(a.address))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function crawlPublicWebsiteEmails(rawUrl: string, fastMode = false): Promise<string[]> {
  const safeUrl = await assertSafePublicWebsite(rawUrl);
  if (!safeUrl) return [];

  const urlsToCheck = fastMode
    ? [safeUrl.toString(), new URL('/contact', safeUrl.origin).toString()]
    : [
        safeUrl.toString(),
        new URL('/contact', safeUrl.origin).toString(),
        new URL('/about', safeUrl.origin).toString(),
      ];

  const found = new Set<string>();
  const emailExtractRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

  for (const target of urlsToCheck) {
    try {
      let currentUrl: URL | null = new URL(target);
      let res: Response | null = null;
      for (let hop = 0; hop < 3 && currentUrl; hop++) {
        const candidateRes = await fetch(currentUrl.toString(), {
          headers: { 'User-Agent': 'DMail-LeadResearch/1.0' },
          redirect: 'manual',
          signal: AbortSignal.timeout(fastMode ? 2600 : 4000),
        });
        if (candidateRes.status >= 300 && candidateRes.status < 400) {
          const location = candidateRes.headers.get('location');
          if (!location) {
            currentUrl = null;
            break;
          }
          const nextRaw = new URL(location, currentUrl).toString();
          currentUrl = await assertSafePublicWebsite(nextRaw);
          continue;
        }
        res = candidateRes;
        break;
      }
      if (!res || !res.ok) continue;
      const ctype = res.headers.get('content-type') || '';
      if (!ctype.includes('text/html') && !ctype.includes('text/plain')) continue;

      const html = (await res.text()).slice(0, 200_000);
      const matches = html.match(emailExtractRegex) ?? [];
      for (const m of matches) {
        const lower = m.toLowerCase();
        if (
          !lower.endsWith('.png') &&
          !lower.endsWith('.jpg') &&
          !lower.endsWith('.jpeg') &&
          !lower.endsWith('.svg') &&
          !lower.endsWith('.webp') &&
          !lower.endsWith('.css') &&
          !lower.endsWith('.js') &&
          !lower.includes('sentry.io') &&
          !lower.includes('example.com') &&
          !lower.includes('wixpress.com') &&
          !lower.includes('noreply')
        ) {
          found.add(lower);
        }
      }
      if (found.size >= 2) break;
    } catch {
      // Ignore individual timeout/network errors during public page discovery
    }
  }

  return Array.from(found);
}

export interface DiscoveredLead {
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  website: string;
  custom_1: string;
  offer?: string;
  offerSubject?: string;
  lead_source: string;
  industry: string;
  location: string;
  enriched_data: Record<string, string>;
  validation: EmailValidationResult;
}

interface RawBusinessCandidate {
  company: string;
  website: string;
  location: string;
  industry: string;
  source: string;
  note: string;
  directEmail?: string;
  extra?: Record<string, string>;
}

async function gatherRawBusinesses(params: {
  query: string;
  industry: string;
  location: string;
  limit: number;
  source: 'auto' | 'nominatim_osm' | 'github_orgs' | 'gemini_search' | 'overpass_bulk';
  routing?: Partial<AiRoutingConfig>;
  onStatus?: (sourcesQueried: string[], scanned: number) => void;
}): Promise<{ businesses: RawBusinessCandidate[]; sourcesQueried: string[] }> {
  const { limit, source: searchMode } = params;
  const sourcesQueried: string[] = [];
  const rawBusinesses: RawBusinessCandidate[] = [];
  const seenKeys = new Set<string>();

  const pushBiz = (biz: RawBusinessCandidate) => {
    const key = `${(biz.directEmail || '').toLowerCase()}|${biz.website.toLowerCase()}|${biz.company.toLowerCase()}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    rawBusinesses.push(biz);
  };

  // 1. OpenStreetMap Overpass Bulk API (for high-volume local/regional commercial businesses — up to 2,500+ entities)
  if ((searchMode === 'auto' || searchMode === 'overpass_bulk' || searchMode === 'nominatim_osm') && (limit > 25 || searchMode === 'overpass_bulk')) {
    try {
      const geoTarget = params.location.trim() || params.query.trim();
      if (geoTarget) {
        const geoRes = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(geoTarget)}&format=jsonv2&limit=1`,
          {
            headers: { 'User-Agent': 'DMailOutreach/1.0 (https://dmail.local)', Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (geoRes.ok) {
          const geoJson = (await geoRes.json()) as Array<{ boundingbox?: [string, string, string, string] }>;
          const bb = geoJson?.[0]?.boundingbox;
          if (bb && bb.length === 4) {
            sourcesQueried.push('OpenStreetMap Overpass Bulk');
            const [south, north, west, east] = bb.map(Number);
            // Clamp bbox span to prevent huge continent-wide timeouts
            const latSpan = Math.min(2.2, Math.max(0.05, north - south));
            const lonSpan = Math.min(2.2, Math.max(0.05, east - west));
            const midLat = (south + north) / 2;
            const midLon = (west + east) / 2;
            const s = (midLat - latSpan / 2).toFixed(4);
            const n = (midLat + latSpan / 2).toFixed(4);
            const w = (midLon - lonSpan / 2).toFixed(4);
            const e = (midLon + lonSpan / 2).toFixed(4);

            const maxOverpass = Math.min(2500, Math.max(300, limit * 3));
            const keyword = (params.query || params.industry || '').trim().replace(/["\\]/g, '');
            const kwFilter = keyword && keyword.length >= 3
              ? `[~"^(name|office|shop|amenity|craft|description)$"~"${keyword}",i]`
              : '';

            const ql = `[out:json][timeout:18];(
              nwr["email"](${s},${w},${n},${e});
              nwr["contact:email"](${s},${w},${n},${e});
              nwr["website"]${kwFilter}(${s},${w},${n},${e});
              nwr["contact:website"]${kwFilter}(${s},${w},${n},${e});
            );out tags ${maxOverpass};`;

            const ovRes = await fetch('https://overpass-api.de/api/interpreter', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'User-Agent': 'DMailOutreach/1.0',
              },
              body: `data=${encodeURIComponent(ql)}`,
              signal: AbortSignal.timeout(20000),
            });

            if (ovRes.ok) {
              const ovData = (await ovRes.json()) as {
                elements?: Array<{ tags?: Record<string, string> }>;
              };
              for (const el of ovData.elements ?? []) {
                const tags = el.tags ?? {};
                const directEmail = tags.email || tags['contact:email'] || '';
                const website = tags.website || tags['contact:website'] || tags.url || '';
                if (!directEmail && !website) continue;
                pushBiz({
                  company: tags.name || tags['name:en'] || tags.operator || 'Local Business',
                  website: website && !website.startsWith('http') ? `https://${website}` : website,
                  directEmail: directEmail || undefined,
                  location: [tags['addr:city'], tags['addr:state'], tags['addr:country']].filter(Boolean).join(', ') || params.location,
                  industry: params.industry || tags.office || tags.shop || tags.amenity || tags.craft || 'Commercial',
                  source: 'Free API: OpenStreetMap Overpass',
                  note: tags.description || `${tags.office || tags.shop || tags.amenity || 'Business'} in ${params.location || 'target region'}`,
                  extra: {
                    ...(tags.phone || tags['contact:phone'] ? { phone: tags.phone || tags['contact:phone'] } : {}),
                  },
                });
              }
            }
          }
        }
      }
    } catch {
      // Overpass fallback continues to other sources
    }
    params.onStatus?.(sourcesQueried, rawBusinesses.length);
  }

  // 2. OpenStreetMap Nominatim (fast query variants)
  if ((searchMode === 'auto' || searchMode === 'nominatim_osm') && rawBusinesses.length < limit * 2) {
    try {
      sourcesQueried.push('OpenStreetMap Nominatim');
      const baseQueries = [
        [params.query, params.industry, params.location].filter(Boolean).join(' '),
      ];
      if (limit > 25 && params.location) {
        const extraModifiers = ['agency', 'company', 'services', 'consulting', 'studio', 'clinic', 'group'];
        for (const mod of extraModifiers) {
          if (baseQueries.length >= 5) break;
          const candidate = `${params.query || params.industry || ''} ${mod} ${params.location}`.trim();
          if (!baseQueries.includes(candidate)) baseQueries.push(candidate);
        }
      }

      for (const q of baseQueries) {
        if (!q) continue;
        const osmUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&extratags=1&addressdetails=1&limit=40`;
        const res = await fetch(osmUrl, {
          headers: { 'User-Agent': 'DMailOutreach/1.0 (https://dmail.local)', Accept: 'application/json' },
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) continue;
        const items = (await res.json()) as Array<{
          name?: string;
          display_name?: string;
          extratags?: Record<string, string>;
          address?: Record<string, string>;
          type?: string;
        }>;
        for (const item of items) {
          const tags = item.extratags ?? {};
          const website = tags.website || tags['contact:website'] || tags.url || '';
          const directEmail = tags.email || tags['contact:email'] || '';
          if (!website && !directEmail) continue;
          pushBiz({
            company: item.name || item.display_name?.split(',')[0] || 'Business',
            website,
            directEmail: directEmail || undefined,
            location:
              [item.address?.city || item.address?.town, item.address?.country].filter(Boolean).join(', ') ||
              params.location,
            industry: params.industry || tags.office || item.type || 'Business',
            source: 'Free API: OpenStreetMap Nominatim',
            note: tags.description || `${item.type || 'Company'} in ${params.location || 'target region'}`,
            extra: {
              ...(tags.phone || tags['contact:phone'] ? { phone: tags.phone || tags['contact:phone'] } : {}),
              ...(tags.wikidata ? { wikidata: tags.wikidata } : {}),
            },
          });
        }
        if (rawBusinesses.length >= limit * 2) break;
      }
    } catch {
      // Continue to other free sources
    }
    params.onStatus?.(sourcesQueried, rawBusinesses.length);
  }

  // 3. GitHub Public Organization Search API (paginated up to 10 pages x 100 = 1,000 tech orgs)
  if ((searchMode === 'auto' || searchMode === 'github_orgs') && rawBusinesses.length < limit * 2) {
    try {
      sourcesQueried.push('GitHub Public Orgs');
      const ghQuery = [params.query || params.industry, params.location].filter(Boolean).join(' ') || 'software';
      const maxPages = limit > 100 ? 6 : limit > 25 ? 3 : 1;
      const perPage = limit > 25 ? 50 : Math.min(limit, 12);

      for (let page = 1; page <= maxPages; page++) {
        if (rawBusinesses.length >= limit * 2) break;
        const ghRes = await fetch(
          `https://api.github.com/search/users?q=${encodeURIComponent(`${ghQuery} type:org`)}&per_page=${perPage}&page=${page}`,
          {
            headers: { 'User-Agent': 'DMailOutreach/1.0', Accept: 'application/vnd.github+json' },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (!ghRes.ok) break;
        const ghData = (await ghRes.json()) as { items?: Array<{ login: string }> };
        const orgLogins = (ghData.items ?? []).map((i) => i.login);
        if (orgLogins.length === 0) break;

        for (let i = 0; i < orgLogins.length; i += 10) {
          if (rawBusinesses.length >= limit * 2) break;
          const chunk = orgLogins.slice(i, i + 10);
          const orgDetails = await Promise.all(
            chunk.map(async (login) => {
              try {
                const r = await fetch(`https://api.github.com/orgs/${encodeURIComponent(login)}`, {
                  headers: { 'User-Agent': 'DMailOutreach/1.0' },
                  signal: AbortSignal.timeout(3500),
                });
                return r.ok ? r.json() : null;
              } catch {
                return null;
              }
            }),
          );
          for (const org of orgDetails) {
            if (!org || (!org.email && !org.blog)) continue;
            const rawBlog = String(org.blog || '').trim();
            const normalizedBlog = rawBlog
              ? rawBlog.startsWith('http://') || rawBlog.startsWith('https://')
                ? rawBlog
                : `https://${rawBlog}`
              : '';
            pushBiz({
              company: org.name || org.login,
              website: normalizedBlog,
              directEmail: org.email || undefined,
              location: org.location || params.location || 'Remote',
              industry: params.industry || 'Software & Tech',
              source: 'Free API: GitHub Organizations',
              note: org.description || `${org.public_repos ?? 0} public repositories`,
              extra: {
                github: org.html_url || '',
                public_repos: String(org.public_repos ?? 0),
              },
            });
          }
        }
      }
    } catch {
      // Continue
    }
    params.onStatus?.(sourcesQueried, rawBusinesses.length);
  }

  // 4. Wikidata SPARQL Public Organizations & Websites (100% Free, Zero API Key)
  if ((searchMode === 'auto' || searchMode === 'overpass_bulk') && limit > 25 && rawBusinesses.length < limit * 2) {
    try {
      sourcesQueried.push('Wikidata Business Graph');
      const kw = (params.query || params.industry || 'software').replace(/["\\]/g, '').slice(0, 40);
      const sparql = `
        SELECT DISTINCT ?itemLabel ?website WHERE {
          ?item wdt:P31/wdt:P279* wd:Q4830453 .
          ?item wdt:P856 ?website .
          ?item rdfs:label ?itemLabel .
          FILTER(LANG(?itemLabel) = "en")
          FILTER(CONTAINS(LCASE(?itemLabel), "${kw.toLowerCase()}"))
        } LIMIT 250
      `;
      const wdRes = await fetch(
        `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
        {
          headers: { 'User-Agent': 'DMailOutreach/1.0', Accept: 'application/sparql-results+json' },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (wdRes.ok) {
        const wdData = (await wdRes.json()) as {
          results?: { bindings?: Array<{ itemLabel?: { value: string }; website?: { value: string } }> };
        };
        for (const row of wdData.results?.bindings ?? []) {
          const company = row.itemLabel?.value;
          const website = row.website?.value;
          if (!company || !website) continue;
          pushBiz({
            company,
            website,
            location: params.location || 'Global',
            industry: params.industry || 'Enterprise / Business',
            source: 'Free API: Wikidata SPARQL',
            note: `${company} official web profile`,
          });
        }
      }
    } catch {
      // Continue
    }
    params.onStatus?.(sourcesQueried, rawBusinesses.length);
  }

  // 5. AI Web / Company Discovery (supports multiple batches when needed)
  const hasGeminiKey = Boolean(
    process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim() &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
  );
  const hasAnyAiKey =
    hasGeminiKey ||
    Boolean(process.env.GROQ_API_KEY?.trim()) ||
    Boolean(process.env.OPENCODE_API_KEY?.trim()) ||
    Boolean(process.env.OLLAMA_API_KEY?.trim()) ||
    Boolean(process.env.OPENROUTER_API_KEY?.trim());

  if ((searchMode === 'gemini_search' || rawBusinesses.length < Math.min(limit, 50)) && hasAnyAiKey) {
    try {
      sourcesQueried.push(hasGeminiKey ? 'Web Grounded Discovery' : 'AI Lead Discovery');
      const aiRes = await runWithAiFailover({
        systemInstruction:
          'Find real, verifiable companies matching the user criteria. Output ONLY a JSON array of objects with fields: company, website, industry, location, note. Only include real companies with real official websites.',
        prompt: `Find up to ${Math.min(limit, 40)} real companies matching:\nQuery: ${params.query || params.industry}\nIndustry: ${params.industry}\nLocation: ${params.location}\nReturn JSON array only.`,
        expectJson: true,
        useSearchGrounding: hasGeminiKey,
        routing: params.routing,
      });

      const parsed = JSON.parse(extractJsonString(aiRes.text));
      const rows = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.companies)
          ? parsed.companies
          : Array.isArray(parsed?.leads)
            ? parsed.leads
            : Array.isArray(parsed?.results)
              ? parsed.results
              : [];
      for (const row of rows) {
        if (row?.company && row?.website) {
          const rawSite = String(row.website).trim();
          const normalizedSite = rawSite.startsWith('http') ? rawSite : `https://${rawSite}`;
          pushBiz({
            company: String(row.company),
            website: normalizedSite,
            location: String(row.location || params.location || 'Unspecified'),
            industry: String(row.industry || params.industry || 'B2B'),
            source: 'AI Web Discovery',
            note: String(row.note || ''),
          });
        }
      }
    } catch {
      // Ignore if AI unavailable
    }
    params.onStatus?.(sourcesQueried, rawBusinesses.length);
  }

  return {
    businesses: rawBusinesses,
    sourcesQueried: Array.from(new Set(sourcesQueried)),
  };
}

async function processBusinessCandidatesConcurrently(params: {
  businesses: RawBusinessCandidate[];
  limit: number;
  fastMode: boolean;
  onBatchLeads: (leads: DiscoveredLead[]) => void;
  isCancelled?: () => boolean;
}): Promise<DiscoveredLead[]> {
  const { businesses, limit, fastMode, onBatchLeads, isCancelled } = params;
  const seenEmails = new Set<string>();
  const allLeads: DiscoveredLead[] = [];

  // Prioritize businesses that already have a directEmail so high-volume runs yield verified leads quickly
  const sorted = [...businesses].sort((a, b) => (b.directEmail ? 1 : 0) - (a.directEmail ? 1 : 0));
  const pool = sorted.slice(0, Math.min(sorted.length, Math.max(limit * 3, 2500)));

  const CONCURRENCY = fastMode ? 20 : 8;
  let index = 0;

  async function worker() {
    while (index < pool.length && allLeads.length < limit && !isCancelled?.()) {
      const idx = index++;
      const biz = pool[idx];
      if (!biz) break;

      const candidateEmails: string[] = [];
      if (biz.directEmail && EMAIL_REGEX.test(biz.directEmail.trim())) {
        candidateEmails.push(biz.directEmail.trim().toLowerCase());
      }
      if (candidateEmails.length === 0 && biz.website) {
        const crawled = await crawlPublicWebsiteEmails(biz.website, fastMode);
        candidateEmails.push(...crawled.slice(0, 2));
      }

      const newlyVerified: DiscoveredLead[] = [];
      for (const email of candidateEmails) {
        if (allLeads.length >= limit || isCancelled?.()) break;
        if (seenEmails.has(email)) continue;
        seenEmails.add(email);

        const validation = await validateEmailReal(email, fastMode);
        if (!validation.validSyntax || validation.status === 'disposable') continue;

        const local = email.split('@')[0] || '';
        const guessedFirst = local.includes('.')
          ? local.split('.')[0].charAt(0).toUpperCase() + local.split('.')[0].slice(1)
          : biz.company.split(' ')[0] || 'Team';

        const lead: DiscoveredLead = {
          email,
          first_name: guessedFirst,
          last_name: '',
          company: biz.company,
          website: biz.website,
          custom_1: biz.note.slice(0, 140),
          lead_source: biz.source,
          industry: biz.industry,
          location: biz.location,
          enriched_data: {
            mx_provider: validation.mxProvider,
            spf_active: String(validation.hasSpf),
            validation_score: String(validation.score),
            validation_status: validation.status,
            ...(biz.extra ?? {}),
          },
          validation,
        };
        allLeads.push(lead);
        newlyVerified.push(lead);
      }

      if (newlyVerified.length > 0) {
        onBatchLeads(newlyVerified);
      }
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pool.length)) }, () => worker());
  await Promise.all(workers);

  return allLeads;
}

export async function generateOffersForLeads(params: {
  leads: Array<{
    email: string;
    first_name?: string;
    company: string;
    website?: string;
    industry?: string;
    location?: string;
    custom_1?: string;
  }>;
  offerContext: string;
  routing?: Partial<AiRoutingConfig>;
}): Promise<{
  offers: Array<{ email: string; offerSubject: string; offer: string }>;
  providerUsed: string;
  modelUsed: string;
}> {
  const targetLeads = params.leads.slice(0, 30);
  if (targetLeads.length === 0) {
    return { offers: [], providerUsed: 'none', modelUsed: 'none' };
  }

  const playbookContext = getActivePlaybookPromptContext('Gap Selling');
  const res = await runWithAiFailover({
    systemInstruction: [
      'You are an elite B2B outbound strategist trained in high-converting offer positioning and Gap Selling. For each prospect lead, write a hyper-relevant 1–2 sentence personalized offer tailored to their company, website, industry, and location based on the user service/product pitch. Anchor the offer to a credible business gap or outcome, and provide a punchy 4–7 word subject line idea. Return ONLY a JSON array of objects: [{ "email": string, "offerSubject": string, "offer": string }]. Keep each offer specific, credible, and free of spammy hype.',
      playbookContext,
    ]
      .filter(Boolean)
      .join('\n\n'),
    prompt: [
      `User Service / Product Pitch:\n${params.offerContext.slice(0, 1200)}`,
      '',
      'Leads:',
      JSON.stringify(
        targetLeads.map((l) => ({
          email: l.email,
          first_name: l.first_name || '',
          company: l.company,
          website: l.website || '',
          industry: l.industry || '',
          location: l.location || '',
          note: l.custom_1 || '',
        })),
      ),
    ].join('\n'),
    expectJson: true,
    routing: params.routing,
  });

  const parsed = JSON.parse(extractJsonString(res.text));
  const rows: Array<Record<string, unknown>> = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.offers)
      ? parsed.offers
      : Array.isArray(parsed?.results)
        ? parsed.results
        : [];

  const offers = rows
    .filter((r) => typeof r?.email === 'string' && (typeof r?.offer === 'string' || typeof r?.offerSubject === 'string'))
    .map((r) => ({
      email: String(r.email).trim().toLowerCase(),
      offerSubject: String(r.offerSubject || '').trim(),
      offer: String(r.offer || '').trim(),
    }));

  return {
    offers,
    providerUsed: res.providerUsed,
    modelUsed: res.modelUsed,
  };
}

export async function discoverFreeLeads(params: {
  query: string;
  industry: string;
  location: string;
  limit?: number;
  source?: 'auto' | 'nominatim_osm' | 'github_orgs' | 'gemini_search' | 'overpass_bulk';
  routing?: Partial<AiRoutingConfig>;
}): Promise<{
  leads: DiscoveredLead[];
  sourcesQueried: string[];
  companiesScanned: number;
}> {
  const limit = Math.min(Math.max(Number(params.limit) || 10, 1), 200);
  const { businesses, sourcesQueried } = await gatherRawBusinesses({
    query: params.query,
    industry: params.industry,
    location: params.location,
    limit,
    source: params.source || 'auto',
    routing: params.routing,
  });

  const leads = await processBusinessCandidatesConcurrently({
    businesses,
    limit,
    fastMode: limit > 25,
    onBatchLeads: () => {},
  });

  return {
    leads,
    sourcesQueried,
    companiesScanned: businesses.length,
  };
}

// High-Volume Background Discovery Job Registry (supports 1,000+ leads per search cleanly)
export interface LeadDiscoveryJob {
  id: string;
  status: 'running' | 'completed' | 'cancelled' | 'failed';
  targetLimit: number;
  companiesScanned: number;
  sourcesQueried: string[];
  leads: DiscoveredLead[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
  cancelled: boolean;
}

const discoveryJobs = new Map<string, LeadDiscoveryJob>();

export function startLeadDiscoveryJob(params: {
  query: string;
  industry: string;
  location: string;
  limit: number;
  source?: 'auto' | 'nominatim_osm' | 'github_orgs' | 'gemini_search' | 'overpass_bulk';
  generateOffers?: boolean;
  offerContext?: string;
  routing?: Partial<AiRoutingConfig>;
}): LeadDiscoveryJob {
  // Prune old completed jobs to prevent unbounded memory growth
  if (discoveryJobs.size > 25) {
    for (const [id, j] of discoveryJobs.entries()) {
      if (j.status !== 'running') discoveryJobs.delete(id);
    }
  }

  const targetLimit = Math.min(2000, Math.max(1, Number(params.limit) || 1000));
  const job: LeadDiscoveryJob = {
    id: `ljob_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    status: 'running',
    targetLimit,
    companiesScanned: 0,
    sourcesQueried: [],
    leads: [],
    startedAt: new Date().toISOString(),
    cancelled: false,
  };
  discoveryJobs.set(job.id, job);

  void (async () => {
    try {
      const { businesses, sourcesQueried } = await gatherRawBusinesses({
        query: params.query,
        industry: params.industry,
        location: params.location,
        limit: targetLimit,
        source: params.source || 'auto',
        routing: params.routing,
        onStatus: (srcs, scanned) => {
          job.sourcesQueried = Array.from(new Set([...job.sourcesQueried, ...srcs]));
          job.companiesScanned = scanned;
        },
      });
      job.sourcesQueried = sourcesQueried;
      job.companiesScanned = businesses.length;

      if (job.cancelled) {
        job.status = 'cancelled';
        job.finishedAt = new Date().toISOString();
        return;
      }

      const pendingOfferBuffer: DiscoveredLead[] = [];

      await processBusinessCandidatesConcurrently({
        businesses,
        limit: targetLimit,
        fastMode: targetLimit > 25,
        isCancelled: () => job.cancelled,
        onBatchLeads: (batch) => {
          for (const l of batch) {
            job.leads.push(l);
            if (params.generateOffers && params.offerContext?.trim()) {
              pendingOfferBuffer.push(l);
            }
          }
        },
      });

      // Optionally enrich up to first 90 discovered leads in batches of 15 with personalized AI offers
      if (params.generateOffers && params.offerContext?.trim() && !job.cancelled) {
        const toEnrich = pendingOfferBuffer.slice(0, 90);
        for (let i = 0; i < toEnrich.length; i += 15) {
          if (job.cancelled) break;
          const chunk = toEnrich.slice(i, i + 15);
          try {
            const res = await generateOffersForLeads({
              leads: chunk,
              offerContext: params.offerContext,
              routing: params.routing,
            });
            const map = new Map(res.offers.map((o) => [o.email, o]));
            for (const item of chunk) {
              const found = map.get(item.email.toLowerCase());
              if (found) {
                item.offer = found.offer;
                item.offerSubject = found.offerSubject;
                item.enriched_data.tailored_offer = found.offer;
              }
            }
          } catch {
            // Continue gracefully if AI quota hits mid-enrichment
          }
        }
      }

      job.status = job.cancelled ? 'cancelled' : 'completed';
      job.finishedAt = new Date().toISOString();
    } catch (err: unknown) {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : 'Lead discovery job failed.';
      job.finishedAt = new Date().toISOString();
    }
  })();

  return job;
}

export function getLeadDiscoveryJobSnapshot(jobId: string, since = 0) {
  const job = discoveryJobs.get(jobId);
  if (!job) return null;
  const safeSince = Math.max(0, Number(since) || 0);
  return {
    id: job.id,
    status: job.status,
    targetLimit: job.targetLimit,
    companiesScanned: job.companiesScanned,
    sourcesQueried: job.sourcesQueried,
    totalFound: job.leads.length,
    newLeads: job.leads.slice(safeSince),
    nextCursor: job.leads.length,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

export function cancelLeadDiscoveryJob(jobId: string): boolean {
  const job = discoveryJobs.get(jobId);
  if (!job) return false;
  job.cancelled = true;
  if (job.status === 'running') {
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
  }
  return true;
}

const TECH_SIGNATURES: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Shopify', pattern: /cdn\.shopify\.com|shopify\.theme/i },
  { name: 'WordPress', pattern: /wp-content|wp-includes/i },
  { name: 'Webflow', pattern: /webflow\.com|w-mod-js/i },
  { name: 'Next.js / React', pattern: /__NEXT_DATA__|_next\/static|data-reactroot/i },
  { name: 'HubSpot', pattern: /js\.hs-scripts\.com|hbspt\.forms/i },
  { name: 'Stripe', pattern: /js\.stripe\.com/i },
  { name: 'Klaviyo', pattern: /static\.klaviyo\.com/i },
  { name: 'Intercom', pattern: /widget\.intercom\.io/i },
  { name: 'Google Analytics', pattern: /googletagmanager\.com|gtag\(/i },
  { name: 'Calendly', pattern: /assets\.calendly\.com|calendly\.com/i },
];

export async function enrichLeadWebsites(params: {
  leads: Array<{
    id: string;
    email: string;
    company: string;
    website?: string;
    industry?: string;
    location?: string;
  }>;
  routing?: Partial<AiRoutingConfig>;
}): Promise<{
  enrichments: Array<{
    id: string;
    email: string;
    companySummary: string;
    techStack: string;
    painPoints: string;
    decisionMakerHint: string;
    customHook: string;
  }>;
  providerUsed: string;
  modelUsed: string;
}> {
  const targets = params.leads.slice(0, 15);
  if (targets.length === 0) {
    return { enrichments: [], providerUsed: 'none', modelUsed: 'none' };
  }

  const scrapedRows = await Promise.all(
    targets.map(async (lead) => {
      const domainFromEmail = lead.email.includes('@') ? lead.email.split('@')[1] : '';
      const candidateUrl = lead.website?.trim() || (domainFromEmail ? `https://${domainFromEmail}` : '');
      const safeUrl = candidateUrl ? await assertSafePublicWebsite(candidateUrl) : null;

      let pageTitle = '';
      let metaDescription = '';
      let snippet = '';
      const detectedTech = new Set<string>();

      if (safeUrl) {
        for (const pathSuffix of ['', '/about', '/services']) {
          try {
            const target = pathSuffix ? new URL(pathSuffix, safeUrl.origin).toString() : safeUrl.toString();
            const res = await fetch(target, {
              headers: { 'User-Agent': 'Dmail-LeadEnricher/1.0' },
              signal: AbortSignal.timeout(4500),
            });
            if (!res.ok) continue;
            const ctype = res.headers.get('content-type') || '';
            if (!ctype.includes('text/html')) continue;
            const html = (await res.text()).slice(0, 180000);

            for (const sig of TECH_SIGNATURES) {
              if (sig.pattern.test(html)) detectedTech.add(sig.name);
            }
            if (!pageTitle) {
              const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
              if (titleMatch?.[1]) pageTitle = titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140);
            }
            if (!metaDescription) {
              const metaMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
              if (metaMatch?.[1]) metaDescription = metaMatch[1].replace(/\s+/g, ' ').trim().slice(0, 220);
            }
            const cleanText = html
              .replace(/<script[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style[\s\S]*?<\/style>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
            snippet += `${cleanText.slice(0, 500)} `;
            if (snippet.length > 700) break;
          } catch {
            // Skip unreachable subpage
          }
        }
      }

      return {
        id: lead.id,
        email: lead.email,
        company: lead.company,
        website: safeUrl?.origin || lead.website || '',
        industry: lead.industry || '',
        location: lead.location || '',
        pageTitle,
        metaDescription,
        detectedTech: Array.from(detectedTech).join(', '),
        textSnippet: snippet.trim().slice(0, 700),
      };
    }),
  );

  try {
    const aiRes = await runWithAiFailover({
      systemInstruction:
        'You are a B2B sales intelligence analyst. Given crawled public website metadata for each company, synthesize concise, factual sales enrichment fields. Return ONLY a JSON array: [{ "id": string, "email": string, "companySummary": string (1 sentence), "techStack": string (comma list or "Unknown"), "painPoints": string (1-2 specific gaps or opportunities inferred from their site), "decisionMakerHint": string (likely buyer role e.g. Founder / VP Marketing), "customHook": string (1 natural opening line for cold outreach) }].',
      prompt: JSON.stringify(scrapedRows),
      expectJson: true,
      routing: params.routing,
    });

    const parsed = JSON.parse(extractJsonString(aiRes.text));
    const arr: Array<Record<string, unknown>> = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.enrichments)
        ? parsed.enrichments
        : [];

    const enrichedById = new Map(arr.map((r) => [String(r.id || r.email || ''), r]));
    const enrichments = scrapedRows.map((row) => {
      const ai = enrichedById.get(row.id) || enrichedById.get(row.email) || {};
      return {
        id: row.id,
        email: row.email,
        companySummary: String(
          ai.companySummary || row.metaDescription || row.pageTitle || `${row.company} (${row.industry || 'B2B'})`,
        ).slice(0, 260),
        techStack: String(ai.techStack || row.detectedTech || 'Standard Web Stack').slice(0, 160),
        painPoints: String(
          ai.painPoints ||
            (row.detectedTech
              ? `Optimizing conversion & pipeline automation around ${row.detectedTech}`
              : 'Scaling qualified outbound pipeline & follow-up conversion'),
        ).slice(0, 240),
        decisionMakerHint: String(ai.decisionMakerHint || 'Founder / Head of Growth').slice(0, 100),
        customHook: String(
          ai.customHook ||
            (row.pageTitle
              ? `Noticed ${row.company} (${row.pageTitle.slice(0, 60)}) — quick idea on boosting conversion`
              : `Saw ${row.company}'s work in ${row.industry || 'your space'}`),
        ).slice(0, 220),
      };
    });

    return { enrichments, providerUsed: aiRes.providerUsed, modelUsed: aiRes.modelUsed };
  } catch {
    return {
      enrichments: scrapedRows.map((row) => ({
        id: row.id,
        email: row.email,
        companySummary: (row.metaDescription || row.pageTitle || `${row.company} (${row.industry || 'B2B'})`).slice(
          0,
          260,
        ),
        techStack: row.detectedTech || 'Not detected',
        painPoints: 'Lead follow-up speed & outbound conversion',
        decisionMakerHint: 'Founder / Managing Director',
        customHook: row.pageTitle
          ? `Checked out ${row.company} (${row.pageTitle.slice(0, 60)})`
          : `Reached out regarding ${row.company}`,
      })),
      providerUsed: 'scraper',
      modelUsed: 'html-metadata',
    };
  }
}

