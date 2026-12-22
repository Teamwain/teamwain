// The screen: what you see. All decisions about the list live in ../core/items.dart; this file only draws and forwards taps.
import 'package:material_ui/material_ui.dart';

import '../core/items.dart';
import 'config.dart';
import 'texts.dart';
import 'theme.dart';

class StarterApp extends StatelessWidget {
  const StarterApp({super.key, this.locales = const [], this.tokens = fallbackTokens});

  /// The device's languages (for example `['cs_CZ']`); a test passes its own.
  final List<String> locales;

  /// The look of the app (colours, radius, spacing, font): `main` loads them from design/tokens.json (loadTokens); a test passes its own.
  final Tokens tokens;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: appTitle,
      theme: themeFrom(tokens),
      home: ListPage(t: texts[pickLang(locales)]!, tokens: tokens),
    );
  }
}

class ListPage extends StatefulWidget {
  const ListPage({super.key, required this.t, this.tokens = fallbackTokens});

  final Texts t;
  final Tokens tokens;

  @override
  State<ListPage> createState() => _ListPageState();
}

class _ListPageState extends State<ListPage> {
  List<Item> _items = const [];
  final _draft = TextEditingController();
  int _counter = 0;

  void _submit() {
    setState(() {
      _counter += 1;
      _items = addItem(_items, _draft.text, '${DateTime.now().microsecondsSinceEpoch}-$_counter');
    });
    _draft.clear();
  }

  @override
  void dispose() {
    _draft.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.t;
    return Scaffold(
      appBar: AppBar(title: Text(t.title)),
      body: Padding(
        padding: EdgeInsets.all(widget.tokens.spaceLg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(t.openLabel(countOpen(_items))),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: TextField(key: const Key('draft'), controller: _draft, onSubmitted: (_) => _submit(), decoration: InputDecoration(hintText: t.placeholder, border: const OutlineInputBorder()))),
              const SizedBox(width: 8),
              FilledButton(key: const Key('add'), onPressed: _submit, child: Text(t.add)),
            ]),
            const SizedBox(height: 12),
            Expanded(
              child: _items.isEmpty
                  ? Text(t.empty)
                  : ListView(children: [
                      for (final item in _items)
                        CheckboxListTile(
                          key: ValueKey(item.id),
                          value: item.done,
                          onChanged: (_) => setState(() => _items = toggleItem(_items, item.id)),
                          title: Text(item.text, style: item.done ? const TextStyle(decoration: TextDecoration.lineThrough) : null),
                          secondary: IconButton(tooltip: t.remove, icon: const Icon(Icons.close), onPressed: () => setState(() => _items = removeItem(_items, item.id))),
                        ),
                    ]),
            ),
          ],
        ),
      ),
    );
  }
}
