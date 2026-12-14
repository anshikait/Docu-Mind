import { EMBEDDING_MODEL } from "../config.js";
import { AnswerGenerator } from "../generation/answerGenerator.js";
import { loadPdf } from "../ingestion/pdfLoader.js";
import type { GeminiLLM } from "../llm/geminiClient.js";
import type { RAGResult } from "../pipeline.js";
import { type Chunk, chunkToDict } from "../retrieval/nodeRetriever.js";

function dot(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

export interface EmbedderVerification {
  ok: boolean;
  model: string;
  dimensions: number;
  similar_pair_score: number;
  dissimilar_pair_score: number;
  latency_ms: number;
  message: string;
}

export class VectorRAG {
  readonly name = "vector";
  readonly llm: GeminiLLM;
  readonly modelName: string;
  readonly chunkChars: number;
  readonly overlap: number;
  readonly k: number;
  private generator: AnswerGenerator;
  private chunks: Chunk[] = [];
  private matrix: number[][] = [];

  constructor(
    llm: GeminiLLM,
    modelName = EMBEDDING_MODEL,
    chunkChars = 1000,
    overlap = 150,
    k = 5
  ) {
    this.llm = llm;
    this.modelName = modelName;
    this.chunkChars = chunkChars;
    this.overlap = overlap;
    this.k = k;
    this.generator = new AnswerGenerator(llm);
  }

  async verifyEmbedder(): Promise<EmbedderVerification> {
    const t0 = Date.now();
    const probes = [
      "Scaled dot-product attention computes compatibility between queries and keys divided by sqrt(d_k).",
      "Multi-head attention projects queries, keys, and values across 8 parallel attention heads.",
      "Operating cash flow reached $81.4M with senior term debt maturing in 2029.",
    ];
    const vecs = await this.llm.embedTexts(probes, this.modelName);
    const dims = vecs[0]?.length ?? 0;
    const simRelated = Math.round(dot(vecs[0], vecs[1]) * 10000) / 10000;
    const simUnrelated = Math.round(dot(vecs[0], vecs[2]) * 10000) / 10000;
    const ok = dims > 0 && simRelated > simUnrelated;
    return {
      ok,
      model: this.modelName,
      dimensions: dims,
      similar_pair_score: simRelated,
      dissimilar_pair_score: simUnrelated,
      latency_ms: Date.now() - t0,
      message: ok
        ? `Verified ${this.modelName} (${dims}-dim embeddings): related similarity ${simRelated} > unrelated ${simUnrelated}.`
        : `Embedding check returned unexpected scores (${simRelated} vs ${simUnrelated}).`,
    };
  }

  async prepare(pdfPath: string): Promise<void> {
    const pdf = await loadPdf(pdfPath);
    this.chunks = [];
    const step = Math.max(1, this.chunkChars - this.overlap);
    for (let idx = 0; idx < pdf.pages.length; idx++) {
      const p = idx + 1;
      const text = pdf.pages[idx];
      for (let s = 0; s < Math.max(text.length, 1); s += step) {
        const piece = text.slice(s, s + this.chunkChars).trim();
        if (piece.length > 40) {
          this.chunks.push({
            node_id: `c${String(this.chunks.length).padStart(5, "0")}`,
            title: `chunk p.${p}`,
            path: "",
            start_page: p,
            end_page: p,
            text: piece,
          });
        }
      }
    }
    this.matrix = await this.llm.embedTexts(
      this.chunks.map((c) => c.text),
      this.modelName
    );
  }

  async answer(question: string): Promise<RAGResult> {
    const t0 = Date.now();
    const snap = this.llm.snapshot();
    const [qVec] = await this.llm.embedTexts([question], this.modelName);
    const scored = this.matrix.map((vec, i) => ({
      index: i,
      score: qVec ? dot(vec, qVec) : 0,
    }));
    scored.sort((a, b) => b.score - a.score);
    const topChunks = scored.slice(0, this.k).map((s) => this.chunks[s.index]).filter(Boolean);

    const gen = await this.generator.generate(question, topChunks);
    const metaList = topChunks.map(chunkToDict);
    return {
      answer: gen.answer,
      sources: metaList,
      retrieved: metaList,
      thinking: "",
      standalone_query: question,
      query_type: "vector",
      refinements: 0,
      sufficient: gen.sufficient,
      latency_s: Math.round(((Date.now() - t0) / 1000) * 100) / 100,
      usage: this.llm.usageSince(snap),
    };
  }
}
