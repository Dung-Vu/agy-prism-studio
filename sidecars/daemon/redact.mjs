// Sensitive credential, URL query-param, and user home-dir path redaction helpers (shared by daemon and tests)
import os from 'node:os';

export const SECRET_TOKEN_RE =
  /(sk-[A-Za-z0-9_\-]{6,}|AIza[A-Za-z0-9_\-]{12,}|xai-[A-Za-z0-9_\-]{8,}|(?:rk|pk|ak)-[A-Za-z0-9_\-]{8,}|AKIA[0-9A-Z]{16}|gsk_[A-Za-z0-9_\-]{12,}|hf_[A-Za-z0-9]{12,}|glpat-[A-Za-z0-9_\-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|(?:Bearer|Basic)\s+[A-Za-z0-9._\-+/=]{8,}|(?:x-api-key|api[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9._\-]{8,}["']?|eyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,})/gi;

export const URL_SECRET_QUERY_RE =
  /([?&](?:token|auth|signature|key|secret|csrf|_workstationAccessToken|_cloudshellAccessToken|api_key|apikey|access_token|client_secret|password|passwd|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=)[^&\s#"']+/gi;

const URL_FRAGMENT_RE = /#([^\s"'<>]*)/g;
const BOOTSTRAP_FRAG_PARAM_RE = /(^|&)t=[^&]+/gi;

const URL_USERINFO_RE = /((?:https?|wss?|ssh|git|socks5?):\/\/)[^/\s@]+@/gi;
const HOME_DIR_RE_CACHE = new Map();
const HOME_DIR_RE_CACHE_MAX = 16;

function escapeRegexChars(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getHomeDirRedactionRegex(rawHome) {
  const cached = HOME_DIR_RE_CACHE.get(rawHome);
  if (cached) return cached;
  const slashHome = rawHome.replace(/\\/g, '/');
  const backslashHome = rawHome.replace(/\//g, '\\');
  const escapedBackslashHome = backslashHome.replace(/\\/g, '\\\\');
  const variants = [...new Set([escapedBackslashHome, backslashHome, slashHome])].filter((v) => v.length >= 4);
  variants.sort((a, b) => b.length - a.length);
  const flags = process.platform === 'win32' ? 'gi' : 'g';
  const re = new RegExp(variants.map(escapeRegexChars).join('|'), flags);
  if (HOME_DIR_RE_CACHE.size >= HOME_DIR_RE_CACHE_MAX) {
    HOME_DIR_RE_CACHE.delete(HOME_DIR_RE_CACHE.keys().next().value);
  }
  HOME_DIR_RE_CACHE.set(rawHome, re);
  return re;
}

/**
 * Redact credentials in logs, paths, or error messages (URL userinfo, sensitive query params, and API keys/tokens).
 */
export function sanitizeSecretText(text) {
  return String(text || '')
    .replace(URL_USERINFO_RE, '$1***@')
    .replace(URL_SECRET_QUERY_RE, '$1<REDACTED>')
    .replace(URL_FRAGMENT_RE, (_, frag) => '#' + frag.replace(BOOTSTRAP_FRAG_PARAM_RE, '$1t=<REDACTED>'))
    .replace(SECRET_TOKEN_RE, '***REDACTED***');
}

/**
 * Redact local user home directory (os.homedir(), including forward/backslash/JSON-escaped forms) to <USER_HOME>.
 */
export function sanitizeHomeDirPaths(text, homeDir = os.homedir()) {
  const input = String(text || '');
  const rawHome = String(homeDir || '').replace(/[\\/]+$/, '');
  if (!input || rawHome.length < 4) return input;
  return input.replace(getHomeDirRedactionRegex(rawHome), '<USER_HOME>');
}

/**
 * Combined log-redaction pipeline: redact secret credentials first, then user home directory paths.
 */
export function sanitizeLogLine(text, homeDir = os.homedir()) {
  return sanitizeHomeDirPaths(sanitizeSecretText(text), homeDir);
}
