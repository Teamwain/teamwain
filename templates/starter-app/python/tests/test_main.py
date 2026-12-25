from app.main import run


def test_run_reads_standard_input_text():
    assert run([], "a,1\nb,2\na,3") == (0, "a: 4\nb: 2")


def test_run_reads_a_file(tmp_path):
    path = tmp_path / "list.txt"
    path.write_text("x,1.5\n", encoding="utf-8")
    assert run([str(path)]) == (0, "x: 1.5")


def test_run_reports_a_bad_line_and_a_missing_file(tmp_path):
    code, out = run([], "oops")
    assert (code, out.startswith("error: line 1")) == (1, True)
    assert run([str(tmp_path / "nope.txt")])[0] == 1


def test_once_writes_result_and_report_and_notes_a_missing_key(tmp_path):
    out = tmp_path / "out"
    code, text = run(["--once", "--out", str(out)], env={})
    assert code == 0
    assert "tea: 3" in text and "note: APP_API_KEY is not set" in text
    assert (out / "result.txt").read_text(encoding="utf-8") == "coffee: 3\ntea: 3\n"
    report = (out / "report.md").read_text(encoding="utf-8")
    assert "- tea: 3" in report and "new, 3" in report and "APP_API_KEY is not set" in report


def test_once_with_a_key_has_no_key_note_and_never_prints_the_value(tmp_path):
    out = str(tmp_path / "out")
    code, text = run(["--once", "--out", out], env={"APP_API_KEY": "xyzzy"})
    assert code == 0
    assert "APP_API_KEY" not in text and "xyzzy" not in text


def test_once_reads_the_previous_result_and_reports_what_changed(tmp_path):
    out = tmp_path / "out"
    data = tmp_path / "items.txt"
    data.write_text("tea,1\n", encoding="utf-8")
    run(["--once", "--out", str(out), str(data)], env={})
    data.write_text("tea,4\ncake,1\n", encoding="utf-8")
    run(["--once", "--out", str(out), str(data)], env={})
    report = (out / "report.md").read_text(encoding="utf-8")
    assert "tea: 1 -> 4" in report and "cake: new, 1" in report


def test_once_says_so_when_the_named_file_is_missing(tmp_path):
    missing = str(tmp_path / "nope.txt")
    code, text = run(["--once", "--out", str(tmp_path / "out"), missing], env={})
    assert (code, text.startswith("error:")) == (1, True)
