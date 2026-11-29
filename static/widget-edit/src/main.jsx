import React from 'react';
import { createRoot } from 'react-dom/client';
import { view } from '@forge/bridge';
import './App.css';

/*
 * Edit view of the Focus Guard dashboard widget.
 *
 * Focus Guard has no settings, so this view only shows a short note. The
 * Save / Cancel buttons are rendered by Jira itself around this iframe, so
 * the app does not need any code to close the editor.
 */
const App = () => (
  <main className="edit">
    <h2>Focus Guard</h2>
    <p>
      Focus Guard has no settings to configure. The widget always shows your
      current week's fragmentation score.
    </p>
    <p className="hint">Select Save to finish.</p>
  </main>
);

const start = async () => {
  try {
    // Match the Jira light/dark theme (same call as the main widget view).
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
