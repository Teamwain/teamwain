// The screen: what you see. All decisions about the list live in ../core/items.ts; this file only draws and forwards taps.
import { useEffect, useState } from 'react';
import { FlatList, Linking, Pressable, SafeAreaView, StyleSheet, Text, TextInput, View } from 'react-native';
import { addItem, countOpen, removeItem, toggleItem } from '../core/items';
import type { Item } from '../core/items';
import { isPaidReturn } from '../core/payments';
import { PayButton } from './PayButton';
import { pickLang, TEXTS } from './texts';
import { font, theme } from './theme';

const t = TEXTS[pickLang([Intl.DateTimeFormat().resolvedOptions().locale])];
let counter = 0;
const nextId = () => `${Date.now().toString(36)}-${(counter += 1)}`;

export default function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [draft, setDraft] = useState('');
  const [thanks, setThanks] = useState(false); // Stripe sent the person back with ?paid=1 (the web export; a phone needs the app's link scheme, see https://github.com/teamwain/teamwain/blob/main/docs/platby.md)
  useEffect(() => { Linking.getInitialURL().then((u) => setThanks(isPaidReturn(u ?? ''))).catch(() => { /* no address: no thanks */ }); }, []);
  const submit = () => { setItems((cur) => addItem(cur, draft, nextId())); setDraft(''); };
  return (
    <SafeAreaView style={styles.page}>
      <Text style={styles.title}>{t.title}</Text>
      {thanks ? (
        <View style={styles.thanks} accessibilityRole="alert">
          <Text style={styles.thanksTitle}>{t.thanks}</Text>
          <Text style={styles.text}>{t.thanksHint}</Text>
          <Pressable onPress={() => setThanks(false)} accessibilityRole="button"><Text style={styles.muted}>{t.dismiss}</Text></Pressable>
        </View>
      ) : null}
      <Text style={styles.muted}>{t.open(countOpen(items))}</Text>
      <View style={styles.row}>
        <TextInput style={styles.input} value={draft} onChangeText={setDraft} onSubmitEditing={submit} placeholder={t.placeholder} accessibilityLabel={t.placeholder} />
        <Pressable style={styles.button} onPress={submit} accessibilityRole="button"><Text style={styles.buttonText}>{t.add}</Text></Pressable>
      </View>
      <PayButton label={t.pay} />
      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        ListEmptyComponent={<Text style={styles.muted}>{t.empty}</Text>}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <Pressable style={styles.grow} onPress={() => setItems((cur) => toggleItem(cur, item.id))} accessibilityRole="checkbox" accessibilityState={{ checked: item.done }}>
              <Text style={[styles.item, item.done && styles.done]}>{item.text}</Text>
            </Pressable>
            <Pressable onPress={() => setItems((cur) => removeItem(cur, item.id))} accessibilityRole="button" accessibilityLabel={t.remove}><Text style={styles.muted}>✕</Text></Pressable>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

// Every colour, radius, space and the font come from the theme (design/tokens.json); nothing is written here (T19c1, #412). `muted` = the text colour, softer (as `.done` of the web starter).
const { color, radius, space } = theme;
const styles = StyleSheet.create({
  page: { flex: 1, padding: space.lg, backgroundColor: color.surface },
  text: { color: color.text, ...font },
  title: { fontSize: 28, fontWeight: '700', marginBottom: space.xs, color: color.text, ...font },
  muted: { color: color.text, opacity: 0.6, marginBottom: space.md, ...font },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm },
  grow: { flex: 1 },
  input: { flex: 1, borderWidth: 1, borderColor: color.border, borderRadius: radius.md, padding: space.md, fontSize: 16, color: color.text, backgroundColor: color.surface, ...font },
  button: { backgroundColor: color.primary, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  buttonText: { color: color.onPrimary, fontWeight: '600', ...font },
  item: { fontSize: 18, paddingVertical: space.xs, color: color.text, ...font },
  thanks: { borderWidth: 1, borderColor: color.accent, backgroundColor: color.accentSurface, borderRadius: radius.md, padding: space.md, marginBottom: space.md },
  thanksTitle: { fontWeight: '700', marginBottom: space.xs, color: color.text, ...font },
  done: { textDecorationLine: 'line-through', opacity: 0.6 },
});
