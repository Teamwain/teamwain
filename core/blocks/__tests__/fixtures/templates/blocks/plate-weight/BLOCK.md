---
id: plate-weight
version: 1
profiles: python-data
when: The app needs the weight of a flat rectangular plate with round holes.
asks.cs: Z jakého materiálu desky jsou?
asks.en: Which material are the plates made of?
asks.de: Aus welchem Material sind die Platten?
files: files/plate_weight.py
---
# Weight of a plate
A made-up example for the tests of Teamwain: it is never delivered to a project.
## Steps
1. Copy `files/plate_weight.py` into the package of the app and do not write the calculation again. From then on the copy belongs to the project.
2. Show the text of `PlateError` to the person instead of a result.
## Common mistakes
- Millimetres mixed with centimetres.
## Test
- 200 × 100 × 10 mm of steel (7850 kg/m³) is 1.57 kg.
## Never
- Return a weight for a hole that does not fit into the plate.
