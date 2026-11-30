import { render } from 'preact';

import '@fontsource/outfit/latin-300.css';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-500.css';
import '@fontsource/outfit/latin-600.css';
import './styles.css';
import { App } from './App';
import { seedDemo } from './data';

const root = document.getElementById('app');
void seedDemo().then(() => {
  if (root) render(<App />, root);
});
