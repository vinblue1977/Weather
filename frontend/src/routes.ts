export const TABS = [
  { href: '#/', label: 'Today' },
  { href: '#/map', label: 'Map' },
  { href: '#/cities', label: 'Cities' },
  { href: '#/alerts', label: 'Alerts' },
] as const;

/** The tab a location hash belongs to; unknown hashes fall back to Today. */
export function activeTab(hash: string): (typeof TABS)[number]['href'] {
  const found = TABS.find((t) => t.href !== '#/' && hash === t.href || hash.startsWith(`${t.href}/`) || hash.startsWith(`${t.href}?`));
  return found ? found.href : '#/';
}
