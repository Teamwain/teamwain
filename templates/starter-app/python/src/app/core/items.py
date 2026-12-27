"""Parse a list of `name,amount` lines and total it. Pure logic: text in, values out."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Item:
    name: str
    amount: float


def parse_lines(text: str) -> list[Item]:
    """Read `name,amount` lines. Blank lines and lines starting with # are skipped.

    A bad line raises ValueError that names the line number, so the caller can show it.
    """
    items: list[Item] = []
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.strip()
        if line == "" or line.startswith("#"):
            continue
        name, sep, amount = line.rpartition(",")
        if sep == "" or name.strip() == "":
            raise ValueError(f"line {number}: expected name,amount")
        try:
            value = float(amount)
        except ValueError:
            raise ValueError(f"line {number}: {amount.strip()!r} is not a number") from None
        items.append(Item(name.strip(), value))
    return items


def totals(items: list[Item]) -> dict[str, float]:
    """Sum the amounts per name, biggest total first (ties by name)."""
    sums: dict[str, float] = {}
    for item in items:
        sums[item.name] = sums.get(item.name, 0.0) + item.amount
    return dict(sorted(sums.items(), key=lambda kv: (-kv[1], kv[0])))


def parse_result(text: str) -> dict[str, float]:
    """Read back the lines `name: total` that a run wrote (a line that does not fit is skipped)."""
    result: dict[str, float] = {}
    for line in text.splitlines():
        name, sep, value = line.rpartition(": ")
        if sep == "" or name == "":
            continue
        try:
            result[name] = float(value)
        except ValueError:
            continue
    return result


def changes(before: dict[str, float], after: dict[str, float]) -> list[str]:
    """What differs between two results, one short sentence per name (empty list = the same)."""
    out: list[str] = []
    for name in sorted(before.keys() | after.keys()):
        old, new = before.get(name), after.get(name)
        if old == new:
            continue
        if old is None:
            out.append(f"{name}: new, {new:g}")
        elif new is None:
            out.append(f"{name}: gone (was {old:g})")
        else:
            out.append(f"{name}: {old:g} -> {new:g}")
    return out


def report_markdown(result: dict[str, float], diff: list[str], notes: list[str]) -> str:
    """The short Markdown report of one scheduled run (a workflow can post it as a comment)."""
    lines = ["# Report", "", "## Totals", ""]
    lines += [f"- {name}: {value:g}" for name, value in result.items()] or ["- (nothing to total)"]
    lines += ["", "## Changes since the last run", ""]
    lines += [f"- {entry}" for entry in diff] or ["- none"]
    if notes:
        lines += ["", "## Notes", ""] + [f"- {note}" for note in notes]
    return "\n".join(lines) + "\n"
