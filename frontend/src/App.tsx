import { TabBar } from './components/TabBar';
import { useHash } from './hooks';
import { activeTab, screenFor } from './routes';
import { AddCity } from './screens/AddCity';
import { Alerts } from './screens/Alerts';
import { Settings } from './screens/Settings';
import { Cities } from './screens/Cities';
import { MapScreen } from './screens/MapScreen';
import { Today } from './screens/Today';

export function App() {
  const hash = useHash();
  const screen = screenFor(hash);
  return (
    <>
      <main class="screen">
        {screen === 'today' && <Today />}
        {screen === 'cities' && <Cities />}
        {screen === 'add' && <AddCity />}
        {screen === 'map' && <MapScreen />}
        {screen === 'alerts' && <Alerts />}
        {screen === 'settings' && <Settings />}
      </main>
      {screen !== 'add' && <TabBar active={activeTab(hash)} />}
    </>
  );
}
