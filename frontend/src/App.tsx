import { TabBar } from './components/TabBar';
import { useHash } from './hooks';
import { activeTab, screenFor } from './routes';
import { AddCity } from './screens/AddCity';
import { Cities } from './screens/Cities';
import { Placeholder } from './screens/Placeholder';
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
        {screen === 'map' && <Placeholder title="Map" />}
        {screen === 'alerts' && <Placeholder title="Alerts" />}
        {screen === 'settings' && <Placeholder title="Settings" back="#/" />}
      </main>
      {screen !== 'add' && <TabBar active={activeTab(hash)} />}
    </>
  );
}
