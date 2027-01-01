"""The dashboard (Streamlit): shows the result of a run.

Local: `streamlit run src/app/dashboard.py`.

The logic lives in app.core (totals, summary); this file only reads out/ and draws.
The colours come from .streamlit/config.toml, which the factory writes from design/tokens.json.
"""

import sys
from pathlib import Path

# Streamlit puts this folder on the path, not src/: add src so `app.core` imports work
# the same on your computer and on Streamlit Community Cloud.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.items import parse_lines, parse_result, totals  # noqa: E402
from app.core.view import Summary, chart_rows, summarize  # noqa: E402
from app.main import DEFAULT_INPUT, SAMPLE  # noqa: E402


def load(out_dir: str = "out") -> tuple[dict[str, float], str, list[str]]:
    """Reads what a scheduled run wrote into out/ (result.txt, report.md).

    Before the first run it totals the input file (or the sample), so the page is not empty.
    Returns (result, the report text, notes for the person).
    """
    out = Path(out_dir)
    notes: list[str] = []
    result_file = out / "result.txt"
    if result_file.is_file():
        result = parse_result(result_file.read_text(encoding="utf-8"))
    else:
        source = Path(DEFAULT_INPUT)
        text = source.read_text(encoding="utf-8") if source.is_file() else SAMPLE
        result = totals(parse_lines(text))
        notes.append("No run yet (out/result.txt is missing): showing the input or the sample.")
    report_file = out / "report.md"
    report = report_file.read_text(encoding="utf-8") if report_file.is_file() else ""
    return result, report, notes


def render(out_dir: str = "out") -> Summary:
    """Draws the page and returns the numbers it showed (so a test can look at them)."""
    import streamlit as st  # imported here: the tests and `ruff` never need Streamlit installed

    result, report, notes = load(out_dir)
    summary = summarize(result)
    st.set_page_config(page_title="Dashboard", layout="wide")
    st.title("Dashboard")
    for note in notes:
        st.info(note)
    first, second, third = st.columns(3)
    first.metric("Names", summary.names)
    second.metric("Total", f"{summary.total:g}")
    third.metric("Biggest", summary.top_name or "-", f"{summary.top_value:g}")
    if result:
        color = st.get_option("theme.primaryColor")  # from .streamlit/config.toml (design tokens)
        st.bar_chart(chart_rows(result), x="name", y="total", color=color)
    if report:
        with st.expander("Report of the last run"):
            st.markdown(report)
    return summary


if __name__ == "__main__":  # Streamlit runs the script as __main__; an import draws nothing
    render()
