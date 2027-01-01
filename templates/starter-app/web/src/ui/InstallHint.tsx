// Small closable "put the app on your home screen" hint (T48e): phones only, never in the app started from the home screen. The rules live in ../core/install.ts.
import { useEffect, useState } from 'preact/hooks';
import { installHint, onInstallOffer, rememberDismissed, wasDismissed } from '../core/install.ts';
import { installTexts } from './install-texts.ts';

const t = installTexts(navigator.languages ?? [navigator.language]);
const store = () => localStorage;

type InstallPrompt = Event & { prompt(): Promise<unknown> };
let offered: InstallPrompt | null = null;
let notify = () => {};
let closed = false; // closed in this visit: holds even when the store cannot remember it
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
// Listened for at load time: Android Chrome may fire this before the component is on the page.
window.addEventListener('beforeinstallprompt', (e) => {
  if (!onInstallOffer(e, { userAgent: navigator.userAgent, standalone: isStandalone(), dismissed: closed || wasDismissed(store) })) return;
  offered = e as InstallPrompt;
  notify();
});
window.addEventListener('appinstalled', () => { offered = null; notify(); });

export function InstallHint() {
  const [, setTick] = useState(0);
  const [dismissed, setDismissed] = useState(() => wasDismissed(store));
  useEffect(() => { notify = () => setTick((n) => n + 1); notify(); return () => { notify = () => {}; }; }, []);
  const platform = installHint({ userAgent: navigator.userAgent, standalone: isStandalone(), dismissed, canPrompt: offered !== null });
  if (platform === null) return null;
  const close = () => { closed = true; rememberDismissed(store); setDismissed(true); };
  const install = () => { const p = offered; offered = null; notify(); void p?.prompt().catch(() => {}); }; // the offer works only once

  return (
    <aside class="install-hint">
      <p><strong>{t.title}</strong></p>
      {platform !== 'android' ? <><p>{t.iosFirst}</p><p>{platform === 'ios' ? t.iosShare : t.chromeShare}</p><p>{t.iosAdd}</p></> : <button type="button" onClick={install}>{t.button}</button>}
      <button type="button" onClick={close}>{t.close}</button>
    </aside>
  );
}
