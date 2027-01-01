// "Pay" button: opens the Stripe Payment Link from config.ts in the browser. Nothing is sent by the app; Stripe's own page takes the payment.
// An empty or unsafe link (see ../core/payments.ts) shows nothing.
import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { paymentLink } from '../core/payments';
import { PAYMENT_LINK } from './config';
import { font, theme } from './theme';

export function PayButton({ label }: { label: string }) {
  const href = paymentLink(PAYMENT_LINK);
  if (href === '') return null;
  return (
    <Pressable style={styles.button} onPress={() => { Linking.openURL(href).catch(() => { /* no browser: nothing to do */ }); }} accessibilityRole="link">
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}

const { color, radius, space } = theme;
const styles = StyleSheet.create({
  button: { backgroundColor: color.primary, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: space.md, alignSelf: 'flex-start', marginVertical: space.sm },
  text: { color: color.onPrimary, fontWeight: '600', ...font },
});
