"""End-to-end vectorless RAG: index -> analyse query -> tree search -> retrieve -> answer."""
from __future__ import annotations
import time
from dataclasses import dataclass, field, asdict
from pathlib import Path

from src.generation.answer_generator import AnswerGenerator
from src.indexing import tree_storage as store
from src.indexing.schema import DocumentTree
from src.indexing.tree_builder import TreeBuilder
from src.ingestion.pdf_loader import load_pdf
from src.llm import get_llm
from src.llm.base import BaseLLM
from src.retrieval.expert_rules import rules_for
from src.retrieval.node_retriever import Chunk, retrieve
from src.retrieval.tree_search import TreeSearch, analyze_query

MAX_NODES_BY_TYPE = {"factual": 4, "definition": 3, "numeric": 4, "comparison": 8, "summary": 6, "overview": 6}


@dataclass
class RAGResult:
    answer: str
    sources: list[dict] = field(default_factory=list)      # sections actually used (for the UI)
    retrieved: list[dict] = field(default_factory=list)    # all sections retrieved, in rank order
    thinking: str = ""
    standalone_query: str = ""
    query_type: str = ""
    refinements: int = 0
    sufficient: bool = True
    latency_s: float = 0.0
    usage: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


class VectorlessRAG:
    def __init__(self, llm: BaseLLM | None = None, use_expert: bool = True):
        self.llm = llm or get_llm()
        self.use_expert = use_expert
        self.search = TreeSearch(self.llm)
        self.generator = AnswerGenerator(self.llm)

    # ---------------------------------------------------------------- indexing
    def index(self, pdf_path: str | Path, doc_type: str = "auto", force: bool = False,
              summarize: bool = True, ocr: bool = False) -> DocumentTree:
        doc_id = store.file_hash(pdf_path)
        if not force and store.exists(doc_id):
            return store.load_tree(doc_id)           # cached: no LLM cost
        store.save_pdf(pdf_path, doc_id)
        pdf = load_pdf(pdf_path, ocr=ocr)
        tree = TreeBuilder(self.llm, summarize=summarize).build(pdf, doc_id, doc_type)
        store.save_tree(tree)
        return tree

    # --------------------------------------------------------------- answering
    def ask(self, tree: DocumentTree, question: str, history: list[dict] | None = None,
            max_refinements: int = 1, expert_rules: str | None = None,
            max_chars: int = 24000) -> RAGResult:
        t0, snap = time.time(), self.llm.snapshot()
        a = analyze_query(self.llm, question, history)
        query, qtype = a["standalone_query"], a["query_type"]

        if qtype == "overview":
            text = self.summarize(tree)
            res = RAGResult(text, [n_to_src(n) for n in tree.nodes], [], "Routed to document overview.",
                            query, qtype)
        else:
            rules = (expert_rules if expert_rules is not None
                     else (rules_for(tree.doc_type) if self.use_expert else ""))
            res = self._retrieve_and_answer(tree, question, query, qtype, history, rules,
                                            max_refinements, max_chars)
        res.latency_s = round(time.time() - t0, 2)
        res.usage = self.llm.usage_since(snap)
        return res

    def _retrieve_and_answer(self, tree, question, query, qtype, history, rules, max_refinements, max_chars):
        tried: set[str] = set()
        chunks: list[Chunk] = []
        thinking: list[str] = []
        hint, gen, refinements = None, None, 0
        for attempt in range(max_refinements + 1):
            sr = self.search.search(query, tree, MAX_NODES_BY_TYPE.get(qtype, 4), rules, tried, hint)
            new_ids = [i for i in sr.node_ids if i not in tried]
            if attempt > 0 and not new_ids:
                break
            thinking.append(sr.thinking)
            tried |= set(new_ids)
            seen = {c.node_id for c in chunks}
            chunks += retrieve(tree, new_ids, max_chars, True, seen)
            gen = self.generator.generate(question, chunks, history)
            if gen.sufficient:
                break
            hint, refinements = gen.missing or "the answer", refinements + 1
        gen = gen or self.generator.generate(question, chunks, history)
        used = [c for c in chunks if c.node_id in set(gen.used_node_ids)] or chunks
        return RAGResult(gen.answer, [c.to_dict() for c in used], [c.to_dict() for c in chunks],
                         " | ".join(t for t in thinking if t), query, qtype, refinements, gen.sufficient)

    # -------------------------------------------------------------- summarising
    def summarize(self, tree: DocumentTree, node_id: str | None = None) -> str:
        if node_id is None:
            parts = "\n".join(f"- {n.title} (pp.{n.start_page}-{n.end_page}): {n.summary}" for n in tree.nodes)
            prompt = f"""TASK: summarize_document
Write a structured summary of the document "{tree.doc_name}" from its section summaries below.
Start with a 2-3 sentence overview, then cover the main parts, citing page ranges like (pp.3-7).
Use only the information given.

{parts[:30000]}"""
        else:
            chunks = retrieve(tree, [node_id], 24000, True)
            if not chunks:
                return "Section not found."
            body = "\n\n".join(f"{c.header()}\n{c.text}" for c in chunks)
            prompt = f"""TASK: summarize_section
Summarize the following section of "{tree.doc_name}" clearly and concisely, citing pages as (p.X).
Use only this text.

{body}"""
        return self.llm.generate(prompt).strip()


def n_to_src(n) -> dict:
    return {"node_id": n.node_id, "title": n.title, "path": n.title,
            "start_page": n.start_page, "end_page": n.end_page}
