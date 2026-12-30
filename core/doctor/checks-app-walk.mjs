// core/doctor/checks-app-walk.mjs — T196 (#1402): the weekly walk through the live app (`app.walk: true`). Pure, offline. Says when it is switched on and still does not walk (and why), and when it was
// switched off but its workflow stayed: `teamwain sync` never deletes a file. Without the setting and without the file: silence.
import { WALK_WORKFLOWS, walkState } from '#core/init/app-walk.mjs';
import { info, warn } from './finding.mjs';
import { withoutComments } from './yaml-lite.mjs';

const TEXTS = Object.freeze({
  'no-pages': {
    cs: 'Týdenní obchůzka appky je zapnutá (app.walk), ale neběží: umí jen appku na GitHub Pages (adapters.deploy: pages).',
    en: 'The weekly walk through the app is on (app.walk) but does not run: it only works for an app on GitHub Pages (adapters.deploy: pages).',
    de: 'Der wöchentliche Rundgang durch die App ist eingeschaltet (app.walk), läuft aber nicht: Er kann nur eine App auf GitHub Pages (adapters.deploy: pages).',
  },
  'no-hourly': {
    cs: 'Týdenní obchůzka appky je zapnutá (app.walk), ale neběží: její nálezy čte hodinová úloha (ai.mode: chat-task) a ta v tomto projektu není.',
    en: 'The weekly walk through the app is on (app.walk) but does not run: the hourly task (ai.mode: chat-task) reads its findings and this project has none.',
    de: 'Der wöchentliche Rundgang durch die App ist eingeschaltet (app.walk), läuft aber nicht: Seine Funde liest die stündliche Aufgabe (ai.mode: chat-task), und dieses Projekt hat keine.',
  },
  'no-web': {
    cs: 'Týdenní obchůzka appky je zapnutá (app.walk), ale nic neprojde: projekt není webová appka.',
    en: 'The weekly walk through the app is on (app.walk) but walks through nothing: the project is not a web app.',
    de: 'Der wöchentliche Rundgang durch die App ist eingeschaltet (app.walk), geht aber durch nichts: Das Projekt ist keine Web-App.',
  },
  signin: {
    cs: 'Týdenní obchůzka se nikdy nepřihlašuje, takže appku za přihlášením neprojde. Chyby v ní nenajde; app.walk můžete vypnout.',
    en: 'The weekly walk never signs in, so it does not go through an app behind a sign-in. It finds no errors there; you can switch app.walk off.',
    de: 'Der wöchentliche Rundgang meldet sich nie an und geht deshalb nicht durch eine App hinter einer Anmeldung. Fehler darin findet er nicht; Sie können app.walk ausschalten.',
  },
  stale: {
    cs: 'Týdenní obchůzka appky je vypnutá, ale její soubor .github/workflows/app-walk.yml zůstal a jednou týdně se spustí naprázdno. Můžete ho smazat.',
    en: 'The weekly walk through the app is off, but its file .github/workflows/app-walk.yml stayed and starts once a week for nothing. You can delete it.',
    de: 'Der wöchentliche Rundgang durch die App ist aus, aber seine Datei .github/workflows/app-walk.yml ist geblieben und startet einmal pro Woche umsonst. Sie können sie löschen.',
  },
});

export function checkAppWalk(facts) {
  const { config, manifest, workflows, lang } = facts;
  const text = (id) => TEXTS[id][lang] ?? TEXTS[id].en;
  const state = walkState(config);
  if (state === 'on') return [];
  if (state !== 'off') return [(state === 'signin' ? info : warn)('app-walk', text(state))];
  // only a file that runs our task is ours: a file of the project with the same name must not be called safe to delete
  const [file] = WALK_WORKFLOWS;
  const own = new Set(manifest?.own ?? []);
  return !own.has(`.github/workflows/${file}`) && /^\s*task: app-walk\s*$/m.test(withoutComments(workflows?.[file] ?? '')) ? [warn('app-walk-stale', text('stale'))] : [];
}
