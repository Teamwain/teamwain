---
paths: {{rulePaths.tests}}
---
<!-- Translated from templates/cs/rules/testy-skenery.md @ 5130c4902dffe6e8bf4cb9436ad1ede4e39c3add -->
# Tests and source scanners
- A **source scanner** (a test reading source files as text) must have a SELF-TEST on SYNTHETIC input, not on real files — otherwise it goes blind and "nothing found" is a lie · a false alarm is visible, blindness is not.
- The test suite must stay green — fix a failing test, or delete it with a justification; never leave it as a "known failure". Commit a new test only after a green run.
