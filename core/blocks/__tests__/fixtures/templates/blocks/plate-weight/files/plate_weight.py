"""Weight of a flat rectangular plate with round holes. Standard library only."""

from collections.abc import Sequence
from math import isfinite, pi

MM3_PER_M3 = 1_000_000_000


class PlateError(ValueError):
    """The input makes no plate; the text is for a person."""


def _positive(name: str, value: float) -> float:
    if not isfinite(value) or value <= 0:
        raise PlateError(f"{name} must be more than 0, it is {value}")
    return value


def plate_weight_kg(
    width_mm: float,
    height_mm: float,
    thickness_mm: float,
    density_kg_m3: float,
    hole_diameters_mm: Sequence[float] = (),
) -> float:
    """Weight in kilograms, not rounded. A hole must be smaller than the shorter side."""
    area = _positive("Width", width_mm) * _positive("Height", height_mm)
    shorter = min(width_mm, height_mm)
    for diameter in hole_diameters_mm:
        if _positive("Hole diameter", diameter) >= shorter:
            raise PlateError(f"A hole of {diameter} mm does not fit into {shorter} mm")
        area -= pi * diameter**2 / 4
    if area <= 0:
        raise PlateError("The holes are larger than the plate")
    volume = area * _positive("Thickness", thickness_mm)
    return volume * _positive("Density", density_kg_m3) / MM3_PER_M3
