import streamlit as st


def pages_label(s: dict) -> str:
    a, b = s["start_page"], s["end_page"]
    return f"p.{a}" if a == b else f"pp.{a}\u2013{b}"


def go_to_page(p: int):
    st.session_state["preview_page"] = int(p)


def render_sources(sources: list[dict], key_prefix: str):
    """Clickable page references: each button jumps the preview pane to that page."""
    if not sources:
        return
    st.caption("Sources")
    cols = st.columns(min(len(sources), 3))
    for i, s in enumerate(sources):
        cols[i % len(cols)].button(f"\U0001F4C4 {s['title'][:40]} \u00b7 {pages_label(s)}",
                                   key=f"{key_prefix}_{i}", on_click=go_to_page,
                                   args=(s["start_page"],), help=s.get("path", ""))


def outline_markdown(tree) -> str:
    return "\n".join(f"{'    ' * (n.level - 1)}- **{n.title}** \u00b7 pp.{n.start_page}\u2013{n.end_page}"
                     for n in tree.iter_nodes())
