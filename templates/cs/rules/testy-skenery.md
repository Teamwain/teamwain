---
paths: {{rulePaths.tests}}
---
# Testy a zdrojové skenery
- **Zdrojový skener** (test čtoucí zdrojáky jako text) musí mít SEBETEST na SYNTETICKÉM vstupu, ne na skutečných souborech — jinak oslepne a „nic nenalezeno“ je lež · falešný poplach je vidět, oslepnutí ne.
- Testová sada musí zůstat zelená — selhávající test oprav, nebo smaž s odůvodněním; nikdy ho nenechávej jako „známé selhání“. Nový test commituj až po zeleném běhu.
