"""Phase 1: PDF ingestion with PyMuPDF. Keeps page numbers and font info."""
from __future__ import annotations
import re
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf as fitz  # PyMuPDF


@dataclass
class Line:
    text: str
    size: float
    bold: bool
    page: int


@dataclass
class PDFDocument:
    path: str
    name: str
    pages: list[str]                      # pages[i] = text of page i+1
    lines: list[Line] = field(default_factory=list)
    toc: list[tuple[int, str, int]] = field(default_factory=list)  # (level, title, page)
    metadata: dict = field(default_factory=dict)

    @property
    def num_pages(self) -> int:
        return len(self.pages)

    @property
    def needs_ocr(self) -> bool:
        """True if the PDF looks scanned (almost no extractable text)."""
        return sum(len(p.strip()) for p in self.pages) < 40 * max(self.num_pages, 1)


def load_pdf(path: str | Path, ocr: bool = False) -> PDFDocument:
    """Extract text page by page. ocr=True tries Tesseract OCR on text-less pages
    (requires Tesseract installed); it silently skips if unavailable."""
    path = str(path)
    doc = fitz.open(path)
    pages: list[str] = []
    lines: list[Line] = []
    for i, page in enumerate(doc, start=1):
        text = page.get_text("text", sort=True)
        if ocr and len(text.strip()) < 30:
            try:
                tp = page.get_textpage_ocr(dpi=200, full=True)
                text = page.get_text("text", textpage=tp, sort=True)
            except Exception:
                pass
        pages.append(text)
        for block in page.get_text("dict")["blocks"]:
            if block.get("type") != 0:
                continue
            for ln in block["lines"]:
                spans = [s for s in ln["spans"] if s["text"].strip()]
                if not spans:
                    continue
                txt = re.sub(r"\s+", " ", "".join(s["text"] for s in spans)).strip()
                size = max(s["size"] for s in spans)
                bold = all((s["flags"] & 16) or "bold" in s["font"].lower() for s in spans)
                lines.append(Line(txt, round(size, 1), bool(bold), i))
    toc = [(lvl, t.strip(), pg) for lvl, t, pg in doc.get_toc(simple=True) if pg >= 1]
    meta = {k: v for k, v in (doc.metadata or {}).items() if v}
    doc.close()
    return PDFDocument(path, Path(path).name, pages, lines, toc, meta)


def render_page(pdf_path: str | Path, page: int, zoom: float = 1.6) -> bytes:
    """Render a 1-based page to PNG bytes (for the UI preview)."""
    doc = fitz.open(str(pdf_path))
    try:
        page = max(1, min(page, doc.page_count))
        pix = doc[page - 1].get_pixmap(matrix=fitz.Matrix(zoom, zoom))
        return pix.tobytes("png")
    finally:
        doc.close()
