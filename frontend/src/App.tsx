import { useEffect, useState } from 'preact/hooks';

import { TabBar } from './components/TabBar';
import { activeTab } from './routes';

const TITLES: Record<string, string> = {
  '#/': 'Today',
  '#/map': 'Map',
  '#/cities': 'Cities',
  '#/alerts': 'Alerts',
};

export function App() {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const tab = activeTab(hash);
  return (
    <>
      <main class="screen">
        <h1>{TITLES[tab]}</h1>
        <p class="muted">Coming soon.</p>
      </main>
      <TabBar active={tab} />
    </>
  );
}
