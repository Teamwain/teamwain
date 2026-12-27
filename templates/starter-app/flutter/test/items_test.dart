// Tests of lib/core: run with `flutter test` (the logic imports no Flutter, only this test file does).
import 'package:flutter_test/flutter_test.dart';

import 'package:__APP_PACKAGE__/core/items.dart';

void main() {
  test('addItem trims, ignores blank text and caps the length', () {
    expect(addItem([], '  milk ', 'a').single.text, 'milk');
    expect(addItem([], '   ', 'a'), isEmpty);
    expect(addItem([], 'x' * (maxText + 50), 'a').single.text.length, maxText);
  });

  test('toggle, remove and count do not change their input', () {
    final items = addItem(addItem([], 'a', '1'), 'b', '2');
    final toggled = toggleItem(items, '1');
    expect(items.first.done, isFalse);
    expect(toggled.first.done, isTrue);
    expect(countOpen(toggled), 1);
    expect(removeItem(toggled, '1').map((i) => i.id), ['2']);
  });

  test('an unknown id changes nothing', () {
    final items = addItem([], 'a', '1');
    expect(toggleItem(items, 'nope').single.done, isFalse);
    expect(removeItem(items, 'nope'), hasLength(1));
  });
}
