from src import config
from src.indexing import tree_storage as store
from src.pipeline import VectorlessRAG


def test_tree_build_and_ask(fake_llm, sample_pdf, tmp_path, monkeypatch):
    for name in ("TREES_DIR", "META_DIR", "PDF_DIR"):
        d = tmp_path / name
        d.mkdir()
        monkeypatch.setattr(config, name, d)

    rag = VectorlessRAG(fake_llm)
    tree = rag.index(sample_pdf)
    titles = [n.title for n in tree.iter_nodes()]
    assert tree.structure_source == "font_heuristics"
    assert tree.doc_type == "research_paper"
    assert "Methodology" in titles
    meth = next(n for n in tree.iter_nodes() if n.title == "Methodology")
    assert (meth.start_page, meth.end_page) == (2, 2)
    assert "gradient descent" in meth.text
    assert meth.summary.startswith("summary of")

    assert store.exists(tree.doc_id) and store.load_tree(tree.doc_id).doc_id == tree.doc_id
    calls = fake_llm.usage["calls"]
    rag.index(sample_pdf)                      # cached -> no new LLM calls
    assert fake_llm.usage["calls"] == calls

    res = rag.ask(tree, "What optimiser is used?")
    assert "gradient descent" in res.answer
    assert res.sources[0]["title"] == "Methodology"
    assert res.sources[0]["start_page"] == 2
    assert res.sufficient
