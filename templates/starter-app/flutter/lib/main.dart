import 'package:material_ui/material_ui.dart';

import 'ui/app.dart';
import 'ui/theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final tokens = await loadTokens(); // design/tokens.json (never throws: a missing file gives the starter look)
  runApp(StarterApp(tokens: tokens, locales: WidgetsBinding.instance.platformDispatcher.locales.map((l) => l.toLanguageTag()).toList()));
}
