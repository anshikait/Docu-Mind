"""Retrieval metrics are page-based, so they work across systems (tree nodes vs vector chunks)
whose IDs differ. Gold = pages that contain the answer."""
from __future__ import annotations
import re

Range = tuple[int, int]


def _hit(rng: Range, gold: set[int]) -> bool:
    return any(rng[0] <= p <= rng[1] for p in gold)


def precision_at_k(ranges: list[Range], gold: set[int], k: int) -> float:
    top = ranges[:k]
    return sum(_hit(r, gold) for r in top) / len(top) if top else 0.0


def recall_at_k(ranges: list[Range], gold: set[int], k: int) -> float:
    if not gold:
        return 0.0
    covered = {p for p in gold if any(r[0] <= p <= r[1] for r in ranges[:k])}
    return len(covered) / len(gold)


def mrr(ranges: list[Range], gold: set[int]) -> float:
    for i, r in enumerate(ranges, 1):
        if _hit(r, gold):
            return 1 / i
    return 0.0


_CITE = re.compile(r"pp?\.\s*(\d+)(?:\s*[\u2013\-]\s*(\d+))?", re.I)


def cited_pages(answer: str) -> set[int]:
    pages: set[int] = set()
    for a, b in _CITE.findall(answer):
        lo, hi = int(a), int(b or a)
        pages.update(range(lo, min(hi, lo + 30) + 1))
    return pages


def citation_accuracy(answer: str, gold: set[int], tolerance: int = 1) -> float | None:
    """Share of cited pages within `tolerance` pages of a gold page. None if nothing cited."""
    cited = cited_pages(answer)
    if not cited:
        return None
    return sum(any(abs(c - g) <= tolerance for g in gold) for c in cited) / len(cited)


def citation_grounding(answer: str, ranges: list[Range]) -> float | None:
    """Share of cited pages that fall inside a retrieved section (catches invented citations)."""
    cited = cited_pages(answer)
    if not cited:
        return None
    return sum(any(r[0] <= c <= r[1] for r in ranges) for c in cited) / len(cited)
