"""Phase 4: grounded answer generation with section + page citations."""
from __future__ import annotations
from dataclasses import dataclass, field

from src.llm.base import BaseLLM
from src.retrieval.node_retriever import Chunk
from src.retrieval.tree_search import format_history


@dataclass
class Generation:
    answer: str
    sufficient: bool = True
    missing: str = ""
    used_node_ids: list[str] = field(default_factory=list)


class AnswerGenerator:
    def __init__(self, llm: BaseLLM):
        self.llm = llm

    def generate(self, question: str, chunks: list[Chunk], history: list[dict] | None = None) -> Generation:
        if not chunks:
            return Generation("I couldn't find a relevant section in this document.", False,
                              "no sections retrieved")
        context = "\n\n---\n\n".join(f"{c.header()}\n{c.text}" for c in chunks)
        prompt = f"""TASK: answer_question
You are a careful document analyst. Answer using ONLY the context sections below; no outside knowledge.
- Cite every claim as (Section Title, p.X) or (Section Title, pp.X\u2013Y) using the section headers.
- If the context does not contain the answer, say so plainly, set "sufficient" to false and describe
  what is missing in "missing". If it only partly answers, answer what you can and set "sufficient" to false.
- Be concise and precise; use Markdown lists/tables when helpful.

Conversation so far:
{format_history(history)}

Question: {question}

Context:
{context}

Return JSON: {{"answer": "<markdown answer with citations>", "sufficient": true, "missing": "", "used_node_ids": ["0001"]}}"""
        try:
            d = self.llm.generate_json(prompt)
            return Generation(str(d.get("answer", "")).strip() or "(empty answer)",
                              bool(d.get("sufficient", True)), str(d.get("missing", "")),
                              [str(i) for i in d.get("used_node_ids", [])])
        except Exception:
            text = self.llm.generate(prompt.split("Return JSON:")[0] + "\nAnswer:")
            return Generation(text.strip())
