import { compactTree, type DocumentTree, nodeIndex } from "../indexing/schema.js";
import { type GeminiLLM, ThinkingLevel } from "../llm/geminiClient.js";

export const QUERY_TYPES = ["factual", "definition", "numeric", "comparison", "summary", "overview"] as const;
export type QueryType = (typeof QUERY_TYPES)[number];

export interface HistoryMessage {
  role: string;
  content: string;
}

export function formatHistory(history?: HistoryMessage[], n = 6, chars = 600): string {
  if (!history || history.length === 0) return "(none)";
  return history
    .slice(-n)
    .map((m) => `${m.role.charAt(0).toUpperCase() + m.role.slice(1)}: ${m.content.slice(0, chars)}`)
    .join("\n");
}

export async function analyzeQuery(
  llm: GeminiLLM,
  question: string,
  history?: HistoryMessage[]
): Promise<{ standalone_query: string; query_type: QueryType }> {
  const prompt = `TASK: analyze_query
Rewrite the latest user question as a standalone search query (resolve pronouns and references
using the conversation) and classify it. query_type must be one of ${JSON.stringify(QUERY_TYPES)}.
Use "overview" ONLY when the user wants a summary/overview of the whole document.

Conversation:
${formatHistory(history)}

Latest question: ${question}
Return JSON: {"standalone_query": "...", "query_type": "..."}`;

  let data: { standalone_query?: string; query_type?: string } = {};
  try {
    data = await llm.generateJson(prompt, undefined, ThinkingLevel.LOW);
  } catch {
    data = {};
  }
  const qt = data.query_type as QueryType | undefined;
  return {
    standalone_query: data.standalone_query || question,
    query_type: qt && (QUERY_TYPES as readonly string[]).includes(qt) ? qt : "factual",
  };
}

export interface SearchResult {
  thinking: string;
  node_ids: string[];
}

export class TreeSearch {
  constructor(private llm: GeminiLLM) {}

  async search(
    query: string,
    tree: DocumentTree,
    maxNodes = 5,
    expertRules = "",
    exclude?: Set<string>,
    hint?: string | null
  ): Promise<SearchResult> {
    const index = nodeIndex(tree);
    const exclSet = exclude || new Set<string>();
    const summaryChars = index.size > 400 ? 80 : 200;
    const expert = expertRules ? `\nExpert routing rules (follow them):\n${expertRules}\n` : "";
    const excl =
      exclSet.size > 0
        ? `\nDo NOT select these already-tried nodes: ${JSON.stringify(Array.from(exclSet).sort())}\n`
        : "";
    const hnt = hint
      ? `\nThe previously retrieved sections lacked this information: ${hint}\nLook for other sections that may contain it.\n`
      : "";

    const prompt = `TASK: select_nodes
You are an expert reading a document's table of contents (a JSON tree) to find the sections that
contain the answer to a query.
Document: ${tree.doc_name} (${tree.doc_type}). ${tree.description}

Query: ${query}

Rules:
- Select at most ${maxNodes} node_ids, most relevant first.
- Prefer the most specific nodes; choose a parent only if its whole section is needed.
- If the query spans several topics, select a node for each topic.
${expert}${excl}${hnt}
Document tree:
${JSON.stringify(compactTree(tree, summaryChars), null, 1)}

Return JSON: {"thinking": "<brief reasoning>", "node_list": ["0001"]}`;

    const data = await this.llm.generateJson<{ thinking?: string; node_list?: unknown[] }>(prompt);
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const raw of data.node_list || []) {
      const id = String(raw);
      if (index.has(id) && !exclSet.has(id) && !seen.has(id)) {
        ids.push(id);
        seen.add(id);
      }
    }
    return {
      thinking: String(data.thinking || ""),
      node_ids: ids.slice(0, maxNodes),
    };
  }
}
