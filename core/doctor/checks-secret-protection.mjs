// core/doctor/checks-secret-protection.mjs — `teamwain doctor --online`: GitHub secret scanning + push protection of a PUBLIC repository (T12a, issue #265). READ-ONLY (GET).
// A public repository with the protection off = warning (an API key pasted into the code would be published). A private repository is not judged (the protection is a paid feature there).
// GitHub shows `security_and_analysis` only to admins: an absent block is a warning "could not tell", never a silent pass.
import { isTakenOver } from '#core/config/takeover.mjs';
import { protectionState, PROTECTION_SETTINGS, securityUrl } from '#core/setup/steps/secret-protection.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

/** Names of the settings that are not `enabled` (for the message). */
const offSettings = (data) => PROTECTION_SETTINGS.filter((k) => data?.security_and_analysis?.[k]?.status !== 'enabled');

export async function checkSecretProtectionOnline(gh, facts) {
  const t = trOf(facts);
  const repo = facts.config.project.repo;
  const url = securityUrl(repo);
  let data;
  try { data = await gh.call('GET', `/repos/${repo}`); } catch (e) { return [warn('secret-protection', t('doctor.secretProtection.unreadable', { repo, status: e?.status ?? String(e?.message ?? e).slice(0, 60), url }))]; }
  if (data?.private !== false) return []; // private (or not answered): not judged here
  const state = protectionState(data);
  if (state === 'on') return [];
  if (state === 'off') return [warn('secret-protection', t(isTakenOver(facts.config) ? 'doctor.secretProtection.offByHand' : 'doctor.secretProtection.off', { repo, what: offSettings(data).join(', '), url }))];
  return [warn('secret-protection', t('doctor.secretProtection.unreadable', { repo, status: 'no security_and_analysis', url }))];
}
