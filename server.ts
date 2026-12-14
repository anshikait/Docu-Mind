import fs from "fs";
import os from "os";
import path from "path";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { createServer as createViteServer } from "vite";
import { type AuthedRequest, requireAuth } from "./server/auth/firebaseAuth.js";
import {
  EMBEDDING_MODEL,
  EVAL_DATASET_PATH,
  EVAL_OUT_DIR,
  GEMINI_MODEL,
  getGeminiApiKey,
  ROOT,
  SAMPLE_PDFS_DIR,
} from "./server/config.js";
import { type DatasetItem, runEvaluation, TreeSystem } from "./server/evaluation/evaluator.js";
import { VectorRAG } from "./server/evaluation/vectorBaseline.js";
import type { DocumentTree } from "./server/indexing/schema.js";
import * as store from "./server/indexing/treeStorage.js";
import { GeminiLLM, LLMConfigError } from "./server/llm/geminiClient.js";
import { VectorlessRAG } from "./server/pipeline.js";
import { ensureSampleAssets } from "./server/seedSamples.js";

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

function paramStr(val: string | string[] | undefined): string {
  return Array.isArray(val) ? val[0] || "" : val || "";
}

function loadTreeOr404(uid: string, docId: string): DocumentTree {
  if (!store.exists(uid, docId)) {
    const err = new Error("Document not cached on server. Syncing from Firestore...") as Error & {
      status?: number;
    };
    err.status = 404;
    throw err;
  }
  return store.loadTree(uid, docId);
}

function resolveTree(uid: string, docId: string, fallbackTree?: DocumentTree): DocumentTree {
  if (store.exists(uid, docId)) {
    return store.loadTree(uid, docId);
  }
  if (fallbackTree && fallbackTree.doc_id === docId) {
    store.saveTree(uid, fallbackTree);
    return fallbackTree;
  }
  const err = new Error("Document not found") as Error & { status?: number };
  err.status = 404;
  throw err;
}

async function startServer() {
  await ensureSampleAssets();

  const app = express();
  app.use(express.json({ limit: "25mb" }));

  // ------------------------------------------------------------------ health
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(getGeminiApiKey()),
      model: GEMINI_MODEL,
      embeddingModel: EMBEDDING_MODEL,
    });
  });

  // ------------------------------------------------ protected document APIs
  app.get("/api/documents", requireAuth, (req: AuthedRequest, res) => {
    res.json(store.listDocuments(req.uid!));
  });

  app.get("/api/sample-pdfs", requireAuth, (_req, res) => {
    const files = fs.existsSync(SAMPLE_PDFS_DIR)
      ? fs
          .readdirSync(SAMPLE_PDFS_DIR)
          .filter((f) => f.toLowerCase().endsWith(".pdf"))
          .map((f) => ({
            name: f,
            relativePath: `data/sample_pdfs/${f}`,
          }))
      : [];
    res.json(files);
  });

  app.post("/api/documents/seed", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const uid = req.uid!;
      const { filename, docType = "auto", summarize = true } = (req.body || {}) as {
        filename?: string;
        docType?: string;
        summarize?: boolean;
      };
      const files = fs
        .readdirSync(SAMPLE_PDFS_DIR)
        .filter((f) => f.toLowerCase().endsWith(".pdf"));
      const targets = filename ? files.filter((f) => f === filename) : files;
      if (targets.length === 0) {
        return res.status(404).json({ error: "Sample PDF not found." });
      }
      const indexed = await Promise.all(
        targets.map((f) =>
          new VectorlessRAG(new GeminiLLM()).indexWithPages(path.join(SAMPLE_PDFS_DIR, f), {
            uid,
            docType,
            summarize,
          })
        )
      );
      res.json({ indexed });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/documents", requireAuth, upload.single("file"), async (req: AuthedRequest, res, next) => {
    let tmpDir: string | null = null;
    try {
      const uid = req.uid!;
      if (!req.file) {
        return res.status(400).json({ error: "Please attach a PDF file." });
      }
      const isPdf =
        req.file.mimetype === "application/pdf" ||
        req.file.originalname.toLowerCase().endsWith(".pdf");
      if (!isPdf) {
        return res.status(400).json({ error: "Only PDF files are supported." });
      }

      const docType = String(req.body?.docType || "auto");
      const summarize = String(req.body?.summarize ?? "true") !== "false";
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "documind-"));
      const safeName = path.basename(req.file.originalname || "upload.pdf");
      const tmpPath = path.join(tmpDir, safeName);
      fs.writeFileSync(tmpPath, req.file.buffer);

      const rag = new VectorlessRAG(new GeminiLLM());
      const { tree, pages } = await rag.indexWithPages(tmpPath, { uid, docType, summarize });
      res.json({ tree, pages });
    } catch (err) {
      next(err);
    } finally {
      if (tmpDir && fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });

  app.post("/api/documents/:docId/sync-tree", requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const uid = req.uid!;
      const docId = paramStr(req.params.docId);
      const { tree } = (req.body || {}) as { tree?: DocumentTree };
      if (!tree || tree.doc_id !== docId) {
        return res.status(400).json({ error: "Valid DocumentTree matching docId is required." });
      }
      store.saveTree(uid, tree);
      res.json({ synced: tree.doc_id });
    } catch (err) {
      next(err);
    }
  });

  app.delete("/api/documents/:docId", requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const docId = paramStr(req.params.docId);
      store.deleteDocument(req.uid!, docId);
      res.json({ deleted: docId });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/documents/:docId/tree", requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const tree = loadTreeOr404(req.uid!, paramStr(req.params.docId));
      res.json(tree);
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/documents/:docId/pdf", requireAuth, (req: AuthedRequest, res, next) => {
    try {
      const uid = req.uid!;
      const pdfFile = store.pdfPath(uid, paramStr(req.params.docId));
      if (!fs.existsSync(pdfFile)) {
        return res.status(404).json({ error: "PDF binary not in ephemeral cache." });
      }
      res.setHeader("Content-Type", "application/pdf");
      res.sendFile(pdfFile);
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/documents/:docId/ask", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const uid = req.uid!;
      const {
        question,
        history = [],
        useExpert = true,
        customRules = "",
        tree: fallbackTree,
      } = (req.body || {}) as {
        question?: string;
        history?: Array<{ role: string; content: string }>;
        useExpert?: boolean;
        customRules?: string;
        tree?: DocumentTree;
      };
      if (!question || !question.trim()) {
        return res.status(400).json({ error: "Question is required." });
      }
      const tree = resolveTree(uid, paramStr(req.params.docId), fallbackTree);
      const rag = new VectorlessRAG(new GeminiLLM(), Boolean(useExpert));
      const result = await rag.ask(tree, question.trim(), {
        history,
        expertRules: customRules.trim() ? customRules.trim() : null,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/documents/:docId/ask-stream", requireAuth, async (req: AuthedRequest, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");

    const sendEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      const uid = req.uid!;
      const {
        question,
        history = [],
        useExpert = true,
        customRules = "",
        tree: fallbackTree,
      } = (req.body || {}) as {
        question?: string;
        history?: Array<{ role: string; content: string }>;
        useExpert?: boolean;
        customRules?: string;
        tree?: DocumentTree;
      };
      if (!question || !question.trim()) {
        sendEvent({ type: "error", error: "Question is required." });
        res.end();
        return;
      }
      const tree = resolveTree(uid, paramStr(req.params.docId), fallbackTree);
      const rag = new VectorlessRAG(new GeminiLLM(), Boolean(useExpert));
      await rag.askStream(
        tree,
        question.trim(),
        {
          history,
          expertRules: customRules.trim() ? customRules.trim() : null,
        },
        (ev) => sendEvent(ev)
      );
      res.end();
    } catch (err) {
      sendEvent({
        type: "error",
        error: err instanceof Error ? err.message : "Streaming request failed",
      });
      res.end();
    }
  });

  app.post("/api/documents/:docId/summarize", requireAuth, async (req: AuthedRequest, res, next) => {
    try {
      const uid = req.uid!;
      const { nodeId = null, tree: fallbackTree } = (req.body || {}) as {
        nodeId?: string | null;
        tree?: DocumentTree;
      };
      const tree = resolveTree(uid, paramStr(req.params.docId), fallbackTree);
      const rag = new VectorlessRAG(new GeminiLLM());
      const summary = await rag.summarize(tree, nodeId);
      res.json({ summary });
    } catch (err) {
      next(err);
    }
  });

  // ------------------------------------------------ protected evaluation APIs
  app.get("/api/evaluation/dataset", requireAuth, (_req, res, next) => {
    try {
      const raw = fs.existsSync(EVAL_DATASET_PATH)
        ? fs.readFileSync(EVAL_DATASET_PATH, "utf-8")
        : "[]";
      const items = JSON.parse(raw) as DatasetItem[];
      const samplePdfs = fs.existsSync(SAMPLE_PDFS_DIR)
        ? fs
            .readdirSync(SAMPLE_PDFS_DIR)
            .filter((f) => f.toLowerCase().endsWith(".pdf"))
            .map((f) => `data/sample_pdfs/${f}`)
        : [];
      res.json({
        path: "data/evaluation_dataset/my_dataset.json",
        items,
        samplePdfs,
      });
    } catch (err) {
      next(err);
    }
  });

  app.put("/api/evaluation/dataset", requireAuth, (req, res, next) => {
    try {
      const { items } = (req.body || {}) as { items?: DatasetItem[] };
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "Dataset must be a non-empty array of evaluation items." });
      }
      for (const it of items) {
        if (!it.pdf || !it.question || !Array.isArray(it.relevant_pages)) {
          return res.status(400).json({
            error: "Each item requires pdf, question, and relevant_pages array.",
          });
        }
      }
      fs.writeFileSync(EVAL_DATASET_PATH, JSON.stringify(items, null, 2), "utf-8");
      res.json({ saved: items.length, path: "data/evaluation_dataset/my_dataset.json" });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/evaluation/verify-embedder", requireAuth, async (_req, res, next) => {
    try {
      const vec = new VectorRAG(new GeminiLLM());
      const report = await vec.verifyEmbedder();
      res.json(report);
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/evaluation/results", requireAuth, (_req, res) => {
    const csvPath = path.join(EVAL_OUT_DIR, "results.csv");
    const mdPath = path.join(EVAL_OUT_DIR, "report.md");
    const jsonPath = path.join(EVAL_OUT_DIR, "results.json");
    const csv = fs.existsSync(csvPath) ? fs.readFileSync(csvPath, "utf-8") : "";
    const reportMd = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, "utf-8") : "";
    let rows = [];
    if (fs.existsSync(jsonPath)) {
      try {
        rows = JSON.parse(fs.readFileSync(jsonPath, "utf-8"));
      } catch {
        rows = [];
      }
    }
    res.json({
      exists: Boolean(csv && reportMd),
      rows,
      csv,
      reportMd,
    });
  });

  app.get("/api/evaluation/files/:name", requireAuth, (req, res) => {
    const allowed = new Set(["results.csv", "report.md"]);
    const name = paramStr(req.params.name);
    if (!allowed.has(name)) {
      return res.status(404).json({ error: "File not found" });
    }
    const target = path.join(EVAL_OUT_DIR, name);
    if (!fs.existsSync(target)) {
      return res.status(404).json({ error: `${name} has not been generated yet.` });
    }
    res.download(target, name);
  });

  app.post("/api/evaluation/run", requireAuth, async (req, res, next) => {
    try {
      const {
        k = 5,
        chunkChars = 1000,
        overlap = 150,
        useExpert = true,
      } = (req.body || {}) as {
        k?: number;
        chunkChars?: number;
        overlap?: number;
        useExpert?: boolean;
      };

      const treeLlm = new GeminiLLM();
      const vecLlm = new GeminiLLM();
      const judgeLlm = new GeminiLLM();

      const treeSys = new TreeSystem(new VectorlessRAG(treeLlm, Boolean(useExpert)));
      const vecSys = new VectorRAG(vecLlm, EMBEDDING_MODEL, chunkChars, overlap, k);

      const logs: string[] = [];
      const result = await runEvaluation(
        EVAL_DATASET_PATH,
        [treeSys, vecSys],
        judgeLlm,
        k,
        EVAL_OUT_DIR,
        (msg) => logs.push(msg)
      );

      res.json({ ...result, logs });
    } catch (err) {
      next(err);
    }
  });

  // --------------------------------------------------- Vite / Static serving
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT, "dist");
    app.use(express.static(distDir));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  // ----------------------------------------------------------- Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as Error & { status?: number };
    const status = e instanceof LLMConfigError ? 400 : e.status || 500;
    res.status(status).json({
      error: e.message || "Unexpected server error",
    });
  });

  app.listen(PORT, HOST, () => {
    console.log(`DocuMind running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
