// Outbound SSRF / DNS-rebinding guard and symlink-safe exclusive atomic file write utility (L3 security base)
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

export const BLOCKED_AI_PORTS = new Set([
  21, 22, 23, 25, 53, 110, 135, 139, 143, 445, 1433, 3306, 3389, 5432, 6379, 11211, 27017,
]);

export function parseIpv4Octets(raw) {
  const parts = String(raw || '').split('.');
  if (parts.length !== 4) return null;
  const out = [];
  for (let i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i])) return null;
    const n = Number(parts[i]);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out.push(n);
  }
  return out;
}

export function isBlockedCloudOrUnspecifiedIpv4(a, b, c, d) {
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 cloud metadata & link-local
  if (a === 100 && b === 100 && c === 100 && d === 200) return true; // Alibaba Cloud metadata
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4, 240.0.0.0/4, 255.255.255.255)
  return false;
}

export function isPrivateOrLoopbackIpv4(a, b, c, d) {
  if (isBlockedCloudOrUnspecifiedIpv4(a, b, c, d)) return true;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark / Clash fake-ip range
  if (a >= 224) return true; // multicast & reserved
  return false;
}

// #437: profile-only HTTP exception. Never infer LAN permission from DNS,
// the proxy setting or a service-wide default. Permit HTTP port 80 or an allowed application port.
export function isLanModelEndpoint(url, allowInsecureHttp) {
  if (allowInsecureHttp !== true) return false;
  let target;
  try {
    target = url instanceof URL ? url : new URL(url);
  } catch {
    return false;
  }
  const port = Number(target.port || 80);
  if (target.protocol !== 'http:' || target.username || target.password || (port !== 80 && port < 1024) || BLOCKED_AI_PORTS.has(port)) return false;
  const ip = parseIpv4Octets(target.hostname);
  if (!ip || isBlockedCloudOrUnspecifiedIpv4(...ip)) return false;
  const [a, b] = ip;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export function isClashFakeIp(rawIp) {
  let ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return false;
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    const v4 = parseIpv4Octets(tail);
    if (v4) return v4[0] === 198 && (v4[1] === 18 || v4[1] === 19);
    const hexParts = tail.split(':');
    if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/.test(hexParts[0]) && /^[0-9a-f]{1,4}$/.test(hexParts[1])) {
      const hi = parseInt(hexParts[0], 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return a === 198 && (b === 18 || b === 19);
    }
    return false;
  }
  const v4 = parseIpv4Octets(ip);
  return Boolean(v4 && v4[0] === 198 && (v4[1] === 18 || v4[1] === 19));
}

/** Normalize and deduplicate pre-validated IP strings/records into { address, family } entries. */
export function normalizePinnedAddresses(rawAddresses) {
  const seen = new Set();
  const out = [];
  for (const entry of Array.isArray(rawAddresses) ? rawAddresses : rawAddresses ? [rawAddresses] : []) {
    const address = String(typeof entry === 'string' ? entry : entry?.address || '').trim().replace(/^\[|\]$/g, '');
    const family = net.isIP(address);
    if (!family || seen.has(address)) continue;
    seen.add(address);
    out.push({ address, family });
  }
  return out;
}

/** Build a Node http/https lookup callback strictly pinned to pre-validated addresses (supports Happy Eyeballs). */
export function createPinnedLookup(pinnedList) {
  const list = normalizePinnedAddresses(pinnedList);
  return (_host, opts, cb) => {
    const fn = typeof opts === 'function' ? opts : cb;
    if (typeof fn !== 'function') return;
    const rawFam = typeof opts === 'number' ? opts : opts?.family;
    const want = rawFam === 'IPv4' ? 4 : rawFam === 'IPv6' ? 6 : Number(rawFam) || 0;
    const matched = want === 4 || want === 6 ? list.filter((e) => e.family === want) : list;
    process.nextTick(() => {
      if (matched.length === 0) {
        fn(Object.assign(new Error('No pinned address matching family'), { code: 'ENOTFOUND' }));
        return;
      }
      if (opts && typeof opts === 'object' && opts.all) fn(null, matched);
      else fn(null, matched[0].address, matched[0].family);
    });
  };
}

export function parseIpv6Hextets(raw) {
  let s = String(raw || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const zoneIdx = s.indexOf('%');
  if (zoneIdx >= 0) s = s.slice(0, zoneIdx);
  if (!s.includes(':')) return null;

  let ipv4Tail = null;
  const lastColon = s.lastIndexOf(':');
  const tailPart = s.slice(lastColon + 1);
  if (tailPart.includes('.')) {
    const octets = parseIpv4Octets(tailPart);
    if (!octets) return null;
    ipv4Tail = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    if (lastColon > 0 && s[lastColon - 1] === ':') {
      s = s.slice(0, lastColon + 1);
    } else {
      s = s.slice(0, lastColon);
    }
  }

  const targetGroups = ipv4Tail ? 6 : 8;
  const dblIdx = s.indexOf('::');
  let groups;
  if (dblIdx >= 0) {
    if (s.indexOf('::', dblIdx + 2) >= 0) return null;
    const leftStr = s.slice(0, dblIdx);
    const rightStr = s.slice(dblIdx + 2);
    const left = leftStr ? leftStr.split(':') : [];
    const right = rightStr ? rightStr.split(':') : [];
    const missing = targetGroups - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...new Array(missing).fill('0'), ...right];
  } else {
    groups = s.split(':');
    if (groups.length !== targetGroups) return null;
  }

  const hextets = [];
  for (let i = 0; i < groups.length; i++) {
    if (!/^[0-9a-f]{1,4}$/.test(groups[i])) return null;
    hextets.push(parseInt(groups[i], 16));
  }
  if (ipv4Tail) {
    hextets.push(ipv4Tail[0], ipv4Tail[1]);
  }
  return hextets.length === 8 ? hextets : null;
}

function extractEmbeddedIpv4FromIpv6(h) {
  const isV4Mapped = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
  const isV4Translated = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0;
  const isV4Compatible = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  const isNat64 =
    h[0] === 0x0064 &&
    h[1] === 0xff9b &&
    ((h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 0x0001);
  if (isV4Mapped || isV4Translated || isV4Compatible || isNat64) {
    return [h[6] >> 8, h[6] & 0xff, h[7] >> 8, h[7] & 0xff];
  }
  if (h[0] === 0x2002) {
    return [h[1] >> 8, h[1] & 0xff, h[2] >> 8, h[2] & 0xff];
  }
  return null;
}

export const REMOTE_HTTP_CREDENTIALS_ERROR = 'API credentials require HTTPS for non-loopback endpoints unless allowInsecureHttp is explicitly enabled. For plain HTTP without opting in, use HTTPS or enable allowInsecureHttp.';

const MODEL_CREDENTIAL_HEADERS = new Set(['authorization', 'x-api-key', 'x-goog-api-key']);

export function isRemoteInsecureHttpWithCredentials(rawUrl, apiKey = '', headers = null, allowInsecureHttp = false) {
  let url;
  try {
    url = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' || isExplicitLoopbackHost(url.hostname)) return false;
  if (allowInsecureHttp === true) return false;
  if (url.username || url.password || String(apiKey || '').trim()) return true;

  const entries = Array.isArray(headers) ? headers
    : typeof headers?.entries === 'function' ? headers.entries()
      : Object.entries(headers || {});
  for (const [name, value] of entries) {
    if (MODEL_CREDENTIAL_HEADERS.has(String(name).trim().toLowerCase()) && String(value || '').trim()) return true;
  }
  return false;
}

export function isExplicitLoopbackHost(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const v4 = parseIpv4Octets(host);
  if (v4) return v4[0] === 127;
  if (host.includes(':')) {
    const h = parseIpv6Hextets(host);
    if (!h) return false;
    return h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1;
  }
  return false;
}

/**
 * Static metadata / unspecified / link-local SSRF host check (always blocked, even if private IP or HTTP is allowed).
 */
export function isBlockedSsrfHost(rawHost) {
  const host = String(rawHost || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'metadata.google.internal' ||
    host.endsWith('.metadata.google.internal') ||
    host === 'metadata.goog' ||
    host === 'metadata' ||
    host === 'instance-data'
  ) {
    return true;
  }
  const v4 = parseIpv4Octets(host);
  if (v4) {
    return isBlockedCloudOrUnspecifiedIpv4(v4[0], v4[1], v4[2], v4[3]);
  }
  if (host.includes(':')) {
    const h = parseIpv6Hextets(host);
    if (!h) return true;
    if (h.every((x) => x === 0)) return true;
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1) {
      return false;
    }
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (h[0] === 0xfd00 && h[1] === 0x0ec2) return true; // AWS IMDSv2 IPv6
    const emb = extractEmbeddedIpv4FromIpv6(h);
    if (emb && isBlockedCloudOrUnspecifiedIpv4(emb[0], emb[1], emb[2], emb[3])) return true;
    return false;
  }
  return false;
}

/**
 * Determine whether a resolved IP belongs to private / loopback / cloud-metadata / link-local / unspecified space.
 * Blocks SSRF via DNS rebinding of non-loopback domains onto private or loopback addresses.
 */
export function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  const v4 = parseIpv4Octets(ip);
  if (v4) {
    return isPrivateOrLoopbackIpv4(v4[0], v4[1], v4[2], v4[3]);
  }
  if (ip.includes(':')) {
    const h = parseIpv6Hextets(ip);
    if (!h) return true;
    if (h.every((x) => x === 0)) return true; // ::
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1) {
      return true; // ::1
    }
    if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    const emb = extractEmbeddedIpv4FromIpv6(h);
    if (emb && isPrivateOrLoopbackIpv4(emb[0], emb[1], emb[2], emb[3])) return true;
    return false;
  }
  return true;
}

/**
 * Perform static + DNS-resolution SSRF / DNS-rebinding validation on an outbound URL:
 * - Explicitly configured loopback hosts (127.0.0.1 / localhost / [::1]) are allowed (for local Ollama / LM Studio);
 * - Non-loopback domains resolving to loopback/private/metadata IPs are rejected;
 * - Under proxy mode, local ENOTFOUND/EAI_AGAIN can defer to the proxy when allowUnresolvedForProxy is enabled.
 */
export async function verifyOutboundUrlSafety(urlStr, opts = {}) {
  let target;
  try {
    target = new URL(String(urlStr || ''));
  } catch {
    throw new Error('Invalid request URL');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error(`Unsupported request protocol: ${target.protocol}`);
  }
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const port = target.port ? Number(target.port) : target.protocol === 'https:' ? 443 : 80;
  if (!host || /[\r\n\0\s]/.test(host)) {
    throw new Error('Invalid target host');
  }
  if (BLOCKED_AI_PORTS.has(port)) {
    throw new Error(`Blocked target port: ${port}`);
  }
  if (isBlockedSsrfHost(host)) {
    throw new Error('Blocked target host (SSRF protection)');
  }

  // Allow explicit local loopback endpoints (e.g. http://127.0.0.1:11434 / http://localhost:1234 / http://[::1]:8000)
  if (isExplicitLoopbackHost(host)) {
    const resolvedAddresses = net.isIP(host) !== 0 ? [host] : undefined;
    return resolvedAddresses ? { ok: true, host, loopback: true, resolvedAddresses } : { ok: true, host, loopback: true };
  }

  // Non-loopback IP literal: always reject 198.18.0.0/15 literal IP; block private/reserved ranges unless explicitly allowed
  if (net.isIP(host) !== 0) {
    const h6 = host.includes(':') ? parseIpv6Hextets(host) : null;
    const embV4 = h6 ? extractEmbeddedIpv4FromIpv6(h6) : null;
    const embFake = Boolean(embV4 && embV4[0] === 198 && (embV4[1] === 18 || embV4[1] === 19));
    if (isClashFakeIp(host) || embFake) {
      throw new Error('Blocked private or reserved IP address (SSRF protection)');
    }
    const allowPrivate = opts.allowPrivateIp === true || isLanModelEndpoint(target, opts.allowInsecureHttp === true);
    if (isPrivateOrReservedIp(host) && !allowPrivate) {
      throw new Error('Blocked private or reserved IP address (SSRF protection)');
    }
    return { ok: true, host, resolvedAddresses: [host] };
  }

  if (opts.skipDnsLookup) {
    return { ok: true, host, dnsSkipped: true };
  }

  const lookupFn =
    typeof opts.dnsLookup === 'function'
      ? opts.dnsLookup
      : (hostname) => dns.promises.lookup(hostname, { all: true });

  let records;
  try {
    records = await lookupFn(host, { all: true });
  } catch (err) {
    if (opts.allowUnresolvedForProxy) {
      return { ok: true, host, unresolvedForProxy: true };
    }
    throw err;
  }

  const rawList = Array.isArray(records) ? records : records ? [records] : [];
  const addresses = rawList
    .map((item) => (typeof item === 'string' ? item : item && typeof item.address === 'string' ? item.address : ''))
    .filter(Boolean);

  if (addresses.length === 0) {
    if (opts.allowUnresolvedForProxy) {
      return { ok: true, host, unresolvedForProxy: true };
    }
    throw new Error(`DNS resolution returned no addresses for ${host}`);
  }

  for (const ip of addresses) {
    if (isBlockedSsrfHost(ip) || isPrivateOrReservedIp(ip)) {
      throw new Error(`Blocked DNS-resolved private/loopback/metadata IP for ${host} (SSRF / DNS Rebinding protection)`);
    }
  }
  return { ok: true, host, resolvedAddresses: addresses };
}

function isLoopbackIpAddress(ip) {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (clean === '::1') return true;
  const octets = parseIpv4Octets(clean);
  if (octets) return octets[0] === 127;
  const hextets = parseIpv6Hextets(clean);
  if (hextets && hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0xffff) {
    return ((hextets[6] >> 8) & 0xff) === 127;
  }
  return false;
}

function normalizeRequestHeaders(rawHeaders, hostHeader) {
  const out = {};
  if (rawHeaders instanceof Headers) {
    for (const [k, v] of rawHeaders.entries()) out[k] = v;
  } else if (Array.isArray(rawHeaders)) {
    for (const entry of rawHeaders) {
      if (Array.isArray(entry) && entry.length >= 2) out[String(entry[0])] = String(entry[1]);
    }
  } else if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (v !== undefined && v !== null) out[k] = String(v);
    }
  }
  const hasHost = Object.keys(out).some((k) => k.toLowerCase() === 'host');
  if (!hasHost && hostHeader) out.Host = hostHeader;
  return out;
}

function normalizeRequestBody(rawBody) {
  if (rawBody === undefined || rawBody === null) return null;
  if (Buffer.isBuffer(rawBody)) return rawBody;
  if (typeof rawBody === 'string') return Buffer.from(rawBody, 'utf8');
  if (rawBody instanceof Uint8Array) return Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
  if (rawBody instanceof ArrayBuffer) return Buffer.from(rawBody);
  return Buffer.from(String(rawBody), 'utf8');
}

function buildAbortError(signal) {
  if (signal && signal.reason instanceof Error) return signal.reason;
  const msg = signal && signal.reason ? String(signal.reason) : 'The operation was aborted';
  return typeof DOMException === 'function'
    ? new DOMException(msg, 'AbortError')
    : Object.assign(new Error(msg), { name: 'AbortError' });
}

/**
 * Zero-dep DNS-pinned HTTP/HTTPS request helper eliminating DNS-rebinding TOCTOU.
 * Pins the exact IP address(es) returned by verifyOutboundUrlSafety() into the socket lookup
 * while preserving original Host header and TLS SNI servername verification.
 */
export async function pinnedOutboundRequest(urlStr, init = {}, guardOpts = {}) {
  let parsed;
  try {
    parsed = new URL(String(urlStr || ''));
  } catch {
    throw new Error('Invalid request URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported request protocol: ${parsed.protocol}`);
  }
  const safety =
    guardOpts?.safety && guardOpts.safety.ok
      ? guardOpts.safety
      : await verifyOutboundUrlSafety(parsed.href, {
          dnsLookup: guardOpts?.dnsLookup,
          allowPrivateIp: guardOpts?.allowPrivateIp === true,
          allowInsecureHttp: guardOpts?.allowInsecureHttp === true,
        });

  const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  if (!cleanHost || /[\r\n\0\s]/.test(cleanHost)) throw new Error('Invalid target host');
  if (BLOCKED_AI_PORTS.has(port)) throw new Error(`Blocked target port: ${port}`);
  if (isBlockedSsrfHost(cleanHost) || (net.isIP(cleanHost) !== 0 && isClashFakeIp(cleanHost))) {
    throw new Error('Blocked target host (SSRF protection)');
  }
  let verifiedIps = Array.isArray(safety.resolvedAddresses)
    ? safety.resolvedAddresses.filter((ip) => net.isIP(ip) !== 0)
    : [];

  if (verifiedIps.length === 0 && safety.loopback) {
    if (net.isIP(cleanHost) !== 0) {
      verifiedIps = [cleanHost];
    } else {
      const lookupFn =
        typeof guardOpts?.dnsLookup === 'function'
          ? guardOpts.dnsLookup
          : (h) => dns.promises.lookup(h, { all: true });
      const recs = await lookupFn(cleanHost, { all: true });
      const list = Array.isArray(recs) ? recs : recs ? [recs] : [];
      const addrs = list
        .map((r) => (typeof r === 'string' ? r : r && typeof r.address === 'string' ? r.address : ''))
        .filter((ip) => net.isIP(ip) !== 0);
      if (addrs.length === 0 || !addrs.every(isLoopbackIpAddress)) {
        throw new Error(`Blocked non-loopback DNS resolution for loopback host ${cleanHost}`);
      }
      verifiedIps = addrs;
    }
  }

  const rawPinned = Array.isArray(guardOpts?.pinnedAddresses) && guardOpts.pinnedAddresses.length > 0
    ? [...verifiedIps, ...guardOpts.pinnedAddresses]
    : verifiedIps;
  const pinnedList = normalizePinnedAddresses(rawPinned);
  if (pinnedList.length === 0) {
    throw new Error(`No verified IP address available for pinned request to ${cleanHost}`);
  }
  const allowPrivate = guardOpts?.allowPrivateIp === true || isLanModelEndpoint(parsed, guardOpts?.allowInsecureHttp === true);
  for (const { address } of pinnedList) {
    if (isBlockedSsrfHost(address)) throw new Error('Blocked target host (SSRF protection)');
    if (safety.loopback && isExplicitLoopbackHost(cleanHost)) {
      if (!isLoopbackIpAddress(address)) {
        throw new Error(`Blocked non-loopback pinned IP for loopback host ${cleanHost}`);
      }
      continue;
    }
    if (isClashFakeIp(address)) throw new Error('Blocked target host (SSRF protection)');
    if (!allowPrivate && !isExplicitLoopbackHost(cleanHost) && isPrivateOrReservedIp(address)) {
      throw new Error('Blocked target host (SSRF protection)');
    }
  }

  const signal = init?.signal || null;
  if (signal?.aborted) throw buildAbortError(signal);

  const method = String(init?.method || 'GET').toUpperCase();
  const redirectMode = init?.redirect || 'error';
  const headers = normalizeRequestHeaders(init?.headers, parsed.host);
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'accept-encoding')) {
    headers['Accept-Encoding'] = 'identity';
  }
  const bodyBuf = normalizeRequestBody(init?.body);
  if (bodyBuf !== null && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = String(bodyBuf.byteLength);
  }

  const isHttps = parsed.protocol === 'https:';
  const transport = isHttps ? https : http;
  const reqFn = typeof guardOpts?.requestImpl === 'function' ? guardOpts.requestImpl : transport.request;
  const multi = pinnedList.length > 1 && net.isIP(cleanHost) === 0;
  const reqOpts = {
    protocol: parsed.protocol,
    hostname: cleanHost,
    port,
    path: `${parsed.pathname}${parsed.search}`,
    method,
    headers,
    agent: false,
    autoSelectFamily: multi,
    ...(multi ? { autoSelectFamilyAttemptTimeout: 250 } : {}),
    lookup: createPinnedLookup(pinnedList),
    ...(isHttps && net.isIP(cleanHost) === 0 ? { servername: cleanHost } : {}),
  };

  return await new Promise((resolve, reject) => {
    let settled = false;
    let activeRes = null;
    const onAbort = () => {
      const err = buildAbortError(signal);
      if (activeRes && !activeRes.destroyed) activeRes.destroy(err);
      if (!req.destroyed) req.destroy(err);
      if (!settled) {
        settled = true;
        reject(err);
      }
    };
    const cleanupAbort = () => {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const req = reqFn(reqOpts, (res) => {
      activeRes = res;
      const status = Number(res.statusCode || 0);
      if (status >= 300 && status < 400 && redirectMode !== 'manual') {
        res.destroy();
        cleanupAbort();
        if (!settled) {
          settled = true;
          reject(new Error(`Redirect blocked (HTTP ${status})`));
        }
        return;
      }
      if (status < 200 || status > 599) {
        res.destroy();
        cleanupAbort();
        if (!settled) {
          settled = true;
          reject(new Error(`Invalid upstream HTTP status: ${status}`));
        }
        return;
      }

      const respHeaders = new Headers();
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) respHeaders.append(k, String(item));
        } else {
          respHeaders.append(k, String(v));
        }
      }

      res.once('end', cleanupAbort);
      res.once('close', cleanupAbort);
      res.once('error', cleanupAbort);

      const nullBody = method === 'HEAD' || status === 204 || status === 205 || status === 304;
      let bodySource = res;
      if (nullBody) {
        res.resume();
        cleanupAbort();
      } else {
        const enc = String(res.headers?.['content-encoding'] || '').trim().toLowerCase();
        if (enc === 'gzip' || enc === 'x-gzip' || enc === 'deflate' || enc === 'br') {
          const dec = enc === 'br' ? zlib.createBrotliDecompress() : enc === 'deflate' ? zlib.createInflate() : zlib.createGunzip();
          res.on('error', (e) => dec.destroy(e));
          bodySource = res.pipe(dec);
          respHeaders.delete('content-encoding');
          respHeaders.delete('content-length');
        }
      }
      const webBody = nullBody ? null : Readable.toWeb(bodySource);
      const response = new Response(webBody, {
        status,
        statusText: res.statusMessage || '',
        headers: respHeaders,
      });
      if (!settled) {
        settled = true;
        resolve(response);
      }
    });

    req.once('error', (err) => {
      cleanupAbort();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (bodyBuf !== null) req.write(bodyBuf);
    req.end();
  });
}

const IS_WIN_PLATFORM = process.platform === 'win32';

export function assertNoSymlink(filePath, { expectDir = false } = {}) {
  const resolved = path.resolve(String(filePath || ''));
  const root = path.parse(resolved).root;
  const rel = path.relative(root, resolved);
  const parts = rel ? rel.split(path.sep).filter(Boolean) : [];
  let cur = root;
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) {
        // POSIX system ancestor symlinks (macOS /var -> /private/var, /tmp, /etc) are root-owned and cannot be forged by non-root users;
        // allow only non-leaf ancestor symlinks owned by uid=0; Windows (lstat uid===0) and leaf targets are always rejected.
        const trustedRootAncestor = !IS_WIN_PLATFORM && cur !== resolved && st.uid === 0;
        if (!trustedRootAncestor) {
          throw new Error(`Refusing symbolic link path: ${cur}`);
        }
        continue;
      }
      if (cur === resolved) {
        if (expectDir) {
          if (!st.isDirectory()) throw new Error(`Refusing non-directory path: ${cur}`);
        } else if (!st.isFile() || (typeof st.nlink === 'number' && st.nlink > 1)) {
          throw new Error(`Refusing unsafe non-regular or hardlinked target: ${cur}`);
        }
      }
    } catch (err) {
      if (err && err.code === 'ENOENT') break;
      throw err;
    }
  }
  return resolved;
}

export function atomicWriteFileExclusiveSync(filePath, content, mode = 0o600) {
  const resolved = assertNoSymlink(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  assertNoSymlink(dir, { expectDir: true });
  const tmp = path.join(
    dir,
    `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode, flag: 'wx' });
    assertNoSymlink(resolved);
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmp, resolved);
        break;
      } catch (err) {
        if (process.platform !== 'win32' || attempt >= 3 || !['EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) {
          throw err;
        }
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
        } catch {}
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

export async function atomicWriteFileExclusiveAsync(filePath, content, mode = 0o600) {
  const resolved = assertNoSymlink(filePath);
  const dir = path.dirname(resolved);
  await fs.promises.mkdir(dir, { recursive: true });
  assertNoSymlink(dir, { expectDir: true });
  const tmp = path.join(
    dir,
    `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  );
  try {
    await fs.promises.writeFile(tmp, content, { encoding: 'utf8', mode, flag: 'wx' });
    assertNoSymlink(resolved);
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.promises.rename(tmp, resolved);
        break;
      } catch (err) {
        if (process.platform !== 'win32' || attempt >= 3 || !['EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 15 * (attempt + 1)));
      }
    }
  } catch (err) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw err;
  }
}
