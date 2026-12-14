import { extractJson, type GeminiLLM } from "../llm/geminiClient.js";
import { type Chunk, chunkHeader } from "../retrieval/nodeRetriever.js";
import { formatHistory, type HistoryMessage } from "../retrieval/treeSearch.js";

export interface Generation {
  answer: string;
  sufficient: boolean;
  missing: string;
  used_node_ids: string[];
}

export class AnswerGenerator {
  constructor(private llm: GeminiLLM) {}

  private buildPrompt(question: string, chunks: Chunk[], history?: HistoryMessage[]): string {
    const context = chunks.map((c) => `${chunkHeader(c)}\n${c.text}`).join("\n\n---\n\n");
    return `TASK: answer_question
You are a careful document analyst. Answer using ONLY the context sections below; no outside knowledge.
- Cite every claim as (Section Title, p.X) or (Section Title, pp.X\u2013Y) using the section headers.
- If the context does not contain the answer, say so plainly, set "sufficient" to false and describe
  what is missing in "missing". If it only partly answers, answer what you can and set "sufficient" to false.
- Be concise and precise; use Markdown lists/tables when helpful.

Conversation so far:
${formatHistory(history)}

Question: ${question}

Context:
${context}`;
  }

  async generate(question: string, chunks: Chunk[], history?: HistoryMessage[]): Promise<Generation> {
    if (chunks.length === 0) {
      return {
        answer: "I couldn't find a relevant section in this document.",
        sufficient: false,
        missing: "no sections retrieved",
        used_node_ids: [],
      };
    }

    const basePrompt = this.buildPrompt(question, chunks, history);
    const prompt = `${basePrompt}

Return JSON: {"answer": "<markdown answer with citations>", "sufficient": true, "missing": "", "used_node_ids": ["0001"]}`;

    try {
      const d = await this.llm.generateJson<{
        answer?: string;
        sufficient?: boolean;
        missing?: string;
        used_node_ids?: unknown[];
      }>(prompt);
      return {
        answer: String(d.answer || "").trim() || "(empty answer)",
        sufficient: Boolean(d.sufficient ?? true),
        missing: String(d.missing || ""),
        used_node_ids: (d.used_node_ids || []).map((i) => String(i)),
      };
    } catch {
      const text = await this.llm.generate(`${basePrompt}\nAnswer:`);
      return {
        answer: text.trim(),
        sufficient: true,
        missing: "",
        used_node_ids: [],
      };
    }
  }

  async generateStream(
    question: string,
    chunks: Chunk[],
    history: HistoryMessage[] | undefined,
    onDelta: (delta: string) => void
  ): Promise<Generation> {
    if (chunks.length === 0) {
      const fallback = "I couldn't find a relevant section in this document.";
      onDelta(fallback);
      return {
        answer: fallback,
        sufficient: false,
        missing: "no sections retrieved",
        used_node_ids: [],
      };
    }

    const basePrompt = this.buildPrompt(question, chunks, history);
    const streamPrompt = `${basePrompt}

Write the Markdown answer directly with (Section Title, p.X) citations.`;

    const answer = (await this.llm.generateStream(streamPrompt, onDelta)).trim() || "(empty answer)";

    // Quick lightweight metadata extraction so citations & sufficiency stay accurate
    let sufficient = true;
    let missing = "";
    let usedIds = chunks.map((c) => c.node_id);

    try {
      const checkPrompt = `Given the question and retrieved sections, identify which node_ids were actually used in the answer and whether the answer was sufficient.
Question: ${question}
Available node_ids: ${JSON.stringify(chunks.map((c) => c.node_id))}
Answer:
${answer}

Return JSON: {"sufficient": true, "missing": "", "used_node_ids": ["0001"]}`;
      const raw = await this.llm.generate(checkPrompt, undefined, true);
      const parsed = extractJson<{
        sufficient?: boolean;
        missing?: string;
        used_node_ids?: unknown[];
      }>(raw);
      sufficient = Boolean(parsed.sufficient ?? true);
      missing = String(parsed.missing || "");
      if (Array.isArray(parsed.used_node_ids) && parsed.used_node_ids.length > 0) {
        usedIds = parsed.used_node_ids.map((id) => String(id));
      }
    } catch {
      // keep defaults
    }

    return {
      answer,
      sufficient,
      missing,
      used_node_ids: usedIds,
    };
  }
}
