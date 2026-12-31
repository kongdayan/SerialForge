export function isWorkbenchPath(pathname: string): boolean {
  return /(?:^|\/)(?:app|workbench)(?:\/(?:index\.html)?)?$/i.test(pathname);
}

export function getSiteRootPath(pathname: string): string {
  let clean = pathname || '/';
  clean = clean.replace(/\/(?:app|workbench)(?:\/(?:index\.html)?)?$/i, '/');
  clean = clean.replace(/\/index\.html$/i, '/');
  if (!clean.startsWith('/')) clean = '/' + clean;
  if (!clean.endsWith('/')) clean += '/';
  return clean;
}

export function getLandingPath(loc: Pick<Location, 'pathname'> = window.location): string {
  return getSiteRootPath(loc.pathname);
}

export function getWorkbenchPath(
  loc: Pick<Location, 'pathname'> = window.location,
  query?: Record<string, string | undefined>,
): string {
  const base = `${getSiteRootPath(loc.pathname)}app/`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v) params.set(k, v);
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

export function siteOfflineBundleHref(
  loc: Pick<Location, 'pathname' | 'protocol' | 'href'> = window.location,
): string {
  if (loc.protocol === 'file:') return loc.href;
  if (import.meta.env.DEV) {
    return `${getSiteRootPath(loc.pathname)}dist/serialforge-offline.html`;
  }
  return isWorkbenchPath(loc.pathname)
    ? `${getSiteRootPath(loc.pathname)}serialforge-offline.html`
    : './serialforge-offline.html';
}

export function siteCoiServiceWorkerPath(
  loc: Pick<Location, 'pathname'> = window.location,
): string {
  return isWorkbenchPath(loc.pathname)
    ? `${getSiteRootPath(loc.pathname)}coi-serviceworker.js`
    : './coi-serviceworker.js';
}

export function siteTailcatAssetBaseUrl(
  loc: Pick<Location, 'pathname' | 'origin' | 'href'> = window.location,
): string {
  if (isWorkbenchPath(loc.pathname)) {
    return new URL(`${getSiteRootPath(loc.pathname)}tailcat/`, loc.origin).href;
  }
  return new URL('./tailcat/', loc.href).href;
}

export function isPlainLeftClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
