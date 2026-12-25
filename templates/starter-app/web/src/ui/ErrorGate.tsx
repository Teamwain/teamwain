// Catches errors the app does not handle (window errors, unhandled promise rejections, errors while drawing) and shows a human message with a "Report the error" button.
// The button opens a prefilled GitHub issue form; nothing is sent by the app itself. All the text work lives in ../core/error-report.ts.
import type { ComponentChildren } from 'preact';
import { useEffect, useErrorBoundary, useState } from 'preact/hooks';
import { buildReport, cleanRepo, repoFromPagesUrl, reportUrl } from '../core/error-report.ts';
import { APP_VERSION, REPORT_REPO } from './config.ts';
import { TEXTS, pickLang } from './texts.ts';
import './tokens.ts'; // applies design/tokens.json as CSS variables before anything is drawn (T19b)

const t = TEXTS[pickLang(navigator.languages ?? [navigator.language])];

export function ErrorGate({ children }: { children: ComponentChildren }) {
  const [caught, setCaught] = useState<unknown>(undefined);
  const [failed, setFailed] = useState(false); // `caught` can legitimately be undefined (a rejection without reason), so a flag says "something happened"
  const show = (e: unknown) => { setCaught((prev: unknown) => (failed ? prev : e)); setFailed(true); };
  const [renderError] = useErrorBoundary((e) => show(e));

  useEffect(() => {
    const onError = (ev: ErrorEvent) => show(ev.error ?? ev.message);
    const onRejection = (ev: PromiseRejectionEvent) => show(ev.reason);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => { window.removeEventListener('error', onError); window.removeEventListener('unhandledrejection', onRejection); };
  }, [failed]);

  if (!failed) return <>{children}</>;
  const report = buildReport({ error: caught, url: location.href, version: APP_VERSION });
  const repo = cleanRepo(REPORT_REPO) || repoFromPagesUrl(location.hostname, location.pathname);
  const link = reportUrl(repo, report);
  return (
    <>
      {/* After a drawing error the app below cannot be shown again; other errors leave it usable. */}
      {renderError === undefined && children}
      <aside role="alert" class="error-box">
        <strong>{t.errorTitle}</strong>
        <p>{link ? t.errorHint : t.reportMissing}</p>
        {link && <a class="error-report" href={link} target="_blank" rel="noopener noreferrer">{t.report}</a>}
        {renderError === undefined
          ? <button type="button" onClick={() => { setFailed(false); setCaught(undefined); }}>{t.dismiss}</button>
          : <button type="button" onClick={() => location.reload()}>{t.reload}</button>}
      </aside>
    </>
  );
}
