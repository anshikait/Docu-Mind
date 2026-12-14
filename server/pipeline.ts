import fs from "fs";
import { AnswerGenerator, type Generation } from "./generation/answerGenerator.js";
import type { DocumentTree, TreeNode } from "./indexing/schema.js";
import { TreeBuilder } from "./indexing/treeBuilder.js";
import * as store from "./indexing/treeStorage.js";
import { loadPdf } from "./ingestion/pdfLoader.js";
import { GeminiLLM, type UsageStats } from "./llm/geminiClient.js";
import { rulesFor } from "./retrieval/expertRules.js";
import { type Chunk, type ChunkMeta, chunkHeader, chunkToDict, retrieve } from "./retrieval/nodeRetriever.js";
import { analyzeQuery, type HistoryMessage, TreeSearch } from "./retrieval/treeSearch.js";

const MAX_NODES_BY_TYPE: Record<string, number> = {
  factual: 4,
  definition: 3,
  numeric: 4,
  comparison: 8,
  summary: 6,
  overview: 6,
};

export interface RAGResult {
  answer: string;
  sources: ChunkMeta[];
  retrieved: ChunkMeta[];
  thinking: string;
  standalone_query: string;
  query_type: string;
  refinements: number;
  sufficient: boolean;
  latency_s: number;
  usage: UsageStats;
}

export type StreamEvent =
  | { type: "status"; stage: string; message: string }
  | { type: "delta"; text: string }
  | { type: "done"; result: RAGResult };

export function nodeToSource(n: TreeNode): ChunkMeta {
  return {
    node_id: n.node_id,
    title: n.title,
    path: n.title,
    start_page: n.start_page,
    end_page: n.end_page,
  };
}

export class VectorlessRAG {
  readonly llm: GeminiLLM;
  readonly useExpert: boolean;
  private search: TreeSearch;
  private generator: AnswerGenerator;

  constructor(llm?: GeminiLLM, useExpert = true) {
    this.llm = llm || new GeminiLLM();
    this.useExpert = useExpert;
    this.search = new TreeSearch(this.llm);
    this.generator = new AnswerGenerator(this.llm);
  }

  async indexWithPages(
    pdfPath: string,
    opts: { uid?: string; docType?: string; force?: boolean; summarize?: boolean } = {}
  ): Promise<{ tree: DocumentTree; pages: string[] }> {
    const { uid = "shared", docType = "auto", force = false, summarize = true } = opts;
    const docId = store.fileHash(pdfPath);
    if (!force && store.exists(uid, docId)) {
      const existingTree = store.loadTree(uid, docId);
      const cachedPdf = store.pdfPath(uid, docId);
      const pages = fs.existsSync(cachedPdf) ? (await loadPdf(cachedPdf)).pages : [];
      return { tree: existingTree, pages };
    }
    store.savePdf(uid, pdfPath, docId);
    const pdf = await loadPdf(pdfPath);

    // Scanned PDF OCR fallback via Gemini multimodal PDF ingestion
    if (pdf.needsOcr) {
      try {
        const bytes = fs.readFileSync(pdfPath);
        const ocrPages = await this.llm.extractPdfOcrPages(bytes, pdf.numPages);
        if (ocrPages && ocrPages.some((t) => t.length > 0)) {
          pdf.pages = ocrPages;
          pdf.needsOcr = false;
        }
      } catch {
        // proceed with whatever text was extracted
      }
    }

    const tree = await new TreeBuilder(this.llm, summarize).build(pdf, docId, docType);
    store.saveTree(uid, tree);
    return { tree, pages: pdf.pages };
  }

  async index(
    pdfPath: string,
    opts: { uid?: string; docType?: string; force?: boolean; summarize?: boolean } = {}
  ): Promise<DocumentTree> {
    const { tree } = await this.indexWithPages(pdfPath, opts);
    return tree;
  }

  async ask(
    tree: DocumentTree,
    question: string,
    opts: {
      history?: HistoryMessage[];
      maxRefinements?: number;
      expertRules?: string | null;
      maxChars?: number;
    } = {}
  ): Promise<RAGResult> {
    const { history, maxRefinements = 1, expertRules = null, maxChars = 24000 } = opts;
    const t0 = Date.now();
    const snap = this.llm.snapshot();

    const a = await analyzeQuery(this.llm, question, history);
    const query = a.standalone_query;
    const qtype = a.query_type;

    let res: RAGResult;
    if (qtype === "overview") {
      const text = await this.summarize(tree);
      res = {
        answer: text,
        sources: tree.nodes.map(nodeToSource),
        retrieved: [],
        thinking: "Routed to document overview.",
        standalone_query: query,
        query_type: qtype,
        refinements: 0,
        sufficient: true,
        latency_s: 0,
        usage: { calls: 0, input_tokens: 0, output_tokens: 0 },
      };
    } else {
      const rules =
        expertRules !== null ? expertRules : this.useExpert ? rulesFor(tree.doc_type) : "";
      res = await this.retrieveAndAnswer(
        tree,
        question,
        query,
        qtype,
        history,
        rules,
        maxRefinements,
        maxChars
      );
    }

    res.latency_s = Math.round(((Date.now() - t0) / 1000) * 100) / 100;
    res.usage = this.llm.usageSince(snap);
    return res;
  }

  async askStream(
    tree: DocumentTree,
    question: string,
    opts: {
      history?: HistoryMessage[];
      maxRefinements?: number;
      expertRules?: string | null;
      maxChars?: number;
    },
    emit: (ev: StreamEvent) => void
  ): Promise<RAGResult> {
    const { history, maxRefinements = 1, expertRules = null, maxChars = 24000 } = opts;
    const t0 = Date.now();
    const snap = this.llm.snapshot();

    emit({ type: "status", stage: "analyzing", message: "Analyzing query and conversation context..." });
    const a = await analyzeQuery(this.llm, question, history);
    const query = a.standalone_query;
    const qtype = a.query_type;

    let res: RAGResult;
    if (qtype === "overview") {
      emit({ type: "status", stage: "generating", message: "Summarizing document overview..." });
      const text = await this.summarizeStream(tree, null, (delta) =>
        emit({ type: "delta", text: delta })
      );
      res = {
        answer: text,
        sources: tree.nodes.map(nodeToSource),
        retrieved: [],
        thinking: "Routed to document overview.",
        standalone_query: query,
        query_type: qtype,
        refinements: 0,
        sufficient: true,
        latency_s: 0,
        usage: { calls: 0, input_tokens: 0, output_tokens: 0 },
      };
    } else {
      const rules =
        expertRules !== null ? expertRules : this.useExpert ? rulesFor(tree.doc_type) : "";
      const tried = new Set<string>();
      const chunks: Chunk[] = [];
      const thinking: string[] = [];
      let hint: string | null = null;
      let gen: Generation | null = null;
      let refinements = 0;

      for (let attempt = 0; attempt <= maxRefinements; attempt++) {
        emit({
          type: "status",
          stage: attempt === 0 ? "searching" : "refining",
          message:
            attempt === 0
              ? `Navigating ${tree.doc_name} section tree...`
              : `Refining tree search (${hint})...`,
        });

        const sr = await this.search.search(
          query,
          tree,
          MAX_NODES_BY_TYPE[qtype] ?? 4,
          rules,
          tried,
          hint
        );
        const newIds = sr.node_ids.filter((id) => !tried.has(id));
        if (attempt > 0 && newIds.length === 0) break;

        if (sr.thinking) thinking.push(sr.thinking);
        for (const id of newIds) tried.add(id);

        const seen = new Set(chunks.map((c) => c.node_id));
        const added = retrieve(tree, newIds, maxChars, true, seen);
        chunks.push(...added);

        // Stream on the final generation attempt (or if maxRefinements is reached)
        if (attempt === maxRefinements) {
          emit({ type: "status", stage: "generating", message: "Streaming cited answer..." });
          gen = await this.generator.generateStream(question, chunks, history, (delta) =>
            emit({ type: "delta", text: delta })
          );
          break;
        }

        gen = await this.generator.generate(question, chunks, history);
        if (gen.sufficient) {
          emit({ type: "status", stage: "generating", message: "Answer verified." });
          emit({ type: "delta", text: gen.answer });
          break;
        }
        hint = gen.missing || "the answer";
        refinements += 1;
      }

      if (!gen) {
        gen = await this.generator.generateStream(question, chunks, history, (delta) =>
          emit({ type: "delta", text: delta })
        );
      }

      const usedIds = new Set(gen.used_node_ids);
      const used = chunks.filter((c) => usedIds.has(c.node_id));
      const finalUsed = used.length > 0 ? used : chunks;

      res = {
        answer: gen.answer,
        sources: finalUsed.map(chunkToDict),
        retrieved: chunks.map(chunkToDict),
        thinking: thinking.join(" | "),
        standalone_query: query,
        query_type: qtype,
        refinements,
        sufficient: gen.sufficient,
        latency_s: 0,
        usage: { calls: 0, input_tokens: 0, output_tokens: 0 },
      };
    }

    res.latency_s = Math.round(((Date.now() - t0) / 1000) * 100) / 100;
    res.usage = this.llm.usageSince(snap);
    emit({ type: "done", result: res });
    return res;
  }

  private async retrieveAndAnswer(
    tree: DocumentTree,
    question: string,
    query: string,
    qtype: string,
    history: HistoryMessage[] | undefined,
    rules: string,
    maxRefinements: number,
    maxChars: number
  ): Promise<RAGResult> {
    const tried = new Set<string>();
    const chunks: Chunk[] = [];
    const thinking: string[] = [];
    let hint: string | null = null;
    let gen: Generation | null = null;
    let refinements = 0;

    for (let attempt = 0; attempt <= maxRefinements; attempt++) {
      const sr = await this.search.search(
        query,
        tree,
        MAX_NODES_BY_TYPE[qtype] ?? 4,
        rules,
        tried,
        hint
      );
      const newIds = sr.node_ids.filter((id) => !tried.has(id));
      if (attempt > 0 && newIds.length === 0) break;

      if (sr.thinking) thinking.push(sr.thinking);
      for (const id of newIds) tried.add(id);

      const seen = new Set(chunks.map((c) => c.node_id));
      const added = retrieve(tree, newIds, maxChars, true, seen);
      chunks.push(...added);

      gen = await this.generator.generate(question, chunks, history);
      if (gen.sufficient) break;
      hint = gen.missing || "the answer";
      refinements += 1;
    }

    if (!gen) {
      gen = await this.generator.generate(question, chunks, history);
    }
    const usedIds = new Set(gen.used_node_ids);
    const used = chunks.filter((c) => usedIds.has(c.node_id));
    const finalUsed = used.length > 0 ? used : chunks;

    return {
      answer: gen.answer,
      sources: finalUsed.map(chunkToDict),
      retrieved: chunks.map(chunkToDict),
      thinking: thinking.join(" | "),
      standalone_query: query,
      query_type: qtype,
      refinements,
      sufficient: gen.sufficient,
      latency_s: 0,
      usage: { calls: 0, input_tokens: 0, output_tokens: 0 },
    };
  }

  private buildSummaryPrompt(tree: DocumentTree, nodeId?: string | null): string | null {
    if (!nodeId) {
      const parts = tree.nodes
        .map((n) => `- ${n.title} (pp.${n.start_page}-${n.end_page}): ${n.summary}`)
        .join("\n");
      return `TASK: summarize_document
Write a structured summary of the document "${tree.doc_name}" from its section summaries below.
Start with a 2-3 sentence overview, then cover the main parts, citing page ranges like (pp.3-7).
Use only the information given.

${parts.slice(0, 30000)}`;
    }
    const chunks = retrieve(tree, [nodeId], 24000, true);
    if (chunks.length === 0) return null;
    const body = chunks.map((c) => `${chunkHeader(c)}\n${c.text}`).join("\n\n");
    return `TASK: summarize_section
Summarize the following section of "${tree.doc_name}" clearly and concisely, citing pages as (p.X).
Use only this text.

${body}`;
  }

  async summarize(tree: DocumentTree, nodeId?: string | null): Promise<string> {
    const prompt = this.buildSummaryPrompt(tree, nodeId);
    if (!prompt) return "Section not found.";
    return (await this.llm.generate(prompt)).trim();
  }

  async summarizeStream(
    tree: DocumentTree,
    nodeId: string | null,
    onDelta: (delta: string) => void
  ): Promise<string> {
    const prompt = this.buildSummaryPrompt(tree, nodeId);
    if (!prompt) {
      onDelta("Section not found.");
      return "Section not found.";
    }
    return (await this.llm.generateStream(prompt, onDelta)).trim();
  }
}
