// Design tokens -> the theme of the app (T19c1, issue #412; web starter: T19b #398, rules: core/design/tokens.mjs of the factory).
// The file `design/tokens.json` of the project is an asset (pubspec.yaml); this is the only place of the starter that knows a colour as a literal (the fallback below): screens take everything from `Tokens`.
// A value that is not valid (not a hex colour, not a size, not a plain font name) is NEVER passed on: the starter value is used and the key is named in `skipped`, so the app always draws and nothing is guessed silently.
import 'dart:convert';

import 'package:flutter/services.dart' show rootBundle;
import 'package:material_ui/material_ui.dart';

/// Where the project keeps its tokens (the asset path of pubspec.yaml; the same file the web starter reads).
const String tokensAsset = 'design/tokens.json';

/// The look of the app: colours, radius, spacing, font. `skipped` = the keys of the file that were not valid (for example `color.primary`).
class Tokens {
  const Tokens({
    required this.primary,
    required this.onPrimary,
    required this.surface,
    required this.text,
    required this.accent,
    required this.accentSurface,
    required this.border,
    required this.danger,
    required this.dangerSurface,
    required this.radiusSm,
    required this.radiusMd,
    required this.spaceXs,
    required this.spaceSm,
    required this.spaceMd,
    required this.spaceLg,
    this.fontFamily,
    this.skipped = const [],
  });

  final Color primary, onPrimary, surface, text, accent, accentSurface, border, danger, dangerSurface;
  final double radiusSm, radiusMd, spaceXs, spaceSm, spaceMd, spaceLg;

  /// `null` = the system font.
  final String? fontFamily;
  final List<String> skipped;
}

/// The starter look = templates/design/tokens.json of the factory (same values); used for every key the project file does not give or gives wrongly.
const Tokens fallbackTokens = Tokens(
  primary: Color(0xFF1F4FD8),
  onPrimary: Color(0xFFFFFFFF),
  surface: Color(0xFFFFFFFF),
  text: Color(0xFF12151B),
  accent: Color(0xFF4B5563),
  accentSurface: Color(0xFFF6F7F8),
  border: Color(0xFFE2E4E8),
  danger: Color(0xFFC53030),
  dangerSurface: Color(0xFFFFF5F5),
  radiusSm: 10,
  radiusMd: 12,
  spaceXs: 6.4,
  spaceSm: 8,
  spaceMd: 12,
  spaceLg: 16,
);

final RegExp _hex = RegExp(r'^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$');
final RegExp _size = RegExp(r'^(\d{1,3}(?:\.\d{1,2})?)(px|rem)$');
final RegExp _font = RegExp(r'^[\p{L}\p{N}][\p{L}\p{N} _-]{0,59}$', unicode: true);
const double _rem = 16; // 1rem in logical pixels: the tokens are written for the web (px / rem)

/// `#abc` / `#AABBCC` -> a colour; `null` when it is not a hex colour of 3 or 6 digits (as normalizeHex of the factory).
Color? _color(Object? v) {
  if (v is! String || !_hex.hasMatch(v.trim())) return null;
  var h = v.trim().substring(1);
  if (h.length == 3) h = h.split('').map((c) => '$c$c').join();
  return Color(0xFF000000 | int.parse(h, radix: 16));
}

/// `8px` -> 8, `0.5rem` -> 8; `null` for anything else (a number without a unit, `calc(...)`, a negative size).
double? _sizeOf(Object? v) {
  final m = v is String ? _size.firstMatch(v.trim()) : null;
  if (m == null) return null;
  return double.parse(m.group(1)!) * (m.group(2) == 'rem' ? _rem : 1);
}

/// The tokens of the text of a `design/tokens.json`. Never throws: text that is not JSON (or not an object) gives the starter look with `skipped == [tokensAsset]`.
Tokens parseTokens(String? text) {
  Object? root;
  try {
    root = jsonDecode(text ?? '');
  } catch (_) {
    root = null;
  }
  final skipped = <String>[if (root is! Map) tokensAsset];
  final Map<dynamic, dynamic> file = root is Map ? root : const {};
  T pick<T>(String group, String key, T? Function(Object?) read, T fallback) {
    final g = file[group];
    if (g is! Map || !g.containsKey(key)) return fallback;
    final v = read(g[key]);
    if (v == null) {
      skipped.add('$group.$key');
      return fallback;
    }
    return v;
  }

  const f = fallbackTokens;
  Color c(String k, Color d) => pick('color', k, _color, d);
  double r(String k, double d) => pick('radius', k, _sizeOf, d);
  double s(String k, double d) => pick('space', k, _sizeOf, d);
  final font = file['font'];
  final family = font is Map ? font['family'] : null;
  String? fontFamily;
  if (family is String && family != 'system-ui' && _font.hasMatch(family)) {
    fontFamily = family;
  } else if (family != null && family != 'system-ui') {
    skipped.add('font.family');
  }
  return Tokens(
    primary: c('primary', f.primary),
    onPrimary: c('onPrimary', f.onPrimary),
    surface: c('surface', f.surface),
    text: c('text', f.text),
    accent: c('accent', f.accent),
    accentSurface: c('accentSurface', f.accentSurface),
    border: c('border', f.border),
    danger: c('danger', f.danger),
    dangerSurface: c('dangerSurface', f.dangerSurface),
    radiusSm: r('sm', f.radiusSm),
    radiusMd: r('md', f.radiusMd),
    spaceXs: s('xs', f.spaceXs),
    spaceSm: s('sm', f.spaceSm),
    spaceMd: s('md', f.spaceMd),
    spaceLg: s('lg', f.spaceLg),
    fontFamily: fontFamily,
    skipped: skipped,
  );
}

/// Reads the asset `design/tokens.json` (`read` = a test's own reader of an asset by its path). A missing or unreadable file gives the starter look with the file named in `skipped`; nothing is thrown, the app always opens.
Future<Tokens> loadTokens({Future<String> Function(String key)? read}) async {
  final load = read ?? (String key) => rootBundle.loadString(key);
  try {
    return parseTokens(await load(tokensAsset));
  } catch (_) {
    return parseTokens(null);
  }
}

/// The Material theme of the tokens: the main colour and its label, the surface and its text, the radius of buttons and fields, the font.
ThemeData themeFrom(Tokens t) {
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(t.radiusMd));
  return ThemeData(
    useMaterial3: true,
    fontFamily: t.fontFamily,
    colorScheme: ColorScheme.fromSeed(seedColor: t.primary).copyWith(
      primary: t.primary,
      onPrimary: t.onPrimary,
      secondary: t.accent,
      surface: t.surface,
      onSurface: t.text,
      error: t.danger,
      outline: t.border,
    ),
    scaffoldBackgroundColor: t.surface,
    inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(t.radiusMd))),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(shape: shape)),
  );
}
