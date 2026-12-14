"""FastAPI backend (for a future React frontend).  Run:  uvicorn api.main:app --reload"""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel

from src.indexing import tree_storage as store
from src.ingestion.pdf_loader import render_page
from src.pipeline import VectorlessRAG

app = FastAPI(title="DocuMind API")
_rag: VectorlessRAG | None = None


def rag() -> VectorlessRAG:
    global _rag
    if _rag is None:
        _rag = VectorlessRAG()          # provider/model from .env
    return _rag


class AskBody(BaseModel):
    question: str
    history: list[dict] = []


class SummarizeBody(BaseModel):
    node_id: str | None = None


def _tree(doc_id: str):
    if not store.exists(doc_id):
        raise HTTPException(404, "Unknown document")
    return store.load_tree(doc_id)


@app.get("/documents")
def documents():
    return store.list_documents()


@app.post("/documents")
async def upload(file: UploadFile = File(...), doc_type: str = "auto"):
    tmp = Path(tempfile.mkdtemp()) / (file.filename or "upload.pdf")
    tmp.write_bytes(await file.read())
    tree = rag().index(tmp, doc_type=doc_type)
    return {"doc_id": tree.doc_id, "doc_name": tree.doc_name, "doc_type": tree.doc_type}


@app.get("/documents/{doc_id}/tree")
def tree(doc_id: str):
    return _tree(doc_id).model_dump(exclude={"nodes": {"__all__": {"text"}}})


@app.post("/documents/{doc_id}/ask")
def ask(doc_id: str, body: AskBody):
    return rag().ask(_tree(doc_id), body.question, body.history).to_dict()


@app.post("/documents/{doc_id}/summarize")
def summarize(doc_id: str, body: SummarizeBody):
    return {"summary": rag().summarize(_tree(doc_id), body.node_id)}


@app.get("/documents/{doc_id}/pages/{page}")
def page_image(doc_id: str, page: int):
    _tree(doc_id)
    return Response(render_page(store.pdf_path(doc_id), page), media_type="image/png")
