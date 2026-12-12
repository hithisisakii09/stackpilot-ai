/**
 * Single source of truth for the public static site origin.
 * Updating to a custom domain later requires changing only SITE_ORIGIN here.
 */
export const SITE_ORIGIN = 'https://stackpilotai.app';

export function canonicalUrl(route = '/') {
  const raw = String(route || '/').trim();
  let pathname = raw;
  if (/^https?:\/\//i.test(raw)) {
    try { pathname = new URL(raw).pathname; } catch { pathname = '/'; }
  } else {
    pathname = raw.split(/[?#]/, 1)[0] || '/';
  }
  const normalized = `/${pathname.replace(/^\/+|\/+$/g, '')}`.replace(/^\/$/, '/');
  return `${SITE_ORIGIN}${normalized === '/' ? '/' : `${normalized}/`}`;
}
