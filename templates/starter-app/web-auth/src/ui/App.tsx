// The shell of the app with sign-in (profile web-auth): demo mode without a backend, the sign-in form when signed out, the lists when signed in.
// The only place that follows the session. The logic lives in ../core; the connection in ./backend.ts.
import type { Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'preact/hooks';
import { isPaidReturn } from '../core/payments.ts';
import { AUTH_TEXTS } from './auth-texts.ts';
import { CONFIG, getClient } from './backend.ts';
import { DemoMode } from './DemoMode.tsx';
import { Lists } from './Lists.tsx';
import { PayButton } from './PayButton.tsx';
import { SignIn } from './SignIn.tsx';
import './demo.css';
import { TEXTS, pickLang } from './texts.ts';

const lang = pickLang(navigator.languages ?? [navigator.language]);
const t = { ...TEXTS[lang], ...AUTH_TEXTS[lang] };

function Account() {
  const client = getClient()!;
  const [session, setSession] = useState<Session | null | undefined>(undefined); // undefined = not known yet
  useEffect(() => {
    let live = true;
    client.auth.getSession().then(({ data }) => { if (live) setSession(data.session); }).catch(() => { if (live) setSession(null); });
    const { data } = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => { live = false; data.subscription.unsubscribe(); };
  }, [client]);

  if (session === undefined) return <p>{t.loading}</p>;
  if (session === null) return <SignIn t={t} client={client} />;
  return (
    <>
      <p><small>{t.signedInAs}: {session.user.email ?? ''} <button type="button" onClick={() => void client.auth.signOut()}>{t.signOut}</button></small></p>
      <Lists t={t} client={client} me={{ id: session.user.id, email: session.user.email ?? '' }} />
    </>
  );
}

export function App() {
  const [thanks, setThanks] = useState(() => isPaidReturn(location.search)); // Stripe sent the person back with ?paid=1
  return (
    <main>
      <h1>{t.title}</h1>
      {thanks && <div class="thanks-box" role="status"><p><strong>{t.thanks}</strong></p><p>{t.thanksHint}</p><button type="button" onClick={() => setThanks(false)}>{t.dismiss}</button></div>}
      {CONFIG.ok ? <Account /> : <DemoMode t={t} reason={CONFIG.reason} />}
      <PayButton label={t.pay} />
    </main>
  );
}
