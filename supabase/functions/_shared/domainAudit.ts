// Domain / website security audit — shared by the browser (DNS-only mode) and
// the `easy-checks` Edge Function (full mode). Plain TypeScript with no Deno or
// DOM globals so it compiles in both runtimes. Evaluators are pure and
// deterministic: unreadable data always yields "unknown", never "pass".

export type DomainCheckId =
  | 'dom-https-valid'
  | 'dom-http-redirect'
  | 'dom-hsts'
  | 'dom-security-headers'
  | 'dom-spf'
  | 'dom-dmarc'
  | 'dom-dnssec'
  | 'dom-security-txt'
  | 'dom-no-exposed-files'
  | 'dom-clock-sync';

export interface DomainDecision {
  result: 'pass' | 'fail' | 'unknown';
  reason: string;
}

type SectionStatus = 'ok' | 'error' | 'skipped';

export interface DnsSection {
  status: SectionStatus;
  records?: string[];
  ad?: boolean | null;
  error?: string;
}

export interface HttpsSection {
  status: SectionStatus;
  reachable?: boolean;
  statusCode?: number;
  finalUrl?: string;
  headers?: Record<string, string>;
  /** HTTP Date header of the response and the scanner's clock when it arrived (clock-sync check). */
  serverDate?: string | null;
  observedAt?: string;
  error?: string;
}

export interface RedirectSection {
  status: SectionStatus;
  statusCode?: number;
  location?: string | null;
  error?: string;
}

export interface SecurityTxtSection {
  status: SectionStatus;
  statusCode?: number;
  found?: boolean;
  hasContact?: boolean;
  expires?: string | null;
  error?: string;
}

export interface ExposedFilesSection {
  status: SectionStatus;
  findings?: { path: string; statusCode: number; exposed: boolean }[];
  error?: string;
}

export interface DomainPayload {
  provider: 'domain';
  domain: string;
  collector: 'edge' | 'browser';
  fetchedAt: string;
  fetchError?: { message: string } | null;
  dns: {
    a: DnsSection;
    spf: DnsSection;
    dmarc: DnsSection;
    dnssec: DnsSection;
  };
  https: HttpsSection;
  httpRedirect: RedirectSection;
  securityTxt: SecurityTxtSection;
  exposedFiles: ExposedFilesSection;
}

// ---------------------------------------------------------------------------
// Input validation + SSRF guard
// ---------------------------------------------------------------------------

const LABEL_RE = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const BLOCKED_SUFFIXES = ['.local', '.localhost', '.internal', '.intranet', '.lan', '.home', '.corp', '.test', '.invalid', '.example'];

/** Normalises user input ("https://www.Example.com/path") to a bare hostname, or null if not a public domain name. */
export function normalizeDomain(input: string): string | null {
  let value = String(input ?? '').trim().toLowerCase();
  if (!value) return null;
  value = value.replace(/^[a-z]+:\/\//, '');
  value = value.split(/[/?#]/)[0];
  value = value.replace(/:\d+$/, '').replace(/\.$/, '');
  if (value.length > 253 || !value.includes('.')) return null;
  if (/^\d+(\.\d+){3}$/.test(value) || value.includes(':') || value.includes('[')) return null; // IP literals
  if (value === 'localhost' || BLOCKED_SUFFIXES.some((s) => value.endsWith(s))) return null;
  const labels = value.split('.');
  if (!labels.every((l) => LABEL_RE.test(l))) return null;
  if (!/^[a-z]{2,63}$|^xn--[a-z0-9-]+$/.test(labels[labels.length - 1])) return null;
  return value;
}

/** True if an IPv4/IPv6 address is private, loopback, link-local, CGNAT or otherwise non-public. */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.trim().toLowerCase();
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (v.includes(':')) {
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
  }
  return true; // unparseable → treat as unsafe
}

// ---------------------------------------------------------------------------
// DNS over HTTPS (Cloudflare JSON API — CORS-enabled, works in browser + Deno)
// ---------------------------------------------------------------------------

type FetchFn = typeof fetch;

async function doh(fetchFn: FetchFn, name: string, type: string, dnssec = false) {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}${dnssec ? '&do=1' : ''}`;
  const res = await fetchFn(url, { headers: { Accept: 'application/dns-json' } });
  if (!res.ok) throw new Error(`DNS query failed (HTTP ${res.status})`);
  const body = await res.json();
  const answers: { type: number; data: string }[] = Array.isArray(body?.Answer) ? body.Answer : [];
  return { status: Number(body?.Status ?? -1), ad: typeof body?.AD === 'boolean' ? body.AD : null, answers };
}

const unquoteTxt = (data: string) => data.replace(/^"|"$/g, '').replace(/"\s+"/g, '');

async function collectDns(fetchFn: FetchFn, domain: string): Promise<DomainPayload['dns']> {
  const section = async (fn: () => Promise<DnsSection>): Promise<DnsSection> => {
    try {
      return await fn();
    } catch (e: any) {
      return { status: 'error', error: String(e?.message ?? e) };
    }
  };
  const [a, spf, dmarc, dnssec] = await Promise.all([
    section(async () => {
      const [v4, v6] = await Promise.all([doh(fetchFn, domain, 'A'), doh(fetchFn, domain, 'AAAA')]);
      const records = [...v4.answers.filter((x) => x.type === 1), ...v6.answers.filter((x) => x.type === 28)].map((x) => x.data);
      return { status: 'ok', records };
    }),
    section(async () => {
      const r = await doh(fetchFn, domain, 'TXT');
      return { status: 'ok', records: r.answers.filter((x) => x.type === 16).map((x) => unquoteTxt(x.data)).filter((t) => /^v=spf1(\s|$)/i.test(t)) };
    }),
    section(async () => {
      const r = await doh(fetchFn, `_dmarc.${domain}`, 'TXT');
      return { status: 'ok', records: r.answers.filter((x) => x.type === 16).map((x) => unquoteTxt(x.data)).filter((t) => /^v=DMARC1/i.test(t)) };
    }),
    section(async () => {
      const r = await doh(fetchFn, domain, 'SOA', true);
      return { status: 'ok', ad: r.ad };
    }),
  ]);
  return { a, spf, dmarc, dnssec };
}

// ---------------------------------------------------------------------------
// Collectors
// ---------------------------------------------------------------------------

function emptyPayload(domain: string, collector: 'edge' | 'browser'): DomainPayload {
  const skipped = { status: 'skipped' as const, error: 'Not collected.' };
  return {
    provider: 'domain',
    domain,
    collector,
    fetchedAt: new Date().toISOString(),
    fetchError: null,
    dns: { a: skipped, spf: skipped, dmarc: skipped, dnssec: skipped },
    https: skipped,
    httpRedirect: skipped,
    securityTxt: skipped,
    exposedFiles: skipped,
  };
}

const BROWSER_SKIP = 'Response headers are not readable from the browser. Deploy the easy-checks Edge Function for this check.';

/**
 * Browser collector: DNS checks via DoH plus an HTTPS reachability probe
 * (an opaque no-cors request only succeeds if TLS is valid). Header-based
 * sections are marked "skipped" and evaluate to unknown.
 */
export async function collectDomainBrowser(input: string, fetchFn: FetchFn = fetch): Promise<DomainPayload> {
  const domain = normalizeDomain(input);
  if (!domain) {
    const p = emptyPayload(String(input), 'browser');
    p.fetchError = { message: 'Enter a public domain name such as example.com.' };
    return p;
  }
  const payload = emptyPayload(domain, 'browser');
  payload.dns = await collectDns(fetchFn, domain);
  try {
    await fetchFn(`https://${domain}/`, { mode: 'no-cors', cache: 'no-store', redirect: 'follow' } as RequestInit);
    payload.https = { status: 'ok', reachable: true };
  } catch (e: any) {
    payload.https = { status: 'ok', reachable: false, error: String(e?.message ?? 'HTTPS request failed') };
  }
  payload.httpRedirect = { status: 'skipped', error: BROWSER_SKIP };
  payload.securityTxt = { status: 'skipped', error: BROWSER_SKIP };
  payload.exposedFiles = { status: 'skipped', error: BROWSER_SKIP };
  return payload;
}

/**
 * Server collector (Edge Function). Follows redirects manually and re-checks
 * every hop against the SSRF guard. Bodies are read only to classify them and
 * are never stored in the payload.
 */
export async function collectDomainServer(input: string, fetchFn: FetchFn = fetch, timeoutMs = 8000): Promise<DomainPayload> {
  const domain = normalizeDomain(input);
  if (!domain) {
    const p = emptyPayload(String(input), 'edge');
    p.fetchError = { message: 'Enter a public domain name such as example.com.' };
    return p;
  }
  const payload = emptyPayload(domain, 'edge');
  payload.dns = await collectDns(fetchFn, domain);

  const ips = payload.dns.a.records ?? [];
  if (payload.dns.a.status !== 'ok' || ips.length === 0) {
    payload.fetchError = { message: `${domain} has no A/AAAA records.` };
    return payload;
  }
  if (ips.some(isPrivateAddress)) {
    payload.fetchError = { message: `${domain} resolves to a private or reserved address; refusing to scan.` };
    return payload;
  }

  const hostIsSafe = async (host: string) => {
    const h = normalizeDomain(host);
    if (!h) return false;
    if (h === domain) return true;
    try {
      const r = await doh(fetchFn, h, 'A');
      const addrs = r.answers.filter((x) => x.type === 1).map((x) => x.data);
      return addrs.length > 0 && !addrs.some(isPrivateAddress);
    } catch {
      return false;
    }
  };

  const timedFetch = async (url: string, init: RequestInit = {}) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetchFn(url, { ...init, redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': 'AegisGRC-DomainScan/1.0' } });
    } finally {
      clearTimeout(timer);
    }
  };

  const follow = async (start: string, maxHops = 5) => {
    let url = start;
    for (let hop = 0; hop <= maxHops; hop += 1) {
      const res = await timedFetch(url);
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        const next = new URL(loc, url);
        if (next.protocol !== 'https:' && next.protocol !== 'http:') throw new Error('Redirect to unsupported scheme.');
        if (!(await hostIsSafe(next.hostname))) throw new Error('Redirect to a disallowed host.');
        await res.body?.cancel();
        url = next.toString();
        continue;
      }
      return { res, url };
    }
    throw new Error('Too many redirects.');
  };

  const readSnippet = async (res: Response, max = 512) => {
    const text = await res.text().catch(() => '');
    return text.slice(0, max);
  };

  const [https, redirect, secTxt, exposed] = await Promise.all([
    (async (): Promise<HttpsSection> => {
      try {
        const { res, url } = await follow(`https://${domain}/`);
        const headers: Record<string, string> = {};
        for (const name of ['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy']) {
          const v = res.headers.get(name);
          if (v != null) headers[name] = v.slice(0, 1000);
        }
        const observedAt = new Date().toISOString();
        const serverDate = res.headers.get('date');
        await res.body?.cancel();
        return { status: 'ok', reachable: true, statusCode: res.status, finalUrl: url, headers, serverDate, observedAt };
      } catch (e: any) {
        return { status: 'ok', reachable: false, error: String(e?.message ?? 'HTTPS request failed') };
      }
    })(),
    (async (): Promise<RedirectSection> => {
      try {
        const res = await timedFetch(`http://${domain}/`);
        await res.body?.cancel();
        return { status: 'ok', statusCode: res.status, location: res.headers.get('location') };
      } catch (e: any) {
        return { status: 'error', error: String(e?.message ?? 'HTTP request failed') };
      }
    })(),
    (async (): Promise<SecurityTxtSection> => {
      try {
        const { res } = await follow(`https://${domain}/.well-known/security.txt`, 2);
        const type = res.headers.get('content-type') ?? '';
        const body = res.ok ? await readSnippet(res, 4096) : '';
        if (!res.ok) await res.body?.cancel();
        const isText = res.ok && !/html/i.test(type) && !/^\s*</.test(body);
        const expires = body.match(/^expires:\s*(.+)$/im)?.[1]?.trim() ?? null;
        return { status: 'ok', statusCode: res.status, found: isText, hasContact: isText && /^contact:\s*\S+/im.test(body), expires };
      } catch (e: any) {
        return { status: 'error', error: String(e?.message ?? 'security.txt request failed') };
      }
    })(),
    (async (): Promise<ExposedFilesSection> => {
      try {
        const probes: { path: string; test: (body: string, type: string) => boolean }[] = [
          { path: '/.git/HEAD', test: (b) => /^ref:\s*refs\//.test(b.trim()) },
          { path: '/.git/config', test: (b) => /\[core\]/.test(b) },
          { path: '/.env', test: (b, t) => !/html/i.test(t) && /^[A-Z][A-Z0-9_]*\s*=/m.test(b) },
        ];
        const findings = await Promise.all(probes.map(async (p) => {
          const res = await timedFetch(`https://${domain}${p.path}`);
          const body = res.ok ? await readSnippet(res) : '';
          if (!res.ok) await res.body?.cancel();
          return { path: p.path, statusCode: res.status, exposed: res.ok && p.test(body, res.headers.get('content-type') ?? '') };
        }));
        return { status: 'ok', findings };
      } catch (e: any) {
        return { status: 'error', error: String(e?.message ?? 'Probe failed') };
      }
    })(),
  ]);

  payload.https = https;
  payload.httpRedirect = redirect;
  payload.securityTxt = secTxt;
  payload.exposedFiles = exposed;
  return payload;
}

// ---------------------------------------------------------------------------
// Evaluators
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const unknown = (reason: string): DomainDecision => ({ result: 'unknown', reason });
const pass = (reason: string): DomainDecision => ({ result: 'pass', reason });
const fail = (reason: string): DomainDecision => ({ result: 'fail', reason });

function sectionGate(section: unknown, label: string): DomainDecision | null {
  if (!isObj(section)) return unknown(`${label} was not collected.`);
  if (section.status === 'skipped') return unknown(String(section.error ?? `${label} was not collected.`));
  if (section.status === 'error') return unknown(`${label} could not be read: ${section.error ?? 'unknown error'}.`);
  return null;
}

const HSTS_MIN_SECONDS = 15552000; // 180 days
/** Allowed web-server clock skew. NTP-synced hosts sit well under a second; the HTTP Date header has 1 s resolution. */
export const CLOCK_SKEW_MAX_SECONDS = 30;

export function evaluateDomain(id: DomainCheckId, input: unknown): DomainDecision {
  if (!isObj(input) || input.provider !== 'domain') return unknown('Domain payload is missing or invalid.');
  if (isObj(input.fetchError) && input.fetchError.message) return unknown(String(input.fetchError.message));
  const dns = isObj(input.dns) ? input.dns : {};

  switch (id) {
    case 'dom-https-valid': {
      const gate = sectionGate(input.https, 'HTTPS probe');
      if (gate) return gate;
      if (input.https.reachable === true) return pass('Site is served over HTTPS with a certificate the client trusts.');
      const hasIp = isObj(dns.a) && dns.a.status === 'ok' && Array.isArray(dns.a.records) && dns.a.records.length > 0;
      if (!hasIp) return unknown('Domain has no A/AAAA records, so HTTPS could not be tested.');
      return fail(`HTTPS connection failed (${input.https.error ?? 'invalid certificate or HTTPS not served'}).`);
    }
    case 'dom-http-redirect': {
      const gate = sectionGate(input.httpRedirect, 'HTTP redirect probe');
      if (gate) return gate;
      const code = Number(input.httpRedirect.statusCode);
      const loc = String(input.httpRedirect.location ?? '');
      if ([301, 302, 307, 308].includes(code) && /^https:\/\//i.test(loc)) return pass(`Plain HTTP redirects to HTTPS (HTTP ${code}).`);
      if (code >= 200 && code < 300) return fail('Site serves content over unencrypted HTTP instead of redirecting to HTTPS.');
      if (code >= 300 && code < 400) return fail(`HTTP redirects to a non-HTTPS location (${loc || 'none'}).`);
      return unknown(`HTTP endpoint returned HTTP ${code}.`);
    }
    case 'dom-hsts': {
      const gate = sectionGate(input.https, 'HTTPS probe');
      if (gate) return gate;
      if (input.https.reachable !== true || !isObj(input.https.headers)) return unknown('HTTPS response headers are unavailable.');
      const hsts = input.https.headers['strict-transport-security'];
      if (!hsts) return fail('Strict-Transport-Security header is missing.');
      const maxAge = Number(String(hsts).match(/max-age\s*=\s*"?(\d+)/i)?.[1] ?? NaN);
      if (!Number.isFinite(maxAge)) return fail('Strict-Transport-Security header has no valid max-age.');
      if (maxAge < HSTS_MIN_SECONDS) return fail(`HSTS max-age is ${maxAge}s; at least ${HSTS_MIN_SECONDS}s (180 days) is required.`);
      return pass(`HSTS enabled with max-age ${maxAge}s${/includesubdomains/i.test(hsts) ? ' including subdomains' : ''}.`);
    }
    case 'dom-security-headers': {
      const gate = sectionGate(input.https, 'HTTPS probe');
      if (gate) return gate;
      if (input.https.reachable !== true || !isObj(input.https.headers)) return unknown('HTTPS response headers are unavailable.');
      const h = input.https.headers as Record<string, string>;
      const csp = h['content-security-policy'] ?? '';
      const missing: string[] = [];
      if (!csp) missing.push('Content-Security-Policy');
      if (!/nosniff/i.test(h['x-content-type-options'] ?? '')) missing.push('X-Content-Type-Options: nosniff');
      if (!h['x-frame-options'] && !/frame-ancestors/i.test(csp)) missing.push('X-Frame-Options or CSP frame-ancestors');
      return missing.length ? fail(`Missing security headers: ${missing.join(', ')}.`) : pass('CSP, clickjacking and MIME-sniffing protections are all set.');
    }
    case 'dom-spf': {
      const gate = sectionGate(dns.spf, 'SPF lookup');
      if (gate) return gate;
      const recs: string[] = dns.spf.records ?? [];
      if (recs.length === 0) return fail('No SPF record published; anyone can send email as this domain.');
      if (recs.length > 1) return fail(`${recs.length} SPF records found; RFC 7208 allows exactly one.`);
      const all = recs[0].match(/([~?+-]?)all\b/i);
      if (!all) return fail('SPF record has no "all" mechanism.');
      const q = all[1] || '+';
      if (q === '-' || q === '~') return pass(`SPF published and ends with "${q}all".`);
      return fail(`SPF ends with "${q}all", which allows any server to send mail for the domain.`);
    }
    case 'dom-dmarc': {
      const gate = sectionGate(dns.dmarc, 'DMARC lookup');
      if (gate) return gate;
      const recs: string[] = dns.dmarc.records ?? [];
      if (recs.length === 0) return fail('No DMARC record at _dmarc; spoofed email is not rejected.');
      const p = recs[0].match(/\bp\s*=\s*(none|quarantine|reject)/i)?.[1]?.toLowerCase();
      if (p === 'quarantine' || p === 'reject') return pass(`DMARC enforced with p=${p}.`);
      if (p === 'none') return fail('DMARC is monitor-only (p=none); spoofed mail is still delivered.');
      return fail('DMARC record has no valid policy (p=).');
    }
    case 'dom-dnssec': {
      const gate = sectionGate(dns.dnssec, 'DNSSEC lookup');
      if (gate) return gate;
      if (dns.dnssec.ad === true) return pass('DNS answers are DNSSEC-validated.');
      if (dns.dnssec.ad === false) return fail('DNSSEC is not enabled; DNS answers can be spoofed.');
      return unknown('Resolver did not report DNSSEC validation state.');
    }
    case 'dom-security-txt': {
      const gate = sectionGate(input.securityTxt, 'security.txt probe');
      if (gate) return gate;
      const s = input.securityTxt;
      if (!s.found) return fail('No /.well-known/security.txt; researchers have no published way to report vulnerabilities.');
      if (!s.hasContact) return fail('security.txt exists but has no Contact: field.');
      if (s.expires) {
        const t = Date.parse(s.expires);
        if (Number.isFinite(t) && t < Date.now()) return fail(`security.txt expired on ${s.expires}.`);
      }
      return pass('security.txt publishes a vulnerability-disclosure contact.');
    }
    case 'dom-no-exposed-files': {
      const gate = sectionGate(input.exposedFiles, 'Sensitive file probe');
      if (gate) return gate;
      const findings: { path: string; exposed: boolean }[] = input.exposedFiles.findings ?? [];
      if (findings.length === 0) return unknown('No probe results were recorded.');
      const exposed = findings.filter((f) => f.exposed).map((f) => f.path);
      return exposed.length
        ? fail(`Publicly exposed: ${exposed.join(', ')}. Source code or secrets may be downloadable.`)
        : pass('No exposed .git or .env files found.');
    }
    case 'dom-clock-sync': {
      const gate = sectionGate(input.https, 'HTTPS probe');
      if (gate) return gate;
      if (input.https.reachable !== true) return unknown('The site could not be reached over HTTPS, so its clock was not read.');
      const server = Date.parse(String(input.https.serverDate ?? ''));
      const observed = Date.parse(String(input.https.observedAt ?? ''));
      if (!Number.isFinite(server) || !Number.isFinite(observed)) return unknown('The site did not send a readable Date header.');
      const skew = Math.round((server - observed) / 1000);
      const abs = Math.abs(skew);
      const dir = skew > 0 ? 'ahead of' : 'behind';
      return abs <= CLOCK_SKEW_MAX_SECONDS
        ? pass(`Web server clock is within ${abs} s of true time.`)
        : fail(`Web server clock is ${abs} s ${dir} true time. Sync it to NIC/NPL NTP servers (CERT-In Direction i).`);
    }
    default:
      return unknown(`Unknown domain check "${id}".`);
  }
}
