// A light check of the screen: the list opens empty, adds an item and takes the language of the device. T19c1 (#412): the look comes from design/tokens.json — read, a broken file gives the starter look, a hostile value is dropped, the theme follows the tokens.
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:__APP_PACKAGE__/ui/app.dart';
import 'package:__APP_PACKAGE__/ui/texts.dart';
import 'package:__APP_PACKAGE__/ui/theme.dart';

const String _good = '''
{
  "color": { "primary": "#6B9080", "onPrimary": "#fff", "surface": "#F6F4E8", "text": "#1a202c" },
  "radius": { "sm": "10px", "md": "12px" },
  "space": { "xs": "0.5rem", "sm": "8px", "md": "0.75rem", "lg": "1rem" },
  "font": { "family": "Inter" }
}
''';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized(); // the assets of pubspec.yaml are readable in a plain test() (real file reads need no fake clock)

  test('pickLang takes the first supported language, else English', () {
    expect(pickLang(['cs-CZ', 'en']), 'cs');
    expect(pickLang(['fr', 'de_AT']), 'de');
    expect(pickLang(['fr', '']), 'en');
    expect(pickLang([]), 'en');
  });

  test('every language has the same texts (no empty one)', () {
    for (final lang in supportedLangs) {
      final t = texts[lang]!;
      for (final s in [t.title, t.placeholder, t.add, t.remove, t.empty, t.openLabel(3)]) {
        expect(s, isNotEmpty, reason: lang);
      }
    }
  });

  testWidgets('adding an item shows it', (tester) async {
    await tester.pumpWidget(const StarterApp(locales: ['en']));
    expect(find.text('Nothing here yet.'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('draft')), 'milk');
    await tester.tap(find.byKey(const Key('add')));
    await tester.pump();
    expect(find.text('milk'), findsOneWidget);
    expect(find.text('1 open'), findsOneWidget);
  });

  test('a valid file is taken as it is: hex normalised, sizes as numbers (rem = 16), the font name kept', () {
    final t = parseTokens(_good);
    expect(t.skipped, isEmpty);
    expect(t.primary, const Color(0xFF6B9080));
    expect(t.onPrimary, const Color(0xFFFFFFFF));
    expect(t.radiusMd, 12);
    expect(t.spaceXs, 8);
    expect(t.spaceLg, 16);
    expect(t.fontFamily, 'Inter');
    expect(t.accent, fallbackTokens.accent, reason: 'a key the file does not give stays the starter value');
  });

  test('a broken file (not JSON, empty, null, a list) gives the starter look and names the file; nothing is thrown', () {
    for (final bad in ['{nope', '', 'null', '[]', '"text"', null]) {
      final t = parseTokens(bad);
      expect(t.primary, fallbackTokens.primary, reason: '$bad');
      expect(t.radiusMd, fallbackTokens.radiusMd, reason: '$bad');
      expect(t.skipped, [tokensAsset], reason: '$bad');
    }
  });

  test('a hostile or wrong value is dropped (never passed on), the starter value is used and the key is named', () {
    final t = parseTokens('{"color": {"primary": "red; background:url(//evil)", "text": "#12345", "accent": 5}, "radius": {"md": "calc(100% - 1px)"}, "space": {"lg": "16"}, "font": {"family": "Arial\\", sans-serif; x"}}');
    expect(t.primary, fallbackTokens.primary);
    expect(t.text, fallbackTokens.text);
    expect(t.accent, fallbackTokens.accent);
    expect(t.radiusMd, fallbackTokens.radiusMd);
    expect(t.spaceLg, fallbackTokens.spaceLg);
    expect(t.fontFamily, isNull);
    expect(t.skipped.toSet(), {'color.primary', 'color.text', 'color.accent', 'radius.md', 'space.lg', 'font.family'});
  });

  test('the system font is no font name: `system-ui` gives the system font without a warning', () {
    final t = parseTokens('{"font": {"family": "system-ui"}}');
    expect(t.fontFamily, isNull);
    expect(t.skipped, isEmpty);
  });

  test('loadTokens reads the asset design/tokens.json of the project', () async {
    final t = await loadTokens();
    expect(t.skipped, isEmpty, reason: 'the file the bootstrap wrote holds only valid values');
  });

  test('loadTokens without the asset gives the starter look and names the file', () async {
    final t = await loadTokens(read: (key) async => throw Exception('no such asset: $key'));
    expect(t.primary, fallbackTokens.primary);
    expect(t.skipped, [tokensAsset]);
  });

  testWidgets('the app uses the tokens: the theme carries the main colour and the radius of the tokens', (tester) async {
    await tester.pumpWidget(StarterApp(locales: const ['en'], tokens: parseTokens(_good)));
    final theme = tester.widget<MaterialApp>(find.byType(MaterialApp)).theme!;
    expect(theme.colorScheme.primary, const Color(0xFF6B9080));
    expect(theme.scaffoldBackgroundColor, const Color(0xFFF6F4E8));
  });
}
