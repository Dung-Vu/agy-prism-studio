// Sensitive credential, URL query-param, and user home-dir path redaction helpers (shared by daemon and tests)
import os from 'node:os';

export const SECRET_TOKEN_RE =
  /(sk-[A-Za-z0-9_\-]{6,}|AIza[A-Za-z0-9_\-]{12,}|xai-[A-Za-z0-9_\-]{8,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|Bearer\s+[A-Za-z0-9._\-]{8,})/gi;

export const URL_SECRET_QUERY_RE = /([?&](?:token|auth|signature|key|secret)=)[^&\s#"']+/gi;

function escapeRegexChars(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Redact credentials in logs, paths, or error messages (URL userinfo, sensitive query params, and API keys/tokens).
 */
export function sanitizeSecretText(text) {
  return String(text || '')
    .replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@/gi, 'https://***@')
    .replace(URL_SECRET_QUERY_RE, '$1<REDACTED>')
    .replace(SECRET_TOKEN_RE, '***REDACTED***');
}

/**
 * Redact local user home directory (os.homedir(), including forward/backslash/JSON-escaped forms) to <USER_HOME>.
 */
export function sanitizeHomeDirPaths(text, homeDir = os.homedir()) {
  const input = String(text || '');
  const rawHome = String(homeDir || '').replace(/[\\/]+$/, '');
  if (!input || rawHome.length < 4) return input;
  const slashHome = rawHome.replace(/\\/g, '/');
  const backslashHome = rawHome.replace(/\//g, '\\');
  const escapedBackslashHome = backslashHome.replace(/\\/g, '\\\\');
  const variants = [...new Set([escapedBackslashHome, backslashHome, slashHome])].filter((v) => v.length >= 4);
  variants.sort((a, b) => b.length - a.length);
  const flags = process.platform === 'win32' ? 'gi' : 'g';
  const re = new RegExp(variants.map(escapeRegexChars).join('|'), flags);
  return input.replace(re, '<USER_HOME>');
}

/**
 * Combined log-redaction pipeline: redact secret credentials first, then user home directory paths.
 */
export function sanitizeLogLine(text, homeDir = os.homedir()) {
  return sanitizeHomeDirPaths(sanitizeSecretText(text), homeDir);
}
