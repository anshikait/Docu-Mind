"""Traditional vector-RAG baseline (chunk -> embed -> cosine top-k) for fair comparison.
Uses the same LLM + answer prompt as the tree system; only retrieval differs."""
from __future__ import annotations
import time

import numpy as np

from src.generation.answer_generator import AnswerGenerator
from src.ingestion.pdf_loader import load_pdf
from src.llm.base import BaseLLM
from src.pipeline import RAGResult
from src.retrieval.node_retriever import Chunk


class VectorRAG:
    name = "vector"

    def __init__(self, llm: BaseLLM, model_name: str = "sentence-transformers/all-MiniLM-L6-v2",
                 chunk_chars: int = 1000, overlap: int = 150, k: int = 5):
        self.llm, self.model_name = llm, model_name
        self.chunk_chars, self.overlap, self.k = chunk_chars, overlap, k
        self.generator = AnswerGenerator(llm)
        self._embedder = None
        self.chunks: list[Chunk] = []
        self.matrix: np.ndarray | None = None

    @property
    def embedder(self):
        if self._embedder is None:
            from sentence_transformers import SentenceTransformer
            self._embedder = SentenceTransformer(self.model_name)
        return self._embedder

    def prepare(self, pdf_path: str) -> None:
        pdf = load_pdf(pdf_path)
        self.chunks = []
        step = self.chunk_chars - self.overlap
        for p, text in enumerate(pdf.pages, 1):
            for s in range(0, max(len(text), 1), step):
                piece = text[s:s + self.chunk_chars].strip()
                if len(piece) > 40:
                    self.chunks.append(Chunk(f"c{len(self.chunks):05d}", f"chunk p.{p}", "", p, p, piece))
        self.matrix = self.embedder.encode([c.text for c in self.chunks], normalize_embeddings=True)

    def answer(self, question: str) -> RAGResult:
        t0, snap = time.time(), self.llm.snapshot()
        q = self.embedder.encode([question], normalize_embeddings=True)[0]
        top = np.argsort(-(self.matrix @ q))[: self.k]
        chunks = [self.chunks[i] for i in top]
        gen = self.generator.generate(question, chunks)
        return RAGResult(gen.answer, [c.to_dict() for c in chunks], [c.to_dict() for c in chunks],
                         "", question, "vector", 0, gen.sufficient,
                         round(time.time() - t0, 2), self.llm.usage_since(snap))
