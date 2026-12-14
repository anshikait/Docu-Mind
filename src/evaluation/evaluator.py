"""Phase 6: run systems over a labelled dataset and produce a comparison report.

Dataset JSON: list of
{"pdf": "data/sample_pdfs/x.pdf", "category": "research_paper", "question": "...",
 "reference_answer": "...", "relevant_pages": [4, 5]}
"""
from __future__ import annotations
import json
from collections import defaultdict
from pathlib import Path

import pandas as pd

from src import config
from src.evaluation import metrics as M
from src.llm.base import BaseLLM
from src.pipeline import RAGResult, VectorlessRAG


class TreeSystem:
    name = "tree"

    def __init__(self, rag: VectorlessRAG, **ask_kwargs):
        self.rag, self.kw = rag, ask_kwargs
        self.tree = None

    def prepare(self, pdf_path: str) -> None:
        self.tree = self.rag.index(pdf_path, force=True)   # force: measure real indexing cost

    def answer(self, q: str) -> RAGResult:
        return self.rag.ask(self.tree, q, **self.kw)


def _judge(judge: BaseLLM, q: str, ref: str, res: RAGResult, context: str) -> dict:
    prompt = f"""TASK: judge_answer
You grade a document-QA system. Score each from 0.0 to 1.0.
- correctness: does the answer agree with the reference answer on the facts asked?
- faithfulness: is every claim in the answer supported by the provided context?
Return JSON: {{"correctness": 0.0, "faithfulness": 0.0, "notes": "<one sentence>"}}

Question: {q}
Reference answer: {ref}
System answer: {res.answer}
Context given to the system:
{context[:12000]}"""
    try:
        d = judge.generate_json(prompt)
        return {"correctness": float(d.get("correctness", 0)), "faithfulness": float(d.get("faithfulness", 0)),
                "judge_notes": str(d.get("notes", ""))}
    except Exception as e:
        return {"correctness": None, "faithfulness": None, "judge_notes": f"judge error: {e}"}


def run_evaluation(dataset_path: str, systems: list, judge: BaseLLM, k: int = 5,
                   out_dir: str = "evaluation_results", texts_by_page: bool = True) -> pd.DataFrame:
    from src.ingestion.pdf_loader import load_pdf
    items = json.loads(Path(dataset_path).read_text(encoding="utf-8"))
    by_pdf = defaultdict(list)
    for it in items:
        by_pdf[it["pdf"]].append(it)

    rows = []
    for pdf, qs in by_pdf.items():
        pages = load_pdf(pdf).pages
        for sys_ in systems:
            llm = getattr(sys_, "llm", None) or getattr(getattr(sys_, "rag", None), "llm", None)
            snap = llm.snapshot() if llm else None
            sys_.prepare(pdf)
            index_usage = llm.usage_since(snap) if llm else {}
            for it in qs:
                res = sys_.answer(it["question"])
                gold = set(it.get("relevant_pages", []))
                ranges = [(c["start_page"], c["end_page"]) for c in res.retrieved]
                ctx = "\n".join(pages[p - 1][:1500] for c in res.retrieved
                                for p in range(c["start_page"], min(c["end_page"], c["start_page"] + 2) + 1)
                                if 1 <= p <= len(pages))
                judged = _judge(judge, it["question"], it.get("reference_answer", ""), res, ctx)
                tin, tout = res.usage.get("input_tokens", 0), res.usage.get("output_tokens", 0)
                rows.append({
                    "system": sys_.name, "pdf": Path(pdf).name, "category": it.get("category", ""),
                    "question": it["question"], "answer": res.answer,
                    f"recall@{k}": M.recall_at_k(ranges, gold, k),
                    f"precision@{k}": M.precision_at_k(ranges, gold, k),
                    "mrr": M.mrr(ranges, gold),
                    "citation_accuracy": M.citation_accuracy(res.answer, gold),
                    "citation_grounding": M.citation_grounding(res.answer, ranges),
                    **judged,
                    "latency_s": res.latency_s, "query_in_tokens": tin, "query_out_tokens": tout,
                    "query_cost_usd": (tin * config.PRICE_IN_PER_M + tout * config.PRICE_OUT_PER_M) / 1e6,
                    "index_in_tokens": index_usage.get("input_tokens", 0),
                    "index_out_tokens": index_usage.get("output_tokens", 0),
                    "retrieved": [c["title"] for c in res.retrieved],
                })
    df = pd.DataFrame(rows)
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    df.to_csv(out / "results.csv", index=False)
    (out / "report.md").write_text(report(df, k), encoding="utf-8")
    return df


def report(df: pd.DataFrame, k: int = 5) -> str:
    cols = [f"recall@{k}", f"precision@{k}", "mrr", "correctness", "faithfulness",
            "citation_accuracy", "citation_grounding", "latency_s", "query_cost_usd"]
    cols = [c for c in cols if c in df]
    overall = df.groupby("system")[cols].mean().round(3)
    bycat = df.groupby(["category", "system"])[cols].mean().round(3)
    fails = df[(df[f"recall@{k}"] == 0)][["system", "pdf", "question", "retrieved"]]
    return ("# Evaluation report\n\n## Overall\n\n" + overall.to_markdown() +
            "\n\n## By document category\n\n" + bycat.to_markdown() +
            "\n\n## Retrieval failures (recall = 0)\n\n" +
            (fails.to_markdown(index=False) if len(fails) else "None") + "\n")
