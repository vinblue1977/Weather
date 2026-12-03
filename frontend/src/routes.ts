export const TABS = [
  { href: '#/', label: 'Today' },
  { href: '#/map', label: 'Map' },
  { href: '#/cities', label: 'Cities' },
  { href: '#/alerts', label: 'Alerts' },
] as const;

export type Screen = 'today' | 'map' | 'cities' | 'add' | 'alerts';

const SCREENS: Record<string, Screen> = {
  '#/': 'today',
  '#/map': 'map',
  '#/cities': 'cities',
  '#/cities/add': 'add',
  '#/alerts': 'alerts',
};

/** The path part of a hash, without any `?query`. */
function pathOf(hash: string): string {
  const h = hash.split('?')[0] ?? '';
  // Push notifications open `/#alerts` (backend/alerts/message.py); the app's own links are `#/alerts`.
  if (h === '#alerts') return '#/alerts';
  // Settings moved into the Alerts tab; old `#/settings` links land there.
  if (h === '#/settings') return '#/alerts';
  return h === '' || h === '#' ? '#/' : h.length > 2 && h.endsWith('/') ? h.slice(0, -1) : h;
}

/** Which screen a location hash shows. Whole-path match only, so `#/mapping` is not Map. */
export function screenFor(hash: string): Screen {
  const path = pathOf(hash);
  return Object.hasOwn(SCREENS, path) ? (SCREENS[path] ?? 'today') : 'today';
}

/** The tab a location hash belongs to; unknown hashes fall back to Today. */
export function activeTab(hash: string): (typeof TABS)[number]['href'] {
  const path = pathOf(hash);
  const found = TABS.find((t) => t.href !== '#/' && (path === t.href || path.startsWith(`${t.href}/`)));
  return found ? found.href : '#/';
}
