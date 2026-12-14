import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../firebase";
import type { ChatMessage, DocumentMeta, DocumentTree, EvalRow, TreeNode } from "../types";

export interface EvalRunSummary {
  run_id: string;
  k: number;
  question_count: number;
  tree_recall: number;
  vector_recall: number;
  tree_correctness?: number;
  vector_correctness?: number;
  tree_faithfulness?: number;
  vector_faithfulness?: number;
  report_md: string;
  createdAt?: unknown;
}

const VALID_DOC_TYPES = new Set(["research_paper", "academic_notes", "report", "manual", "other"]);

function safeDocType(t: string): string {
  return VALID_DOC_TYPES.has(t) ? t : "other";
}

function flattenTreeWithParent(nodes: TreeNode[]): Array<{ node: TreeNode; parentId: string; order: number }> {
  const flat: Array<{ node: TreeNode; parentId: string; order: number }> = [];
  let order = 0;
  const walk = (list: TreeNode[], parentId: string) => {
    for (const n of list) {
      flat.push({ node: n, parentId, order: order++ });
      if (n.children?.length) {
        walk(n.children, n.node_id);
      }
    }
  };
  walk(nodes, "");
  return flat;
}

function nestFlatNodes(
  records: Array<{
    node_id: string;
    parent_id: string;
    order: number;
    title: string;
    level: number;
    start_page: number;
    end_page: number;
    text_start_page: number;
    text_end_page: number;
    summary: string;
    text: string;
  }>
): TreeNode[] {
  const sorted = [...records].sort((a, b) => a.order - b.order);
  const byId = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];

  for (const r of sorted) {
    byId.set(r.node_id, {
      node_id: r.node_id,
      title: r.title,
      level: r.level,
      start_page: r.start_page,
      end_page: r.end_page,
      text_start_page: r.text_start_page,
      text_end_page: r.text_end_page,
      summary: r.summary,
      text: r.text,
      children: [],
    });
  }

  for (const r of sorted) {
    const node = byId.get(r.node_id)!;
    if (r.parent_id && byId.has(r.parent_id)) {
      byId.get(r.parent_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, "users", user.uid);
  try {
    const snap = await getDoc(ref);
    const displayName = (user.displayName || user.email?.split("@")[0] || "DocuMind User").slice(0, 160);
    const photoURL = user.photoURL ? user.photoURL.slice(0, 500) : undefined;

    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) payload.photoURL = photoURL;
      await setDoc(ref, payload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoURL) updatePayload.photoURL = photoURL;
      await updateDoc(ref, updatePayload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveDocumentToFirestore(
  uid: string,
  tree: DocumentTree,
  pages: string[],
  customRules = ""
): Promise<void> {
  const docPath = `users/${uid}/documents/${tree.doc_id}`;
  const docRef = doc(db, "users", uid, "documents", tree.doc_id);
  const flatNodes = flattenTreeWithParent(tree.nodes);

  try {
    const existing = await getDoc(docRef);
    const basePayload: Record<string, unknown> = {
      doc_id: tree.doc_id,
      ownerId: uid,
      doc_name: tree.doc_name.slice(0, 260),
      doc_type: safeDocType(tree.doc_type),
      description: (tree.description || "").slice(0, 1000),
      num_pages: tree.num_pages,
      n_nodes: Math.max(1, flatNodes.length),
      structure_source: (tree.structure_source || "page_groups").slice(0, 40),
      updatedAt: serverTimestamp(),
    };
    if (customRules) {
      basePayload.custom_rules = customRules.slice(0, 4000);
    }

    if (!existing.exists()) {
      await setDoc(docRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        doc_type: safeDocType(tree.doc_type),
        description: (tree.description || "").slice(0, 1000),
        custom_rules: customRules.slice(0, 4000),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }

  // Write nodes and pages subcollections in parallel batches of 400
  const writeNodes = async () => {
    const nodesPath = `${docPath}/nodes`;
    try {
      const commits: Promise<void>[] = [];
      for (let i = 0; i < flatNodes.length; i += 400) {
        const batch = writeBatch(db);
        for (const { node, parentId, order } of flatNodes.slice(i, i + 400)) {
          const nodeRef = doc(db, "users", uid, "documents", tree.doc_id, "nodes", node.node_id);
          batch.set(nodeRef, {
            node_id: node.node_id,
            doc_id: tree.doc_id,
            ownerId: uid,
            parent_id: parentId.slice(0, 64),
            order,
            title: (node.title || "Untitled").slice(0, 300),
            level: Math.max(1, Math.min(10, node.level || 1)),
            start_page: Math.max(1, node.start_page || 1),
            end_page: Math.max(1, node.end_page || 1),
            text_start_page: Math.max(1, node.text_start_page || 1),
            text_end_page: Math.max(1, node.text_end_page || 1),
            summary: (node.summary || "").slice(0, 2000),
            text: (node.text || "").slice(0, 120000),
            createdAt: serverTimestamp(),
          });
        }
        commits.push(batch.commit());
      }
      await Promise.all(commits);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, nodesPath);
    }
  };

  const writePages = async () => {
    if (pages.length === 0) return;
    const pagesPath = `${docPath}/pages`;
    try {
      const commits: Promise<void>[] = [];
      for (let i = 0; i < pages.length; i += 400) {
        const batch = writeBatch(db);
        for (let j = i; j < Math.min(i + 400, pages.length); j++) {
          const pageNum = j + 1;
          const pageId = `p${String(pageNum).padStart(4, "0")}`;
          const pageRef = doc(db, "users", uid, "documents", tree.doc_id, "pages", pageId);
          batch.set(pageRef, {
            page_num: pageNum,
            doc_id: tree.doc_id,
            ownerId: uid,
            text: (pages[j] || "").slice(0, 30000),
            createdAt: serverTimestamp(),
          });
        }
        commits.push(batch.commit());
      }
      await Promise.all(commits);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, pagesPath);
    }
  };

  await Promise.all([writeNodes(), writePages()]);
}

export async function listSavedDocuments(uid: string): Promise<DocumentMeta[]> {
  const colPath = `users/${uid}/documents`;
  try {
    const q = query(collection(db, "users", uid, "documents"), where("ownerId", "==", uid), limit(100));
    const snap = await getDocs(q);
    const docs: DocumentMeta[] = snap.docs.map((d) => {
      const data = d.data();
      const createdAt = data.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString();
      return {
        doc_id: String(data.doc_id || d.id),
        doc_name: String(data.doc_name || "Untitled.pdf"),
        doc_type: String(data.doc_type || "other"),
        num_pages: Number(data.num_pages || 1),
        n_nodes: Number(data.n_nodes || 0),
        structure_source: String(data.structure_source || "embedded_toc"),
        indexed_at: createdAt,
      };
    });
    return docs.sort((a, b) => b.indexed_at.localeCompare(a.indexed_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function loadDocumentFromFirestore(
  uid: string,
  docId: string
): Promise<{ tree: DocumentTree; pages: string[]; customRules: string }> {
  const docPath = `users/${uid}/documents/${docId}`;
  try {
    const docSnap = await getDoc(doc(db, "users", uid, "documents", docId));
    if (!docSnap.exists()) {
      throw new Error("Saved document not found.");
    }
    const meta = docSnap.data();

    const nodesSnap = await getDocs(
      query(
        collection(db, "users", uid, "documents", docId, "nodes"),
        where("ownerId", "==", uid),
        limit(2000)
      )
    );
    const nodeRecords = nodesSnap.docs.map((d) => {
      const n = d.data();
      return {
        node_id: String(n.node_id || d.id),
        parent_id: String(n.parent_id || ""),
        order: Number(n.order ?? 0),
        title: String(n.title || ""),
        level: Number(n.level || 1),
        start_page: Number(n.start_page || 1),
        end_page: Number(n.end_page || 1),
        text_start_page: Number(n.text_start_page || 1),
        text_end_page: Number(n.text_end_page || 1),
        summary: String(n.summary || ""),
        text: String(n.text || ""),
      };
    });

    const pagesSnap = await getDocs(
      query(
        collection(db, "users", uid, "documents", docId, "pages"),
        where("ownerId", "==", uid),
        limit(2000)
      )
    );
    const pageRecords = pagesSnap.docs
      .map((d) => ({
        page_num: Number(d.data().page_num || 1),
        text: String(d.data().text || ""),
      }))
      .sort((a, b) => a.page_num - b.page_num);

    const tree: DocumentTree = {
      doc_id: String(meta.doc_id || docId),
      doc_name: String(meta.doc_name || "Document.pdf"),
      doc_type: String(meta.doc_type || "other"),
      description: String(meta.description || ""),
      num_pages: Number(meta.num_pages || 1),
      structure_source: String(meta.structure_source || "embedded_toc"),
      created_at: meta.createdAt?.toDate?.()?.toISOString?.() || new Date().toISOString(),
      nodes: nestFlatNodes(nodeRecords),
    };

    return {
      tree,
      pages: pageRecords.map((p) => p.text),
      customRules: String(meta.custom_rules || ""),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, docPath);
  }
}

export async function updateDocumentCustomRules(
  uid: string,
  docId: string,
  customRules: string
): Promise<void> {
  const docPath = `users/${uid}/documents/${docId}`;
  try {
    await updateDoc(doc(db, "users", uid, "documents", docId), {
      custom_rules: customRules.slice(0, 4000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

async function deleteSubcollection(uid: string, docId: string, subName: string) {
  const snap = await getDocs(
    query(collection(db, "users", uid, "documents", docId, subName), where("ownerId", "==", uid), limit(2000))
  );
  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = writeBatch(db);
    for (const d of snap.docs.slice(i, i + 400)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
}

export async function deleteDocumentFromFirestore(uid: string, docId: string): Promise<void> {
  const docPath = `users/${uid}/documents/${docId}`;
  try {
    await deleteSubcollection(uid, docId, "nodes");
    await deleteSubcollection(uid, docId, "pages");
    await deleteSubcollection(uid, docId, "messages");
    await deleteDoc(doc(db, "users", uid, "documents", docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export async function loadMessagesFromFirestore(uid: string, docId: string): Promise<ChatMessage[]> {
  const msgPath = `users/${uid}/documents/${docId}/messages`;
  try {
    const snap = await getDocs(
      query(
        collection(db, "users", uid, "documents", docId, "messages"),
        where("ownerId", "==", uid),
        limit(200)
      )
    );
    const items = snap.docs.map((d) => {
      const m = d.data();
      return {
        seq: Number(m.seq ?? 0),
        msg: {
          role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
          content: String(m.content || ""),
          sources: Array.isArray(m.sources) ? m.sources : undefined,
          meta: m.meta || undefined,
        } satisfies ChatMessage,
      };
    });
    items.sort((a, b) => a.seq - b.seq);
    return items.map((i) => i.msg);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, msgPath);
  }
}

export async function saveMessageToFirestore(
  uid: string,
  docId: string,
  msg: ChatMessage,
  seq: number
): Promise<void> {
  const messageId = `m_${Date.now()}_${seq}`;
  const msgPath = `users/${uid}/documents/${docId}/messages/${messageId}`;
  try {
    const payload: Record<string, unknown> = {
      message_id: messageId,
      doc_id: docId,
      ownerId: uid,
      role: msg.role,
      content: (msg.content || "").slice(0, 50000),
      seq,
      createdAt: serverTimestamp(),
    };
    if (msg.sources && msg.sources.length > 0) {
      payload.sources = msg.sources.slice(0, 30);
    }
    if (msg.meta) {
      payload.meta = msg.meta;
    }
    await setDoc(doc(db, "users", uid, "documents", docId, "messages", messageId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, msgPath);
  }
}

export async function clearMessagesInFirestore(uid: string, docId: string): Promise<void> {
  const msgPath = `users/${uid}/documents/${docId}/messages`;
  try {
    await deleteSubcollection(uid, docId, "messages");
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, msgPath);
  }
}

function meanNum(vals: Array<number | null | undefined>): number {
  const valid = vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (valid.length === 0) return 0;
  return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(4));
}

export async function saveEvalRunToFirestore(
  uid: string,
  rows: EvalRow[],
  reportMd: string,
  k: number
): Promise<void> {
  const runId = `run_${Date.now()}`;
  const runPath = `users/${uid}/eval_runs/${runId}`;
  const treeRows = rows.filter((r) => r.system === "tree");
  const vecRows = rows.filter((r) => r.system === "vector");
  try {
    await setDoc(doc(db, "users", uid, "eval_runs", runId), {
      run_id: runId,
      ownerId: uid,
      k,
      question_count: Math.max(1, treeRows.length || vecRows.length || rows.length),
      tree_recall: meanNum(treeRows.map((r) => r.recall_at_k)),
      vector_recall: meanNum(vecRows.map((r) => r.recall_at_k)),
      tree_correctness: meanNum(treeRows.map((r) => r.correctness)),
      vector_correctness: meanNum(vecRows.map((r) => r.correctness)),
      tree_faithfulness: meanNum(treeRows.map((r) => r.faithfulness)),
      vector_faithfulness: meanNum(vecRows.map((r) => r.faithfulness)),
      report_md: reportMd.slice(0, 60000),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, runPath);
  }
}

export async function listEvalRunsFromFirestore(uid: string): Promise<EvalRunSummary[]> {
  const runPath = `users/${uid}/eval_runs`;
  try {
    const snap = await getDocs(
      query(collection(db, "users", uid, "eval_runs"), where("ownerId", "==", uid), limit(25))
    );
    const list = snap.docs.map((d) => {
      const data = d.data();
      return {
        run_id: String(data.run_id || d.id),
        k: Number(data.k || 5),
        question_count: Number(data.question_count || 0),
        tree_recall: Number(data.tree_recall || 0),
        vector_recall: Number(data.vector_recall || 0),
        tree_correctness: Number(data.tree_correctness || 0),
        vector_correctness: Number(data.vector_correctness || 0),
        tree_faithfulness: Number(data.tree_faithfulness || 0),
        vector_faithfulness: Number(data.vector_faithfulness || 0),
        report_md: String(data.report_md || ""),
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() || "",
      };
    });
    return list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, runPath);
  }
}
