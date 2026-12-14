"""DocuMind - chat with any PDF using vectorless (tree-based) RAG.
Run:  streamlit run app/streamlit_app.py"""
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import streamlit as st

from app.components.widgets import go_to_page, outline_markdown, render_sources
from src import config
from src.indexing import tree_storage as store
from src.ingestion.pdf_loader import render_page
from src.llm import get_llm
from src.pipeline import VectorlessRAG

st.set_page_config(page_title="DocuMind", page_icon="\U0001F4D1", layout="wide")
ss = st.session_state
ss.setdefault("chats", {})
ss.setdefault("summaries", {})
ss.setdefault("preview_page", 1)


@st.cache_resource
def get_rag(provider: str, model: str, key: str, use_expert: bool) -> VectorlessRAG:
    return VectorlessRAG(get_llm(provider, model or None, key or None), use_expert=use_expert)


# ------------------------------------------------------------------ sidebar
with st.sidebar:
    st.title("\U0001F4D1 DocuMind")
    st.caption("Understand your documents, one question at a time.")
    provider = st.selectbox("LLM provider", ["gemini", "huggingface"])
    default_model = config.GEMINI_MODEL if provider == "gemini" else config.HF_MODEL
    model = st.text_input("Model", default_model)
    env_key = config.GEMINI_API_KEY if provider == "gemini" else config.HF_TOKEN
    key = st.text_input("API key (kept in memory only)", type="password",
                        placeholder="from .env" if env_key else "required") or (env_key or "")
    use_expert = st.toggle("Expert-guided retrieval", True,
                           help="Injects document-type routing rules into tree search.")
    custom_rules = st.text_area("Custom expert rules (optional)", height=90,
                                placeholder="- If the query mentions X -> look in section Y")
    st.divider()

    doc_type = st.selectbox("Document type", ["auto", "research_paper", "academic_notes", "report", "manual", "other"])
    uploads = st.file_uploader("Upload PDFs", type="pdf", accept_multiple_files=True)
    if uploads and st.button("Index uploaded PDFs", type="primary", use_container_width=True):
        if not key:
            st.error("Add an API key first.")
        else:
            rag_ = get_rag(provider, model, key, use_expert)
            for up in uploads:
                with st.spinner(f"Indexing {up.name}\u2026"):
                    tmp = Path(tempfile.mkdtemp()) / up.name
                    tmp.write_bytes(up.getvalue())
                    try:
                        t = rag_.index(tmp, doc_type=doc_type)
                        ss["active_doc"] = t.doc_id
                    except Exception as e:
                        st.error(f"{up.name}: {e}")
            st.rerun()

    st.subheader("Your documents")
    docs = store.list_documents()
    if not docs:
        st.info("No documents yet.")
    ids = [d["doc_id"] for d in docs]
    if docs:
        if ss.get("active_doc") not in ids:
            ss["active_doc"] = ids[0]
        ss["active_doc"] = st.radio(
            "Select", ids, index=ids.index(ss["active_doc"]), label_visibility="collapsed",
            format_func=lambda i: next(f"{d['doc_name']}  \u00b7 {d['doc_type'].replace('_', ' ')} \u00b7 {d['num_pages']}p"
                                       for d in docs if d["doc_id"] == i))
        if st.button("Delete selected", use_container_width=True):
            store.delete_document(ss["active_doc"])
            ss["chats"].pop(ss["active_doc"], None)
            st.rerun()

doc_id = ss.get("active_doc") if docs else None
if not doc_id:
    st.header("Upload a PDF to begin")
    st.write("Research papers, lecture notes, reports, manuals. No embeddings, no vector database.")
    st.stop()
if not key:
    st.warning("Add your API key in the sidebar to chat.")
    st.stop()

rag = get_rag(provider, model, key, use_expert)
tree = store.load_tree(doc_id)
chat = ss["chats"].setdefault(doc_id, [])
pdf_file = store.pdf_path(doc_id)

# ---------------------------------------------------------------- chat input
prompt = st.chat_input("Ask a question or a follow-up\u2026")
if prompt:
    history = [{"role": m["role"], "content": m["content"]} for m in chat]
    chat.append({"role": "user", "content": prompt})
    try:
        with st.spinner("Navigating the document tree\u2026"):
            res = rag.ask(tree, prompt, history=history, expert_rules=custom_rules.strip() or None)
        chat.append({"role": "assistant", "content": res.answer, "sources": res.sources, "meta": res.to_dict()})
        if res.sources:
            ss["preview_page"] = res.sources[0]["start_page"]
    except Exception as e:
        chat.append({"role": "assistant", "content": f"\u26a0\ufe0f Error: {e}", "sources": []})

# -------------------------------------------------------------------- layout
left, right = st.columns([3, 2], gap="large")

with left:
    st.subheader(tree.doc_name)
    st.caption(f"{tree.doc_type.replace('_', ' ')} \u00b7 {tree.num_pages} pages \u00b7 "
               f"{sum(1 for _ in tree.iter_nodes())} sections \u00b7 structure from {tree.structure_source}")
    t_chat, t_sum, t_tree = st.tabs(["\U0001F4AC Chat", "\U0001F4DD Summaries", "\U0001F333 Tree"])

    with t_chat:
        if not chat:
            st.info("Ask anything about this document. Answers cite section and page.")
        for i, m in enumerate(chat):
            with st.chat_message(m["role"]):
                st.markdown(m["content"])
                if m["role"] == "assistant":
                    render_sources(m.get("sources", []), f"src_{doc_id}_{i}")
                    meta = m.get("meta")
                    if meta:
                        with st.expander("How this was found"):
                            st.write(f"**Search query:** {meta['standalone_query']}  ({meta['query_type']})")
                            st.write(f"**Reasoning:** {meta['thinking']}")
                            st.write("**Retrieved:** " + ", ".join(
                                f"{r['title']} (p.{r['start_page']}\u2013{r['end_page']})" for r in meta["retrieved"]))
                            u = meta["usage"]
                            st.caption(f"{meta['latency_s']}s \u00b7 {u.get('calls', 0)} LLM calls \u00b7 "
                                       f"~{u.get('input_tokens', 0)} in / {u.get('output_tokens', 0)} out tokens \u00b7 "
                                       f"refinements: {meta['refinements']}")
        if chat and st.button("Clear conversation"):
            ss["chats"][doc_id] = []
            st.rerun()

    with t_sum:
        if st.button("Summarize entire document"):
            with st.spinner("Summarizing\u2026"):
                ss["summaries"][(doc_id, None)] = rag.summarize(tree)
        if (doc_id, None) in ss["summaries"]:
            st.markdown(ss["summaries"][(doc_id, None)])
        st.divider()
        top = {n.node_id: n for n in tree.iter_nodes() if n.level <= 2}
        sel = st.selectbox("Summarize a chapter / section", list(top),
                           format_func=lambda i: f"{'  ' * (top[i].level - 1)}{top[i].title} (pp.{top[i].start_page}\u2013{top[i].end_page})")
        if st.button("Summarize section"):
            with st.spinner("Summarizing\u2026"):
                ss["summaries"][(doc_id, sel)] = rag.summarize(tree, sel)
        if (doc_id, sel) in ss["summaries"]:
            st.markdown(ss["summaries"][(doc_id, sel)])

    with t_tree:
        st.markdown(outline_markdown(tree))
        nodes = tree.node_index()
        pick = st.selectbox("Inspect a node", list(nodes), format_func=lambda i: f"[{i}] {nodes[i].title}")
        n = nodes[pick]
        st.write(f"**Pages:** {n.start_page}\u2013{n.end_page}  \u00b7  **Own text:** {len(n.text)} chars")
        st.write(f"**Summary:** {n.summary}")
        st.button("Show page in preview", on_click=go_to_page, args=(n.start_page,))
        with st.expander("Extracted text"):
            st.text(n.text[:4000])

with right:
    st.subheader("Page preview")
    page = st.number_input("Page", 1, tree.num_pages, key="preview_page")
    if pdf_file.exists():
        st.image(render_page(pdf_file, int(page)), use_container_width=True)
