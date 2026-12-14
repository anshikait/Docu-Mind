# Vectorless-RAG · DocuMind

A **PageIndex-inspired**, fully self-controlled vectorless RAG system: build a hierarchical tree of a PDF,
let an LLM *reason over the tree* to pick sections, and answer with section and page citations.
No embeddings, no vector database, no PageIndex/OpenAI API.

```
PDF -> PyMuPDF (text + fonts + page map) -> structure (embedded TOC | font headings | LLM outline | page groups)
    -> tree JSON (node_id, title, pages, summary, text) -> query analysis (rewrite + route)
    -> LLM tree search (+ expert rules) -> node text retrieval -> grounded, cited answer (+ refinement loop)
```

## Quick start
```bash
git clone https://github.com/<you>/Vectorless-RAG && cd Vectorless-RAG
pip install -r requirements.txt
cp .env.example .env          # add GEMINI_API_KEY (or HF_TOKEN); never commit .env
streamlit run app/streamlit_app.py
```
Colab: open `notebooks/00_colab_quickstart.ipynb` (keys via Colab Secrets).
Python:
```python
from src.pipeline import VectorlessRAG
rag = VectorlessRAG()                      # provider from .env; or VectorlessRAG(get_llm("huggingface"))
tree = rag.index("paper.pdf")              # cached by file hash
res = rag.ask(tree, "Explain self-attention")
print(res.answer, res.sources)
```
API backend: `uvicorn api.main:app --reload`. Tests: `pytest` (offline, uses a fake LLM).

## Layout
| Path | Role |
|---|---|
| `src/ingestion` | PDF loading (page text, font info, optional OCR), heading detection |
| `src/indexing` | tree schema, builder, JSON storage |
| `src/retrieval` | query analysis, LLM tree search, expert rules, node retriever |
| `src/generation` | grounded answer + citations + sufficiency check |
| `src/llm` | `BaseLLM` + Gemini and Hugging Face clients (swap with `get_llm`) |
| `src/evaluation` | metrics, vector-RAG baseline, evaluator + report |
| `app/` | Streamlit UI · `api/` FastAPI backend |

## Features by phase
1. **Ingestion**: page-accurate text, font sizes, metadata, embedded TOC, scanned-PDF detection (`needs_ocr`; `ocr=True` uses Tesseract if installed).
2. **Tree**: strategy cascade per document: embedded outline -> font heuristics -> LLM outline -> page groups. Document type (paper / notes / report / manual) is auto-classified and shapes prompts and expert rules. Node text is stored per node (own text only); page ranges come from character offsets.
3. **Search**: compact tree (titles, pages, summaries) goes to the LLM, which returns node IDs. Hallucinated IDs are dropped.
4. **Answers**: context-only prompting, `(Section, p.X)` citations, "not found" handling, multi-turn follow-ups via query rewriting.
5. **Advanced**: expert-guided rules (`src/retrieval/expert_rules.py`, or custom rules in the UI), query-type routing (comparison gets more nodes; overview goes to a document summary), and a refinement loop that re-searches when the answer reports missing information.
6. **Evaluation**: Recall@K, Precision@K, MRR (page-based so tree and vector systems are comparable), LLM-judged correctness and faithfulness, citation accuracy/grounding, latency, tokens/cost, plus a vector baseline.
7. **UI**: upload several PDFs, pick one, chat, clickable page citations with page preview, summaries per document/section, tree explorer.

## Evaluating
Create `data/evaluation_dataset/my_dataset.json` (schema in `example_dataset.json`: pdf, category, question,
reference_answer, relevant_pages). Write the gold pages yourself; judging retrieval needs ground truth you trust.
```python
from src.evaluation.evaluator import run_evaluation, TreeSystem
from src.evaluation.vector_baseline import VectorRAG
run_evaluation("data/evaluation_dataset/my_dataset.json", [TreeSystem(rag), VectorRAG(llm)], judge_llm)
```
Outputs `evaluation_results/results.csv` and `report.md` (overall, per category, retrieval failures).
Use the same LLM for both systems, and a judge model different from the answering model where possible. Set `PRICE_IN_PER_M` / `PRICE_OUT_PER_M` in `.env` for the cost column.

## Known limitations
- Tree quality depends on structure detection; font heuristics can miss headings in slide-style or two-column PDFs (check `structure_source` in the UI's Tree tab).
- Very large PDFs (400+ nodes) get shorter summaries in the search prompt; beyond a few hundred pages you would add a two-level search.
- Scanned PDFs need OCR (Tesseract); diagram understanding is not implemented.
- Token counts come from provider usage metadata when available, else a chars/4 estimate.
- Published PageIndex accuracy numbers are the vendor's own; measure on your documents.

## Security
Keep keys in `.env` / Colab Secrets / HF Spaces secrets. `.gitignore` excludes `.env`, `storage/`, and PDFs outside `data/sample_pdfs/`.

## Deploy to Hugging Face Spaces
Create a Streamlit Space, push this repo, set `GEMINI_API_KEY` (or `HF_TOKEN`) as a Space secret, and set the app file to `app/streamlit_app.py`.
