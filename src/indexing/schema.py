from __future__ import annotations
from datetime import datetime, timezone
from pydantic import BaseModel, Field


class Node(BaseModel):
    node_id: str
    title: str
    level: int = 1
    start_page: int            # first page of the whole section (incl. subsections)
    end_page: int              # last page of the whole section
    text_start_page: int       # pages of this node's OWN text (before first child)
    text_end_page: int
    summary: str = ""
    text: str = ""             # own text only; children hold theirs
    children: list["Node"] = Field(default_factory=list)


class DocumentTree(BaseModel):
    doc_id: str
    doc_name: str
    doc_type: str = "other"
    description: str = ""
    num_pages: int
    structure_source: str = ""   # embedded_toc | font_heuristics | llm_outline | page_groups
    created_at: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    nodes: list[Node] = Field(default_factory=list)

    def iter_nodes(self):
        stack = list(reversed(self.nodes))
        while stack:
            n = stack.pop()
            yield n
            stack.extend(reversed(n.children))

    def node_index(self) -> dict[str, Node]:
        return {n.node_id: n for n in self.iter_nodes()}

    def compact(self, summary_chars: int = 200) -> list[dict]:
        """Token-cheap view of the tree for the LLM: no body text."""
        def conv(n: Node) -> dict:
            d = {"node_id": n.node_id, "title": n.title,
                 "pages": f"{n.start_page}-{n.end_page}",
                 "summary": n.summary[:summary_chars]}
            if n.children:
                d["children"] = [conv(c) for c in n.children]
            return d
        return [conv(n) for n in self.nodes]

    def outline(self) -> str:
        return "\n".join(f"{'  ' * (n.level - 1)}[{n.node_id}] {n.title} (p.{n.start_page}-{n.end_page})"
                         for n in self.iter_nodes())
