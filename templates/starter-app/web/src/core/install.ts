// "Put the app on your home screen" hint (T48e). Pure: the UI passes in what the browser says, tests pass plain values.
import { keyOf } from './storage.ts';

export type Platform = 'ios' | 'ios-chrome' | 'android';

export const DISMISS_KEY = keyOf('installHint.dismissed');

/** Edge, Opera and DuckDuckGo on an iPhone also carry the "Version/" of Safari, but have their own menus. */
const IPHONE_OTHERS = /EdgiOS|OPT\/|DuckDuckGo|Ddg\//;

/** Phones only: iPhone/iPod in Safari itself or in Chrome (other browsers and in-app views have other menus), or an Android phone ("Mobile": tablets leave it out). Anything else = null. */
export function phonePlatform(userAgent: string): Platform | null {
  if (/iPhone|iPod/.test(userAgent) && /CriOS\//.test(userAgent)) return 'ios-chrome';
  if (/iPhone|iPod/.test(userAgent)) return /Version\/[\d.]+.*Safari\//.test(userAgent) && !IPHONE_OTHERS.test(userAgent) ? 'ios' : null;
  return /Android/.test(userAgent) && /Mobile/.test(userAgent) ? 'android' : null;
}

/** What to show: nothing, the two iPhone sentences, or the Android button (only once the browser has offered installation). */
export function installHint(input: { userAgent: string; standalone: boolean; dismissed: boolean; canPrompt: boolean }): Platform | null {
  if (input.standalone || input.dismissed) return null;
  const platform = phonePlatform(input.userAgent);
  return platform === 'android' && !input.canPrompt ? null : platform;
}

/** Takes over the browser's own install offer only when the hint will show its button instead; elsewhere (computer, tablet, closed hint) the browser's offer stays. */
export function onInstallOffer(event: { preventDefault(): void }, input: { userAgent: string; standalone: boolean; dismissed: boolean }): boolean {
  if (installHint({ ...input, canPrompt: true }) !== 'android') return false;
  event.preventDefault();
  return true;
}

type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/** The store comes as a function: in some privacy modes even reading `localStorage` throws. */
export function wasDismissed(store: () => Store): boolean {
  try { return store().getItem(DISMISS_KEY) === '1'; } catch { return false; }
}

export function rememberDismissed(store: () => Store): void {
  try { store().setItem(DISMISS_KEY, '1'); } catch { /* not remembered: the hint comes back next time */ }
}
