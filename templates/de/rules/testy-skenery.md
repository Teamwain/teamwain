---
paths: {{rulePaths.tests}}
---
<!-- Translated from templates/cs/rules/testy-skenery.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Tests und Source-Scanner
- Ein **Source-Scanner** (ein Test, der Quelldateien als Text liest) braucht einen SELBSTTEST mit SYNTHETISCHER Eingabe, nicht mit echten Dateien — sonst wird er blind, und „nichts gefunden“ ist eine Lüge · ein Fehlalarm ist sichtbar, Blindheit nicht.
- Die Testsuite muss grün bleiben — einen fehlschlagenden Test reparieren oder mit Begründung löschen; nie als „bekannten Fehler“ stehen lassen. Einen neuen Test erst nach einem grünen Lauf committen.
