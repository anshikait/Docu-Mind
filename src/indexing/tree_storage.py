"""JSON persistence for trees, metadata and the original PDFs."""
from __future__ import annotations
import hashlib
import json
import shutil
from pathlib import Path

from src import config
from .schema import DocumentTree


def file_hash(path: str | Path) -> str:
    return hashlib.sha1(Path(path).read_bytes()).hexdigest()[:12]


def tree_path(doc_id: str) -> Path:
    return config.TREES_DIR / f"{doc_id}.json"


def pdf_path(doc_id: str) -> Path:
    return config.PDF_DIR / f"{doc_id}.pdf"


def exists(doc_id: str) -> bool:
    return tree_path(doc_id).exists()


def save_pdf(src: str | Path, doc_id: str) -> Path:
    dst = pdf_path(doc_id)
    if not dst.exists():
        shutil.copyfile(src, dst)
    return dst


def save_tree(tree: DocumentTree) -> None:
    tree_path(tree.doc_id).write_text(tree.model_dump_json(indent=2), encoding="utf-8")
    meta = {"doc_id": tree.doc_id, "doc_name": tree.doc_name, "doc_type": tree.doc_type,
            "num_pages": tree.num_pages, "n_nodes": sum(1 for _ in tree.iter_nodes()),
            "structure_source": tree.structure_source, "indexed_at": tree.created_at}
    (config.META_DIR / f"{tree.doc_id}.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def load_tree(doc_id: str) -> DocumentTree:
    return DocumentTree.model_validate_json(tree_path(doc_id).read_text(encoding="utf-8"))


def list_documents() -> list[dict]:
    docs = [json.loads(p.read_text(encoding="utf-8")) for p in config.META_DIR.glob("*.json")]
    return sorted(docs, key=lambda d: d.get("indexed_at", ""), reverse=True)


def delete_document(doc_id: str) -> None:
    for p in (tree_path(doc_id), config.META_DIR / f"{doc_id}.json", pdf_path(doc_id)):
        p.unlink(missing_ok=True)
