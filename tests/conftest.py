import re, sys
from pathlib import Path
import pymupdf as fitz, pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src.llm.base import BaseLLM


class FakeLLM(BaseLLM):
    """Deterministic stand-in so the whole pipeline is testable offline."""
    name = "fake"

    def __init__(self):
        super().__init__("fake")

    def _generate(self, prompt, system, temperature, json_mode):
        import json
        if "TASK: classify_document" in prompt:
            out = {"doc_type": "research_paper", "description": "A test paper."}
        elif "TASK: summarize_sections" in prompt:
            out = {"summaries": {i: f"summary of {i}" for i in re.findall(r"^\[(\d{4})\]", prompt, re.M)}}
        elif "TASK: analyze_query" in prompt:
            q = prompt.split("Latest question:")[1].split("\n")[0].strip()
            out = {"standalone_query": q, "query_type": "factual"}
        elif "TASK: select_nodes" in prompt:
            m = re.search(r'"node_id": "(\d+)",\s*"title": "Methodology"', prompt)
            out = {"thinking": "methodology section", "node_list": [m.group(1)] if m else []}
        elif "TASK: answer_question" in prompt:
            m = re.search(r"node_id=(\d+) \| Section: Methodology", prompt)
            out = {"answer": "It uses gradient descent (Methodology, p.2).", "sufficient": bool(m),
                   "missing": "" if m else "method", "used_node_ids": [m.group(1)] if m else []}
        else:
            return "plain text summary", 0, 0
        return json.dumps(out), 10, 5


@pytest.fixture
def fake_llm():
    return FakeLLM()


@pytest.fixture
def sample_pdf(tmp_path):
    doc = fitz.open()
    body = "This paragraph is ordinary body text used for the test document. " * 6
    for title, extra in [("Introduction", "We study learning."),
                         ("Methodology", "We train with gradient descent."),
                         ("Results", "Accuracy was 92 percent.")]:
        page = doc.new_page()
        page.insert_text((72, 90), title, fontsize=22)
        y = 130
        for line in (extra + " " + body).split(". "):
            page.insert_text((72, y), line.strip()[:95], fontsize=10)
            y += 14
    p = tmp_path / "sample.pdf"
    doc.save(p)
    return str(p)
