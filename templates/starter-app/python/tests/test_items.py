import pytest

from app.core.items import Item, changes, parse_lines, parse_result, report_markdown, totals


def test_parse_skips_blank_lines_and_comments():
    assert parse_lines("# list\n\ntea, 2\ncoffee,3.5\n") == [Item("tea", 2.0), Item("coffee", 3.5)]


def test_parse_keeps_a_comma_inside_the_name():
    assert parse_lines("tea, green, 4") == [Item("tea, green", 4.0)]


BAD = [("tea", "line 1"), ("ok,1\ntea,x", "line 2"), (",5", "line 1")]


@pytest.mark.parametrize("text, part", BAD)
def test_parse_names_the_bad_line(text, part):
    with pytest.raises(ValueError, match=part):
        parse_lines(text)


def test_totals_sum_per_name_biggest_first():
    items = [Item("tea", 1), Item("coffee", 5), Item("tea", 2)]
    assert list(totals(items).items()) == [("coffee", 5.0), ("tea", 3.0)]


def test_parse_result_reads_back_what_a_run_wrote_and_skips_the_rest():
    assert parse_result("tea: 3\ncoffee: 1.5\nnonsense\nx: y\n") == {"tea": 3.0, "coffee": 1.5}


def test_changes_names_new_gone_and_changed_entries_in_order():
    before = {"tea": 1.0, "old": 2.0, "same": 5.0}
    after = {"tea": 4.0, "new": 1.0, "same": 5.0}
    assert changes(before, after) == ["new: new, 1", "old: gone (was 2)", "tea: 1 -> 4"]
    assert changes(after, after) == []


def test_report_markdown_lists_totals_changes_and_notes():
    text = report_markdown({"tea": 3.0}, ["tea: new, 3"], ["a note"])
    assert text.startswith("# Report\n") and text.endswith("\n")
    assert "- tea: 3" in text and "- tea: new, 3" in text and "- a note" in text
    assert "## Notes" not in report_markdown({}, [], [])
    assert "- (nothing to total)" in report_markdown({}, [], [])
