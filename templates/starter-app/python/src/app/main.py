"""The command line part: reads a file or standard input, prints the totals. All I/O lives here."""

import argparse
import os
import sys
from collections.abc import Mapping
from pathlib import Path

from app.core.items import changes, parse_lines, parse_result, report_markdown, totals

DEFAULT_INPUT = "data/items.txt"  # what a scheduled run reads when no file is named
SAMPLE = "tea,2\ncoffee,3\ntea,1\n"  # used while that file does not exist yet


def format_totals(result: dict[str, float]) -> list[str]:
    return [f"{name}: {value:g}" for name, value in result.items()]


def scheduled(args: argparse.Namespace, env: Mapping[str, str]) -> tuple[int, str]:
    """One scheduled run: totals into out/result.txt and out/report.md, a note for a missing key."""
    notes: list[str] = []
    if args.file or Path(DEFAULT_INPUT).is_file():
        text = Path(args.file or DEFAULT_INPUT).read_text(encoding="utf-8")
    else:
        text = SAMPLE
        notes.append(f"{DEFAULT_INPUT} does not exist yet, the built-in sample was used.")
    # The key is only checked here, never printed. This starter needs none; a tool that calls
    # a service would stop at this point with the same plain sentence.
    if not env.get("APP_API_KEY"):
        notes.append("APP_API_KEY is not set (GitHub: Settings > Environments > app-schedule).")
    out_dir = Path(args.out)
    result_file = out_dir / "result.txt"
    before = parse_result(result_file.read_text(encoding="utf-8")) if result_file.is_file() else {}
    result = totals(parse_lines(text))
    out_dir.mkdir(parents=True, exist_ok=True)
    result_file.write_text("\n".join(format_totals(result)) + "\n", encoding="utf-8")
    report = report_markdown(result, changes(before, result), notes)
    (out_dir / "report.md").write_text(report, encoding="utf-8")
    return 0, "\n".join([*format_totals(result), *(f"note: {note}" for note in notes)])


def run(
    argv: list[str], stdin_text: str = "", env: Mapping[str, str] | None = None
) -> tuple[int, str]:
    """Returns (exit code, text for the screen). No printing here, so a test can call it."""
    parser = argparse.ArgumentParser(prog="app", description="Total a list of name,amount lines.")
    parser.add_argument("file", nargs="?", help="a text file (default: standard input)")
    parser.add_argument("--once", action="store_true", help="one scheduled run, writes into out/")
    parser.add_argument("--out", default="out", help="folder of a scheduled run (default: out)")
    args = parser.parse_args(argv)
    try:
        if args.once:
            return scheduled(args, os.environ if env is None else env)
        if args.file:
            with open(args.file, encoding="utf-8") as handle:
                text = handle.read()
        else:
            text = stdin_text
        result = totals(parse_lines(text))
    except (OSError, ValueError) as err:
        return 1, f"error: {err}"
    return 0, "\n".join(format_totals(result))


def main() -> None:
    reads_input = "--once" not in sys.argv[1:] and not sys.stdin.isatty()
    code, out = run(sys.argv[1:], sys.stdin.read() if reads_input else "")
    print(out, file=sys.stderr if code else sys.stdout)
    raise SystemExit(code)


if __name__ == "__main__":
    main()
