"""Phase 2: build the hierarchical tree index (no embeddings)."""
from __future__ import annotations
import bisect
import re

from src.ingestion.pdf_loader import PDFDocument
from src.ingestion.structure_extractor import OutlineItem, detect_headings, outline_from_toc
from src.llm.base import BaseLLM
from .schema import DocumentTree, Node

DOC_TYPES = ("research_paper", "academic_notes", "report", "manual", "other")

DOC_TYPE_HINTS = {
    "research_paper": "Typical sections: Abstract, Introduction, Related Work, Method, Experiments, Results, Limitations, Conclusion, References.",
    "academic_notes": "Lecture/study notes: headings are usually topics, definitions, chapters or lecture titles.",
    "report": "Technical/financial report: executive summary, business sections, financial statements, notes, risk factors, appendices.",
    "manual": "Manual/handbook: chapters, procedures, specifications, troubleshooting.",
    "other": "",
}


class TreeBuilder:
    def __init__(self, llm: BaseLLM | None = None, summarize: bool = True,
                 min_headings: int = 3, summary_batch: int = 8, summary_chars: int = 1500):
        self.llm = llm
        self.summarize = summarize and llm is not None
        self.min_headings = min_headings
        self.summary_batch = summary_batch
        self.summary_chars = summary_chars

    # ------------------------------------------------------------------ public
    def build(self, pdf: PDFDocument, doc_id: str, doc_type: str = "auto") -> DocumentTree:
        description = ""
        if doc_type == "auto":
            doc_type, description = self._classify(pdf) if self.llm else ("other", "")
        items, source = self._outline(pdf, doc_type)
        items = self._normalise(items, pdf.num_pages)
        flat = self._attach_text(pdf, items)
        for i, n in enumerate(flat):
            n.node_id = f"{i:04d}"
        roots = self._nest(flat)
        tree = DocumentTree(doc_id=doc_id, doc_name=pdf.name, doc_type=doc_type,
                            description=description, num_pages=pdf.num_pages,
                            structure_source=source, nodes=roots)
        self._summarize(tree, doc_type)
        return tree

    # --------------------------------------------------------------- structure
    def _outline(self, pdf: PDFDocument, doc_type: str) -> tuple[list[OutlineItem], str]:
        toc = outline_from_toc(pdf)
        if len(toc) >= 2:
            return toc, "embedded_toc"
        heads = detect_headings(pdf)
        if len(heads) >= self.min_headings:
            return heads, "font_heuristics"
        if self.llm:
            try:
                items = self._llm_outline(pdf, doc_type)
                if len(items) >= 2:
                    return items, "llm_outline"
            except Exception:
                pass
        return self._page_groups(pdf), "page_groups"

    def _llm_outline(self, pdf: PDFDocument, doc_type: str) -> list[OutlineItem]:
        out: list[OutlineItem] = []
        step = 30
        for s in range(0, pdf.num_pages, step):
            block = "\n".join(f"<page {p + 1}>\n{pdf.pages[p][:400]}"
                              for p in range(s, min(s + step, pdf.num_pages)))
            prompt = f"""TASK: extract_outline
Below is the beginning of each page of a PDF ({doc_type}). {DOC_TYPE_HINTS.get(doc_type, '')}
Identify real section headings (not running headers/footers). level 1 = chapter/top-level, 2 = section, 3 = subsection.
Use the page where each heading appears. Reproduce the heading text exactly as printed.
Return JSON: {{"headings": [{{"title": "...", "level": 1, "page": 1}}]}}

{block}"""
            data = self.llm.generate_json(prompt)
            for h in data.get("headings", []):
                try:
                    out.append(OutlineItem(int(h["level"]), str(h["title"]), int(h["page"])))
                except (KeyError, ValueError, TypeError):
                    continue
        return out

    @staticmethod
    def _page_groups(pdf: PDFDocument, size: int = 5) -> list[OutlineItem]:
        n = pdf.num_pages
        return [OutlineItem(1, f"Pages {a}\u2013{min(a + size - 1, n)}", a) for a in range(1, n + 1, size)]

    @staticmethod
    def _normalise(items: list[OutlineItem], n_pages: int) -> list[OutlineItem]:
        out, prev = [], 0
        for it in items:
            title = " ".join(it.title.split())
            if not title:
                continue
            level = max(1, min(it.level, prev + 1))
            prev = level
            out.append(OutlineItem(level, title, min(max(it.page, 1), n_pages)))
        return out

    # -------------------------------------------------------------------- text
    def _attach_text(self, pdf: PDFDocument, items: list[OutlineItem]) -> list[Node]:
        n_pages = pdf.num_pages
        full, offsets = "", []
        for t in pdf.pages:
            offsets.append(len(full))
            full += t + "\n"

        def page_of(pos: int) -> int:
            return max(1, min(bisect.bisect_right(offsets, pos), n_pages))

        positions, prev = [], 0
        for it in items:
            ps = offsets[it.page - 1]
            pe = offsets[it.page] if it.page < n_pages else len(full)
            start = max(prev, ps)
            pat = r"\s+".join(re.escape(w) for w in it.title.split())
            m = re.compile(pat, re.I).search(full, start, pe) if start < pe else None
            pos = m.start() if m else start
            positions.append(pos)
            prev = pos

        if positions and positions[0] > 300:      # untitled front matter (cover, abstract, TOC page...)
            items = [OutlineItem(1, "Front Matter", 1)] + items
            positions = [0] + positions

        nodes: list[Node] = []
        for i, it in enumerate(items):
            pos = positions[i]
            own_end = positions[i + 1] if i + 1 < len(items) else len(full)
            span_end = len(full)
            for j in range(i + 1, len(items)):
                if items[j].level <= it.level:
                    span_end = positions[j]
                    break
            nodes.append(Node(
                node_id="", title=it.title, level=it.level,
                start_page=page_of(pos), end_page=page_of(max(span_end - 1, pos)),
                text_start_page=page_of(pos), text_end_page=page_of(max(own_end - 1, pos)),
                text=full[pos:own_end].strip()))
        return nodes

    @staticmethod
    def _nest(flat: list[Node]) -> list[Node]:
        roots: list[Node] = []
        stack: list[Node] = []
        for node in flat:
            while stack and stack[-1].level >= node.level:
                stack.pop()
            (stack[-1].children if stack else roots).append(node)
            stack.append(node)
        return roots

    # --------------------------------------------------------------- LLM steps
    def _classify(self, pdf: PDFDocument) -> tuple[str, str]:
        sample = "\n".join(pdf.pages[:2])[:1800]
        prompt = f"""TASK: classify_document
File name: {pdf.name}
Pages: {pdf.num_pages}
First pages:
{sample}

Classify as one of {list(DOC_TYPES)} and write a one-sentence description of the document.
Return JSON: {{"doc_type": "...", "description": "..."}}"""
        try:
            d = self.llm.generate_json(prompt)
            t = d.get("doc_type", "other")
            return (t if t in DOC_TYPES else "other"), str(d.get("description", ""))
        except Exception:
            return "other", ""

    def _summarize(self, tree: DocumentTree, doc_type: str) -> None:
        nodes = list(tree.iter_nodes())
        for n in nodes:                           # cheap fallback summary
            body = n.text[len(n.title):].strip() if n.text.startswith(n.title) else n.text
            n.summary = " ".join(body.split())[:200]
        if not self.summarize:
            return
        for s in range(0, len(nodes), self.summary_batch):
            batch = nodes[s:s + self.summary_batch]
            parts = []
            for n in batch:
                body = n.text[:self.summary_chars]
                if len(n.text.strip()) < 80 and n.children:
                    body += "\nSubsections: " + "; ".join(c.title for c in n.children)
                parts.append(f"[{n.node_id}] Title: {n.title} | Pages {n.start_page}-{n.end_page}\n{body}")
            prompt = f"""TASK: summarize_sections
Document type: {doc_type}. Write a factual 1-2 sentence summary for each section below, mentioning the
key topics, terms or numbers someone might search for. Do not invent content.
Return JSON: {{"summaries": {{"<node_id>": "<summary>"}}}}

""" + "\n\n".join(parts)
            try:
                sums = self.llm.generate_json(prompt).get("summaries", {})
                for n in batch:
                    if sums.get(n.node_id):
                        n.summary = str(sums[n.node_id])
            except Exception:
                continue
