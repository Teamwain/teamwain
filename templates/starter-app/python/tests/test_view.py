from app.core.view import Summary, chart_rows, summarize


def test_summarize_empty_result():
    assert summarize({}) == Summary(0, 0.0, "", 0.0)


def test_summarize_picks_the_biggest_total():
    assert summarize({"tea": 3.0, "coffee": 3.0, "milk": 1.0}) == Summary(3, 7.0, "tea", 3.0)


def test_chart_rows_keep_the_order():
    assert chart_rows({"tea": 3.0, "milk": 1.0}) == {"name": ["tea", "milk"], "total": [3.0, 1.0]}
