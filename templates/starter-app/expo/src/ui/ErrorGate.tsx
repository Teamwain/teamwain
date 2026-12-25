// Catches errors the app does not handle (errors while drawing, uncaught errors, unhandled promise rejections where the runtime reports them) and shows a human message with a "Report the error" button.
// The button opens a prefilled GitHub issue form; nothing is sent by the app itself. All the text work lives in ../core/error-report.ts.
import { Component, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { buildReport, cleanRepo, reportUrl } from '../core/error-report';
import { APP_VERSION, REPORT_REPO } from './config';
import { TEXTS, pickLang } from './texts';
import { font, theme } from './theme';

const t = TEXTS[pickLang([Intl.DateTimeFormat().resolvedOptions().locale])];
type Caught = { error: unknown };

function Message({ error, onClose }: { error: unknown; onClose?: () => void }) {
  const report = buildReport({ error, version: APP_VERSION });
  const link = reportUrl(cleanRepo(REPORT_REPO), report);
  return (
    <View style={styles.box} accessibilityRole="alert">
      <Text style={styles.title}>{t.errorTitle}</Text>
      <Text style={styles.text}>{link ? t.errorHint : t.reportMissing}</Text>
      <View style={styles.row}>
        {link ? <Pressable style={styles.button} onPress={() => { Linking.openURL(link).catch(() => { /* no browser: nothing to do */ }); }} accessibilityRole="button"><Text style={styles.buttonText}>{t.report}</Text></Pressable> : null}
        {onClose ? <Pressable onPress={onClose} accessibilityRole="button"><Text style={styles.close}>{t.dismiss}</Text></Pressable> : null}
      </View>
    </View>
  );
}

/** Errors thrown while drawing: React only reports them to a class component. The app below is not shown again (it would throw again). */
class Boundary extends Component<{ children: ReactNode }, { caught: Caught | null }> {
  state: { caught: Caught | null } = { caught: null };
  static getDerivedStateFromError(error: unknown) { return { caught: { error } }; }
  render() { return this.state.caught ? <Message error={this.state.caught.error} /> : this.props.children; }
}

export function ErrorGate({ children }: { children: ReactNode }) {
  const [caught, setCaught] = useState<Caught | null>(null);
  const seen = useRef(false); // the first error is reported; follow-up errors are usually its consequence
  useEffect(() => {
    // Uncaught JavaScript errors: the default handler (red screen in development, a crash in production) still runs afterwards.
    const utils = (globalThis as { ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void } }).ErrorUtils;
    const previous = utils?.getGlobalHandler();
    utils?.setGlobalHandler((e, fatal) => { if (!seen.current) { seen.current = true; setCaught({ error: e }); } previous?.(e, fatal); });
    return () => { if (previous) utils?.setGlobalHandler(previous); };
  }, []);
  return (
    <>
      <Boundary>{children}</Boundary>
      {caught ? <Message error={caught.error} onClose={() => { seen.current = false; setCaught(null); }} /> : null}
    </>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  box: { margin: space.lg, padding: space.md, borderWidth: 1, borderColor: color.danger, borderRadius: radius.md, backgroundColor: color.dangerSurface, gap: space.sm },
  text: { color: color.text, ...font },
  title: { fontWeight: '700', fontSize: 16, color: color.text, ...font },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  button: { backgroundColor: color.primary, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  buttonText: { color: color.onPrimary, fontWeight: '600', ...font },
  close: { color: color.primary, fontWeight: '600', ...font },
});
