"""Find document structure: embedded outline -> font-based headings."""
from __future__ import annotations
import re
from collections import Counter
from dataclasses import dataclass

from .pdf_loader import PDFDocument


@dataclass
class OutlineItem:
    level: int
    title: str
    page: int


NUMBERED = re.compile(r"^(?:(\d+(?:\.\d+){0,3})\.?|[IVX]{1,5}\.|[A-Z]\.|(?:chapter|section|module)\s+\d+\b[:.]?)\s+\S",
                      re.I)
NUM_DEPTH = re.compile(r"^(\d+(?:\.\d+){0,3})")


def outline_from_toc(pdf: PDFDocument) -> list[OutlineItem]:
    return [OutlineItem(lvl, t, pg) for lvl, t, pg in pdf.toc]


def detect_headings(pdf: PDFDocument, max_items: int = 400) -> list[OutlineItem]:
    """Heuristic heading detection: lines noticeably larger than body text, or bold
    numbered lines ('3.2 Method'). Repeating headers/footers are ignored."""
    if not pdf.lines:
        return []
    weight: Counter = Counter()
    for ln in pdf.lines:
        weight[round(ln.size * 2) / 2] += len(ln.text)
    body = weight.most_common(1)[0][0]

    page_hits: Counter = Counter()
    for ln in pdf.lines:
        page_hits[ln.text.lower()] += 1
    repeated_threshold = max(3, int(0.3 * pdf.num_pages))

    cands: list[tuple[OutlineItem, float]] = []
    for ln in pdf.lines:
        t = ln.text
        if not (3 <= len(t) <= 100):
            continue
        if page_hits[t.lower()] >= repeated_threshold:
            continue
        if sum(c.isalpha() for c in t) / len(t) < 0.5:
            continue
        if re.fullmatch(r"(page\s*)?\d+(\s*/\s*\d+)?", t, re.I):
            continue
        numbered = bool(NUMBERED.match(t))
        larger = ln.size >= body + 1.0
        bold_numbered = ln.bold and ln.size >= body - 0.1 and numbered and len(t) <= 80
        if not (larger or bold_numbered):
            continue
        if t.endswith((".", ",", ";")) and not numbered:
            continue
        cands.append((OutlineItem(1, t, ln.page), round(ln.size * 2) / 2))

    sizes = sorted({s for _, s in cands}, reverse=True)
    items = []
    for it, size in cands[:max_items]:
        level = min(sizes.index(size) + 1, 4)
        m = NUM_DEPTH.match(it.title)
        if m:
            level = min(m.group(1).count(".") + 1, 4)
        it.level = level
        items.append(it)
    return items
