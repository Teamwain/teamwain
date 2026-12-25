// core/doctor/checks-mobile.mjs: the release of a mobile version (config key `mobile.release`, T95c2, #924): offline settings checks. No key = no finding. Names of settings only, never a value.
import { answersByReply, isReleaseOn, releaseSettings, settingsProblems } from '#core/mobile/settings.mjs';
import { MOBILE_RELEASE_WORKFLOWS, MOBILE_REPLY_WORKFLOWS, MOBILE_TRIAL_WORKFLOWS } from '#core/init/workflows.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** Installed workflows the present settings do not use (the way of approving changed, or the release was switched off): `teamwain sync` never deletes them. */
function staleFiles({ config, workflows }) {
  const used = !isReleaseOn(config) ? [] : [...(answersByReply(config) ? MOBILE_REPLY_WORKFLOWS : MOBILE_RELEASE_WORKFLOWS), ...MOBILE_TRIAL_WORKFLOWS];
  return [...MOBILE_RELEASE_WORKFLOWS, ...MOBILE_REPLY_WORKFLOWS, ...MOBILE_TRIAL_WORKFLOWS].filter((f) => f in (workflows ?? {}) && !used.includes(f));
}

export function checkMobileRelease(facts) {
  const { config } = facts;
  const t = trOf(facts);
  const stale = staleFiles(facts).map((f) => `.github/workflows/${f}`);
  const old = stale.length ? [warn('mobile-release-stale', t('doctor.mobile.stale', { files: stale.join(', ') }))] : [];
  if (!config?.mobile?.release) return old;
  if (!isReleaseOn(config)) return [...old, info('mobile-release-off', t('doctor.mobile.off'))];
  const settings = releaseSettings(config);
  return [
    ...old,
    ...settingsProblems(settings).map((code) => error(`mobile-release-${code}`, t('doctor.mobile.setup', { what: t(`mobile.setup.${code}`) }))),
    ...(answersByReply(config) ? [info('mobile-release-reply', t('doctor.mobile.reply'))] : [warn('mobile-release-receiver', t('doctor.mobile.receiver'))]),
    ...settings.platforms.filter((p) => settings.service.checks[p]?.name && !settings.service.checks[p].delivery).map((p) => warn('mobile-release-delivery', t('doctor.mobile.delivery', { platform: t(`mobile.name.${p}`) }))),
    info('mobile-release-start', t('doctor.mobile.notProven')),
  ];
}
