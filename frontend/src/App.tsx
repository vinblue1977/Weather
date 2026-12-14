import { useEffect, useRef } from 'preact/hooks';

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
  // Not on first load (a deep link or reload keeps the browser's own position). Back also lands at the top: a hash router cannot
  // tell Back from a tab tap (both fire popstate and hashchange), so it is not told apart.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else window.scrollTo(0, 0);
  }, [path]);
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
