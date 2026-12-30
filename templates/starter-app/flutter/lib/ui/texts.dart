// UI texts (en, cs, de). Only the UI layer uses them; lib/core knows no language.

class Texts {
  const Texts({required this.title, required this.placeholder, required this.add, required this.remove, required this.openLabel, required this.empty});

  final String title;
  final String placeholder;
  final String add;
  final String remove;
  final String Function(int n) openLabel;
  final String empty;
}

const List<String> supportedLangs = ['en', 'cs', 'de'];

final Map<String, Texts> texts = {
  'en': Texts(title: 'My list', placeholder: 'Add something…', add: 'Add', remove: 'Remove', openLabel: (n) => '$n open', empty: 'Nothing here yet.'),
  'cs': Texts(title: 'Můj seznam', placeholder: 'Přidej něco…', add: 'Přidat', remove: 'Smazat', openLabel: (n) => 'Otevřeno: $n', empty: 'Zatím tu nic není.'),
  'de': Texts(title: 'Meine Liste', placeholder: 'Etwas hinzufügen…', add: 'Hinzufügen', remove: 'Löschen', openLabel: (n) => '$n offen', empty: 'Noch nichts da.'),
};

/// First supported language of the device's list (for example "cs_CZ" or "cs-CZ"), else English.
String pickLang(Iterable<String> preferred) {
  for (final p in preferred) {
    if (p.length < 2) continue;
    final l = p.substring(0, 2).toLowerCase();
    if (supportedLangs.contains(l)) return l;
  }
  return 'en';
}
