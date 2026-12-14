export interface DocumentMeta {
  doc_id: string;
  doc_name: string;
  doc_type: string;
  num_pages: number;
  n_nodes: number;
  structure_source: string;
  indexed_at: string;
}

export interface TreeNode {
  node_id: string;
  title: string;
  level: number;
  start_page: number;
  end_page: number;
  text_start_page: number;
  text_end_page: number;
  summary: string;
  text: string;
  children: TreeNode[];
}

export interface DocumentTree {
  doc_id: string;
  doc_name: string;
  doc_type: string;
  description: string;
  num_pages: number;
  structure_source: string;
  created_at: string;
  nodes: TreeNode[];
}

export interface ChunkMeta {
  node_id: string;
  title: string;
  path: string;
  start_page: number;
  end_page: number;
}

export interface UsageStats {
  calls: number;
  input_tokens: number;
  output_tokens: number;
}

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

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources?: ChunkMeta[];
  meta?: RAGResult;
}

export interface DatasetItem {
  pdf: string;
  category: string;
  question: string;
  reference_answer: string;
  relevant_pages: number[];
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

export interface EvalRow {
  system: string;
  pdf: string;
  category: string;
  question: string;
  reference_answer: string;
  relevant_pages: number[];
  answer: string;
  recall_at_k: number;
  precision_at_k: number;
  mrr: number;
  citation_accuracy: number | null;
  citation_grounding: number | null;
  correctness: number | null;
  faithfulness: number | null;
  judge_notes: string;
  latency_s: number;
  query_in_tokens: number;
  query_out_tokens: number;
  query_cost_usd: number;
  index_in_tokens: number;
  index_out_tokens: number;
  retrieved: string[];
}
