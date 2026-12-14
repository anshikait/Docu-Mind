# DocuMind — Vectorless RAG

A **PageIndex-inspired vectorless RAG** research workspace built with **React**, **Express**, **TypeScript**, **Firebase (Auth & Firestore)**, and the **Gemini API**.

Instead of splitting PDFs into flat vector chunks, DocuMind organizes each PDF into a **hierarchical concept tree**, lets Gemini reason over the tree structure to locate relevant sections, streams cited answers, and jumps directly to the referenced pages.

```text
PDF -> pdfjs-dist (page text + fonts + embedded TOC) -> optional Gemini OCR fallback
    -> TreeBuilder (embedded TOC | font heuristics | LLM outline | page groups)
    -> Hierarchical Concept Tree (nodes, page spans, summaries, text)
    -> Query analysis -> LLM tree search (+ expert routing rules)
    -> Streamed answer + clickable page citations + traversal trace
```

## Features

- **Three-Pane Research Reader:**
  - **Left Sidebar:** Switch between **Files**, live **Tree** (section hierarchy), and **Chats**, upload PDFs, load sample research papers, or filter your library.
  - **Center PDF Reader:** Multi-tab PDF workspace with zoom controls, page navigation, active concept-path breadcrumbs, and automatic Firestore text fallback if the local PDF cache resets.
  - **Right Assistant & Concept Tree Map:**
    - **Ask:** Streaming answers with collapsible **tree traversal trace** (*how* sections were chosen without vector embeddings) and clickable numbered page citations.
    - **Tree Map:** Interactive visual concept hierarchy showing section summaries, page ranges, matched search nodes, and one-click *Ask about concept* / *Summarize branch* actions.
    - **Summaries & Details:** Document/section summaries plus persisted per-document expert routing rules.
- **Firebase Authentication & Private Persistence:** Google Sign-In gates access; uploaded document metadata, tree nodes, extracted page text, chat threads, custom rules, and evaluation runs are saved per user in **Cloud Firestore** under `users/{uid}/...` with hardened `firestore.rules`.
- **Scanned PDF OCR Fallback:** Automatically extracts text page-by-page using Gemini multimodal PDF ingestion when a scanned PDF has little or no selectable text.
- **Evaluation Lab (Tree RAG vs. Vector RAG):** Benchmark hierarchical tree retrieval against dense cosine-similarity chunking (`gemini-embedding-2`) on `data/evaluation_dataset/my_dataset.json`, producing `evaluation_results/results.csv` and `evaluation_results/report.md` with Recall@K, Precision@K, MRR, citation accuracy/grounding, LLM-judged correctness/faithfulness, latency, and token usage.

## Quick Start (Localhost)

### Prerequisites
- **Node.js 20+**
- A **Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey)

### Setup & Run
```bash
npm install
cp .env.example .env
```

Edit `.env` and add your Gemini API key:
```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-4-hydrogen
EMBEDDING_MODEL=gemini-embedding-2
```

Start the development server (runs both Express API and React/Vite UI on port `3000`):
```bash
npm run dev
```

Open **http://localhost:3000** in your browser and sign in with Google.

### Useful Scripts
| Command | Purpose |
|---|---|
| `npm run dev` | Start Express + Vite dev server on port 3000 |
| `npm run build` | Build the production React bundle into `dist/` |
| `npm start` | Start production server (`NODE_ENV=production tsx server.ts`) |
| `npm run lint` | Run TypeScript typechecking (`tsc --noEmit`) |
| `npm run eval` | Run the CLI Tree RAG vs. Vector RAG evaluation benchmark |

## Project Layout

| Path | Role |
|---|---|
| `client/src/App.tsx` | Three-pane workspace shell, multi-tab state, Firebase Auth & Firestore sync |
| `client/src/components/` | `DocumentWorkspace`, `ConceptTreeExplorer`, `PdfPagePreview`, `EvaluationLab`, `LoginScreen`, `ErrorBoundary` |
| `client/src/services/firestoreService.ts` | Per-user Firestore CRUD for documents, tree nodes, page text, chats, and eval runs |
| `client/src/firebase.ts` | Firebase App, Auth, Firestore initialization & authenticated fetch helper |
| `server.ts` | Express API server, SSE streaming endpoints, static/Vite middleware |
| `server/auth/firebaseAuth.ts` | Server-side Firebase ID token verification (`verifyIdToken`) |
| `server/ingestion/` | `pdfLoader.ts` (`pdfjs-dist` text/fonts/TOC) & `structureExtractor.ts` |
| `server/indexing/` | `treeBuilder.ts` (parallel classification & summarization), `schema.ts`, `treeStorage.ts` |
| `server/retrieval/` | `treeSearch.ts`, `nodeRetriever.ts`, `expertRules.ts` |
| `server/generation/` | `answerGenerator.ts` (grounded Markdown answers, citations, streaming) |
| `server/evaluation/` | `evaluator.ts`, `vectorBaseline.ts`, `metrics.ts` |
| `data/sample_pdfs/` | Built-in sample research & report PDFs |
| `data/evaluation_dataset/` | `my_dataset.json` ground-truth questions and verified `relevant_pages` |
| `firestore.rules` | Firestore security rules enforcing per-user isolation and schema validation |
| `firebase-blueprint.json` | Firestore collections & schema blueprint |

## Evaluating Tree RAG vs. Vector RAG

You can run the 6-step benchmark directly from the **Eval Lab** tab in the UI or via CLI:

```bash
npm run eval
```

Outputs are written to:
- `evaluation_results/results.csv`
- `evaluation_results/report.md`

Run summaries are also persisted per user in Firestore when triggered from the UI.

## Deploying to Render

1. Push this repository to GitHub (keep `firebase-applet-config.json` committed; do **not** commit `.env` or `node_modules/`).
2. Create a new **Web Service** on [Render](https://dashboard.render.com) connected to your repo:
   - **Runtime:** `Node`
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
3. Add Environment Variables in Render:
   - `GEMINI_API_KEY` = your Gemini API key
   - `NODE_ENV` = `production`
4. After deployment, copy your `*.onrender.com` domain and add it under **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In works on your live URL.

## Security Notes

- `GEMINI_API_KEY` stays exclusively on the Node.js server; the browser never receives or stores model keys.
- All `/api/documents/*`, `/api/sample-pdfs`, and `/api/evaluation/*` endpoints require a verified Firebase ID token (`Authorization: Bearer <token>`).
- Review `firestore.rules` before broad production sharing to verify all access constraints match your deployment policy.
