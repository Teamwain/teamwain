// Sign-in by e-mail link (magic link): the person types the e-mail, Supabase sends a link, opening it signs them in. No password is stored anywhere in the app.
import type { SupabaseClient } from '@supabase/supabase-js';
import { useState } from 'preact/hooks';
import { authMessage, cleanEmail, emailRedirect } from '../core/auth.ts';

type T = Record<string, string | ((n: number) => string)>;

export function SignIn({ t, client }: { t: T; client: SupabaseClient }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [problem, setProblem] = useState<string | null>(null);

  const send = async (e: Event) => {
    e.preventDefault();
    const clean = cleanEmail(email);
    if (clean === '') { setProblem('badEmail'); return; }
    setProblem(null); setState('sending');
    try {
      const { error } = await client.auth.signInWithOtp({ email: clean, options: { emailRedirectTo: emailRedirect(location.href) || undefined } });
      if (error) { setProblem(authMessage(error)); setState('idle'); } else setState('sent');
    } catch (err) { setProblem(authMessage(err)); setState('idle'); }
  };

  return (
    <section>
      <h2>{t.signInTitle as string}</h2>
      <p>{t.signInHint as string}</p>
      <form onSubmit={send}>
        <input type="email" value={email} autocomplete="email" placeholder={t.email as string} aria-label={t.email as string} onInput={(e) => setEmail(e.currentTarget.value)} />
        <button type="submit" disabled={state === 'sending'}>{(state === 'sending' ? t.sending : t.sendLink) as string}</button>
      </form>
      {problem && <p role="alert">{t[problem] as string}</p>}
      {state === 'sent' && <p role="status">{t.checkInbox as string}</p>}
    </section>
  );
}
