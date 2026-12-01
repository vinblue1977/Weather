import { render } from 'preact';

import '@fontsource/outfit/latin-300.css';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-500.css';
import '@fontsource/outfit/latin-600.css';
import './styles.css';
import { App } from './App';
import { seedDemo } from './data';
import { startPush } from './runtime';

const root = document.getElementById('app');
// Always render, even if the demo seed fails to load.
const show = () => {
  if (root) render(<App />, root);
};
seedDemo().then(show, show);
startPush();
