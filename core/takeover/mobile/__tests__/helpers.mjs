// T95f1 (#923): invented recipes for the tests; no real project. A secret is put together at run time, so the source holds none.
import { takeoverMobile } from '../index.mjs';

export const NOW = new Date('2026-12-23T12:00:00Z');
export const look = (texts, now = NOW) => takeoverMobile({ files: Object.keys(texts), read: (p) => texts[p], size: (p) => texts[p]?.length, now });
export const codemagic = (text) => look({ 'codemagic.yaml': text });
export const codes = (r, certain) => r.warnings.filter((w) => certain === undefined || w.certain === certain).map((w) => w.code);
export const asked = (r) => r.questions.map((q) => q.code);
export const secret = (seed) => `${seed}Qw7Er2Ty9Ui4Op1As8Df3Gh6Jk5`;

/** The usual shape: one workflow builds both phones on the tag `v*`. */
export const usual = ({ events = '[tag]', tags = '"v*"', play = '', apple = '', environment = '', scripts = '', machine = 'mac_mini_m2', flutter = '3.50.3', xcode = '"27.2"', extra = '' } = {}) => `
workflows:
  release:
    name: Release both
    instance_type: ${machine}
    triggering:
      events: ${events}
      tag_patterns:
        - pattern: ${tags}
          include: true
    environment:
      flutter: ${flutter}
      xcode: ${xcode}
      groups: [store_keys, signing]
      vars:
        PACKAGE_NAME: com.example.app
${environment}    scripts:
      - flutter test
      - name: Android
        script: flutter build appbundle --build-number=$(google-play get-latest-build-number --package-name "$PACKAGE_NAME")
      - name: iPhone
        script: |
          flutter build ipa --release
${scripts}    publishing:
      email: { recipients: [a@example.com] }
      google_play:
        credentials: $PLAY_JSON
        track: internal
        submit_as_draft: true
${play}      app_store_connect:
        api_key: $APPLE_KEY
        submit_to_testflight: false
${apple}${extra}`;

export const EAS = {
  cli: { appVersionSource: 'remote' },
  build: {
    base: { env: { API_URL: 'https://example.com' }, ios: { image: 'macos-sequoia-15.6-xcode-26.0' }, android: { image: 'latest' } },
    production: { extends: 'base', environment: 'production', env: { STAGE: 'prod' } },
    preview: { distribution: 'internal' },
  },
  submit: { production: { android: { track: 'production', releaseStatus: 'completed' }, ios: { ascAppId: '1' } } },
};

export const FASTFILE = `# upload_to_app_store(submit_for_review: true)
default_platform(:ios)
platform :ios do
  private_lane :build do
    build_app(scheme: "App")
  end
  desc "To the testers"
  lane :beta do
    run_tests
    increment_build_number(build_number: latest_testflight_build_number + 1)
    build
    upload_to_testflight(
      api_key_path: ENV["APPLE_KEY_PATH"]
    )
  end
  lane :release do
    build
    deliver(submit_for_review: true, force: true)
  end
end
platform :android do
  lane :beta do
    gradle(task: "bundleRelease")
    upload_to_play_store(track: "internal", release_status: "draft")
  end
  lane :release do |options|
    upload_to_play_store(track: options[:track])
  end
end
`;

/** Work of this process since the call, in ms. Not wall time: that also counts what else a busy test server does. Each test file runs in a process of its own. */
export function workClock() {
  const from = process.cpuUsage();
  return () => { const { user, system } = process.cpuUsage(from); return (user + system) / 1000; };
}
