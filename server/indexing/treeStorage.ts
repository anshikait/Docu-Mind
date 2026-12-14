import crypto from "crypto";
import fs from "fs";
import path from "path";
import { STORAGE_DIR } from "../config.js";
import { type DocumentTree, iterNodes } from "./schema.js";

export interface DocumentMeta {
  doc_id: string;
  doc_name: string;
  doc_type: string;
  num_pages: number;
  n_nodes: number;
  structure_source: string;
  indexed_at: string;
}

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

function assertSafeId(value: string, label: string): string {
  if (!SAFE_ID.test(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return value;
}

function userDirs(uid: string) {
  const safeUid = assertSafeId(uid, "user ID");
  const base = path.resolve(STORAGE_DIR, "users", safeUid);
  if (!base.startsWith(path.resolve(STORAGE_DIR) + path.sep)) {
    throw new Error("Invalid storage path");
  }
  const trees = path.join(base, "trees");
  const meta = path.join(base, "metadata");
  const pdfs = path.join(base, "pdfs");
  for (const d of [trees, meta, pdfs]) {
    fs.mkdirSync(d, { recursive: true });
  }
  return { base, trees, meta, pdfs };
}

export function fileHash(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return crypto.createHash("sha1").update(data).digest("hex").slice(0, 12);
}

export function treePath(uid: string, docId: string): string {
  const { trees } = userDirs(uid);
  const safeDoc = assertSafeId(docId, "document ID");
  const resolved = path.resolve(trees, `${safeDoc}.json`);
  if (!resolved.startsWith(trees + path.sep)) throw new Error("Path traversal blocked");
  return resolved;
}

export function pdfPath(uid: string, docId: string): string {
  const { pdfs } = userDirs(uid);
  const safeDoc = assertSafeId(docId, "document ID");
  const resolved = path.resolve(pdfs, `${safeDoc}.pdf`);
  if (!resolved.startsWith(pdfs + path.sep)) throw new Error("Path traversal blocked");
  return resolved;
}

export function metaPath(uid: string, docId: string): string {
  const { meta } = userDirs(uid);
  const safeDoc = assertSafeId(docId, "document ID");
  const resolved = path.resolve(meta, `${safeDoc}.json`);
  if (!resolved.startsWith(meta + path.sep)) throw new Error("Path traversal blocked");
  return resolved;
}

export function exists(uid: string, docId: string): boolean {
  return fs.existsSync(treePath(uid, docId));
}

export function savePdf(uid: string, srcPath: string, docId: string): string {
  const dst = pdfPath(uid, docId);
  if (!fs.existsSync(dst)) {
    fs.copyFileSync(srcPath, dst);
  }
  return dst;
}

export function saveTree(uid: string, tree: DocumentTree): void {
  fs.writeFileSync(treePath(uid, tree.doc_id), JSON.stringify(tree, null, 2), "utf-8");
  const meta: DocumentMeta = {
    doc_id: tree.doc_id,
    doc_name: tree.doc_name,
    doc_type: tree.doc_type,
    num_pages: tree.num_pages,
    n_nodes: iterNodes(tree).length,
    structure_source: tree.structure_source,
    indexed_at: tree.created_at,
  };
  fs.writeFileSync(metaPath(uid, tree.doc_id), JSON.stringify(meta, null, 2), "utf-8");
}

export function loadTree(uid: string, docId: string): DocumentTree {
  const raw = fs.readFileSync(treePath(uid, docId), "utf-8");
  return JSON.parse(raw) as DocumentTree;
}

export function listDocuments(uid: string): DocumentMeta[] {
  const { meta } = userDirs(uid);
  const files = fs.readdirSync(meta).filter((f) => f.endsWith(".json"));
  const docs: DocumentMeta[] = [];
  for (const f of files) {
    try {
      const raw = fs.readFileSync(path.join(meta, f), "utf-8");
      docs.push(JSON.parse(raw) as DocumentMeta);
    } catch {
      // ignore corrupted metadata
    }
  }
  return docs.sort((a, b) => (b.indexed_at || "").localeCompare(a.indexed_at || ""));
}

export function deleteDocument(uid: string, docId: string): void {
  for (const p of [treePath(uid, docId), metaPath(uid, docId), pdfPath(uid, docId)]) {
    if (fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
}
