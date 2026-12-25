"""T96i: tests of the code of the fixture block `plate-weight` (run by block-plate-weight.test.mjs)."""

import unittest
from math import inf, nan, pi

from plate_weight import PlateError, plate_weight_kg

STEEL = 7850


class PlateWeight(unittest.TestCase):
    def test_plate_without_holes(self):
        self.assertAlmostEqual(plate_weight_kg(200, 100, 10, STEEL), 1.57, places=9)

    def test_every_hole_is_taken_out_by_its_diameter(self):
        full = plate_weight_kg(200, 100, 10, STEEL)
        with_holes = plate_weight_kg(200, 100, 10, STEEL, [20, 10])
        self.assertAlmostEqual(full - with_holes, pi * (10**2 + 5**2) * 10 * STEEL / 1e9, places=12)

    def test_a_hole_that_does_not_fit_gives_no_weight(self):
        for holes in ([100], [250], [99, 99, 99]):
            with self.subTest(holes=holes), self.assertRaises(PlateError):
                plate_weight_kg(200, 100, 10, STEEL, holes)

    def test_a_wrong_number_gives_no_weight(self):
        for bad in (0, -1, nan, inf):
            for position in range(4):
                values = [200, 100, 10, STEEL]
                values[position] = bad
                with self.subTest(values=values), self.assertRaises(PlateError):
                    plate_weight_kg(*values)
            with self.subTest(hole=bad), self.assertRaises(PlateError):
                plate_weight_kg(200, 100, 10, STEEL, [bad])


if __name__ == "__main__":
    unittest.main()
