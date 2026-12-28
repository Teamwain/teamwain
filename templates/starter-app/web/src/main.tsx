import { render } from 'preact';
import { App } from './ui/App.tsx';
import { ErrorGate } from './ui/ErrorGate.tsx';
import { FeedbackButton } from './ui/FeedbackButton.tsx';
import { InstallHint } from './ui/InstallHint.tsx';
import './ui/style.css';

render(<><InstallHint /><ErrorGate><App /></ErrorGate><FeedbackButton /></>, document.getElementById('app')!);

// Offline support: register the service worker in the production build only (in dev it would cache stale files).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => { /* the app works without it, just not offline */ });
}
