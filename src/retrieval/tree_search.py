"""Phase 3/5: LLM tree search, query analysis (rewrite + routing)."""
from __future__ import annotations
import json
from dataclasses import dataclass, field

from src.indexing.schema import DocumentTree
from src.llm.base import BaseLLM

QUERY_TYPES = ("factual", "definition", "numeric", "comparison", "summary", "overview")


def format_history(history: list[dict] | None, n: int = 6, chars: int = 600) -> str:
    if not history:
        return "(none)"
    return "\n".join(f"{m['role'].capitalize()}: {m['content'][:chars]}" for m in history[-n:])


def analyze_query(llm: BaseLLM, question: str, history: list[dict] | None) -> dict:
    """One call: resolve follow-up references into a standalone query + classify for routing."""
    prompt = f"""TASK: analyze_query
Rewrite the latest user question as a standalone search query (resolve pronouns and references
using the conversation) and classify it. query_type must be one of {list(QUERY_TYPES)}.
Use "overview" ONLY when the user wants a summary/overview of the whole document.

Conversation:
{format_history(history)}

Latest question: {question}
Return JSON: {{"standalone_query": "...", "query_type": "..."}}"""
    try:
        data = llm.generate_json(prompt)
    except Exception:
        data = {}
    qt = data.get("query_type")
    return {"standalone_query": data.get("standalone_query") or question,
            "query_type": qt if qt in QUERY_TYPES else "factual"}


@dataclass
class SearchResult:
    thinking: str = ""
    node_ids: list[str] = field(default_factory=list)


class TreeSearch:
    def __init__(self, llm: BaseLLM):
        self.llm = llm

    def search(self, query: str, tree: DocumentTree, max_nodes: int = 5,
               expert_rules: str = "", exclude: set[str] | None = None,
               hint: str | None = None) -> SearchResult:
        index = tree.node_index()
        exclude = exclude or set()
        summary_chars = 80 if len(index) > 400 else 200
        expert = (f"\nExpert routing rules (follow them):\n{expert_rules}\n" if expert_rules else "")
        excl = (f"\nDo NOT select these already-tried nodes: {sorted(exclude)}\n" if exclude else "")
        hnt = (f"\nThe previously retrieved sections lacked this information: {hint}\n"
               "Look for other sections that may contain it.\n" if hint else "")
        prompt = f"""TASK: select_nodes
You are an expert reading a document's table of contents (a JSON tree) to find the sections that
contain the answer to a query.
Document: {tree.doc_name} ({tree.doc_type}). {tree.description}

Query: {query}

Rules:
- Select at most {max_nodes} node_ids, most relevant first.
- Prefer the most specific nodes; choose a parent only if its whole section is needed.
- If the query spans several topics, select a node for each topic.
{expert}{excl}{hnt}
Document tree:
{json.dumps(tree.compact(summary_chars), indent=1)}

Return JSON: {{"thinking": "<brief reasoning>", "node_list": ["0001"]}}"""
        data = self.llm.generate_json(prompt)
        ids, seen = [], set()
        for i in data.get("node_list", []):
            i = str(i)
            if i in index and i not in exclude and i not in seen:
                ids.append(i)
                seen.add(i)
        return SearchResult(str(data.get("thinking", "")), ids[:max_nodes])
