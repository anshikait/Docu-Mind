from src.evaluation import metrics as M


def test_retrieval_metrics():
    ranges = [(1, 2), (4, 5), (9, 9)]
    gold = {4, 9}
    assert M.recall_at_k(ranges, gold, 1) == 0
    assert M.recall_at_k(ranges, gold, 3) == 1
    assert M.precision_at_k(ranges, gold, 3) == 2 / 3
    assert M.mrr(ranges, gold) == 0.5


def test_citations():
    ans = "Foo (Method, pp.4\u20135) and bar (Results, p.9)."
    assert M.cited_pages(ans) == {4, 5, 9}
    assert M.citation_accuracy(ans, {4}, tolerance=1) == 2 / 3
    assert M.citation_grounding(ans, [(4, 5)]) == 2 / 3
    assert M.citation_accuracy("no cites", {1}) is None
