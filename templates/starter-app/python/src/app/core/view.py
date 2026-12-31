"""What the dashboard shows, worked out from a result. Pure logic: values in, values out."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Summary:
    names: int  # how many different names
    total: float  # the sum of all totals
    top_name: str  # the name with the biggest total ("" when there is nothing)
    top_value: float


def summarize(result: dict[str, float]) -> Summary:
    """The numbers of the cards on top of the dashboard (a tie: the first in the result order)."""
    if not result:
        return Summary(0, 0.0, "", 0.0)
    top_name, top_value = max(result.items(), key=lambda kv: kv[1])
    return Summary(len(result), sum(result.values()), top_name, top_value)


def chart_rows(result: dict[str, float]) -> dict[str, list]:
    """Columns for a bar chart: the names and their totals, in the order of the result."""
    return {"name": list(result.keys()), "total": list(result.values())}
