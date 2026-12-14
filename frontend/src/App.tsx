import { useEffect } from 'preact/hooks';

import { TabBar } from './components/TabBar';
import { useHash } from './hooks';
import { activeTab, screenFor } from './routes';
import { AddCity } from './screens/AddCity';
import { Alerts } from './screens/Alerts';
import { Cities } from './screens/Cities';
import { MapScreen } from './screens/MapScreen';
import { Today } from './screens/Today';

export function App() {
  const hash = useHash();
  const screen = screenFor(hash);
  // A new screen opens at the top, not where the last one was scrolled to.
  const path = hash.split('?')[0];
  useEffect(() => window.scrollTo(0, 0), [path]);
  return (
    <>
      <main class="screen">
        {screen === 'today' && <Today />}
        {screen === 'cities' && <Cities />}
        {screen === 'add' && <AddCity />}
        {screen === 'map' && <MapScreen />}
        {screen === 'alerts' && <Alerts />}
      </main>
      {screen !== 'add' && <TabBar active={activeTab(hash)} />}
    </>
  );
}
