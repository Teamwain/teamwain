from pathlib import Path

import pytest

from app.dashboard import load
from app.main import SAMPLE


def test_load_reads_the_files_of_a_run(tmp_path: Path):
    (tmp_path / "result.txt").write_text("tea: 3\ncoffee: 1\n", encoding="utf-8")
    (tmp_path / "report.md").write_text("# Report\n", encoding="utf-8")
    result, report, notes = load(str(tmp_path))
    assert result == {"tea": 3.0, "coffee": 1.0}
    assert report == "# Report\n"
    assert notes == []


def test_load_before_the_first_run_uses_the_sample_and_says_so(tmp_path: Path, monkeypatch):
    monkeypatch.chdir(tmp_path)  # no data/items.txt here
    result, report, notes = load(str(tmp_path / "out"))
    assert result == {"coffee": 3.0, "tea": 3.0}
    assert SAMPLE.startswith("tea,2")
    assert report == ""
    assert len(notes) == 1 and "No run yet" in notes[0]


def test_load_before_the_first_run_totals_the_input_file(tmp_path: Path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "items.txt").write_text("milk,5\n", encoding="utf-8")
    result, _, _ = load(str(tmp_path / "out"))
    assert result == {"milk": 5.0}


def test_the_page_module_imports_without_streamlit_and_draws_nothing():
    import app.dashboard as dashboard

    assert callable(dashboard.render)


def test_the_page_runs_in_streamlit_and_shows_the_totals(tmp_path: Path, monkeypatch):
    testing = pytest.importorskip("streamlit.testing.v1")  # in requirements.txt
    monkeypatch.chdir(tmp_path)
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "result.txt").write_text("tea: 4\ncoffee: 1\n", encoding="utf-8")
    page = Path(__file__).resolve().parents[1] / "src" / "app" / "dashboard.py"
    # 60 s: the first import of a fresh install (CI) takes longer than the default 3 s
    at = testing.AppTest.from_file(str(page)).run(timeout=60)
    assert not at.exception
    assert [m.value for m in at.metric] == ["2", "5", "tea"]
