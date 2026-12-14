"""Fetch original text of selected nodes (with page info), within a context budget."""
from __future__ import annotations
from dataclasses import dataclass, asdict

from src.indexing.schema import DocumentTree, Node

CONTAINER_TEXT_LIMIT = 1500   # parents with less own text than this are treated as containers


@dataclass
class Chunk:
    node_id: str
    title: str
    path: str
    start_page: int
    end_page: int
    text: str

    def header(self) -> str:
        pages = (f"p.{self.start_page}" if self.start_page == self.end_page
                 else f"pp.{self.start_page}\u2013{self.end_page}")
        return f"[node_id={self.node_id} | Section: {self.title} | {pages}]"

    def to_dict(self) -> dict:
        d = asdict(self)
        d.pop("text")
        return d


def _paths(tree: DocumentTree) -> dict[str, str]:
    out: dict[str, str] = {}

    def walk(nodes: list[Node], prefix: list[str]):
        for n in nodes:
            out[n.node_id] = " > ".join(prefix + [n.title])
            walk(n.children, prefix + [n.title])
    walk(tree.nodes, [])
    return out


def retrieve(tree: DocumentTree, node_ids: list[str], max_chars: int = 24000,
             expand_children: bool = True, skip_ids: set[str] | None = None) -> list[Chunk]:
    index, paths = tree.node_index(), _paths(tree)
    seen = set(skip_ids or ())
    chunks: list[Chunk] = []
    budget = max_chars

    def add(n: Node) -> bool:
        nonlocal budget
        if n.node_id in seen or budget <= 0:
            return False
        seen.add(n.node_id)
        text = n.text
        if len(text) > budget:
            text = text[:budget] + " …[truncated]"
        budget -= len(text)
        chunks.append(Chunk(n.node_id, n.title, paths[n.node_id],
                            n.text_start_page, n.text_end_page, text))
        return True

    selected = [index[i] for i in node_ids if i in index]
    for n in selected:
        add(n)
    if expand_children:
        queue = [c for n in selected if len(n.text) < CONTAINER_TEXT_LIMIT for c in n.children]
        while queue and budget > 0:
            c = queue.pop(0)
            add(c)
            if len(c.text) < CONTAINER_TEXT_LIMIT:
                queue.extend(c.children)
    return chunks
