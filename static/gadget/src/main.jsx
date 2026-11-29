import React from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import App from './App.jsx';
import './App.css';

/*
 * Entry point of the Custom UI gadget.
 *
 * `view.theme.enable()` asks Jira to set the `data-color-mode` attribute
 * ("light" or "dark") on <html> to match the user's Jira theme. App.css reads
 * that attribute. If it fails (for example when the page is opened outside Jira
 * in the Vite dev server) the CSS falls back to the `prefers-color-scheme` media
 * query, so the gadget is still readable.
 */
const start = async () => {
  try {
    await view.theme.enable();
  } catch (err) {
    console.warn('Could not enable the Jira theme, using the browser colour scheme.', err);
  }
  createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
};

start();
