import fs from "fs";
import path from "path";
import { EVAL_OUT_DIR, PRICE_IN_PER_M, PRICE_OUT_PER_M, ROOT } from "../config.js";
import type { DocumentTree } from "../indexing/schema.js";
import { loadPdf } from "../ingestion/pdfLoader.js";
import type { GeminiLLM } from "../llm/geminiClient.js";
import type { RAGResult, VectorlessRAG } from "../pipeline.js";
import * as M from "./metrics.js";

export interface DatasetItem {
  pdf: string;
  category: string;
  question: string;
  reference_answer: string;
  relevant_pages: number[];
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

export interface EvalSystem {
  name: string;
  llm?: GeminiLLM;
  rag?: VectorlessRAG;
  prepare(pdfPath: string): Promise<void>;
  answer(q: string): Promise<RAGResult>;
}

export class TreeSystem implements EvalSystem {
  readonly name = "tree";
  readonly rag: VectorlessRAG;
  private tree: DocumentTree | null = null;

  constructor(rag: VectorlessRAG) {
    this.rag = rag;
  }

  async prepare(pdfPath: string): Promise<void> {
    this.tree = await this.rag.index(pdfPath, { uid: "__eval__", force: true });
  }

  async answer(q: string): Promise<RAGResult> {
    if (!this.tree) throw new Error("TreeSystem.prepare() must be called before answer()");
    return this.rag.ask(this.tree, q);
  }
}

async function judgeAnswer(
  judge: GeminiLLM,
  q: string,
  ref: string,
  res: RAGResult,
  context: string
): Promise<{ correctness: number | null; faithfulness: number | null; judge_notes: string }> {
  const prompt = `TASK: judge_answer
You grade a document-QA system. Score each from 0.0 to 1.0.
- correctness: does the answer agree with the reference answer on the facts asked?
- faithfulness: is every claim in the answer supported by the provided context?
Return JSON: {"correctness": 0.0, "faithfulness": 0.0, "notes": "<one sentence>"}

Question: ${q}
Reference answer: ${ref}
System answer: ${res.answer}
Context given to the system:
${context.slice(0, 12000)}`;

  try {
    const d = await judge.generateJson<{
      correctness?: number;
      faithfulness?: number;
      notes?: string;
    }>(prompt);
    return {
      correctness: d.correctness !== undefined ? Number(d.correctness) : 0,
      faithfulness: d.faithfulness !== undefined ? Number(d.faithfulness) : 0,
      judge_notes: String(d.notes || ""),
    };
  } catch (err) {
    return {
      correctness: null,
      faithfulness: null,
      judge_notes: `judge error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function csvCell(val: unknown): string {
  if (val === null || val === undefined) return "";
  const str = Array.isArray(val) ? JSON.stringify(val) : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function mean(nums: Array<number | null | undefined>): number | null {
  const valid = nums.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function fmt(val: number | null, digits = 3): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "N/A";
  return val.toFixed(digits);
}

function mdTable(headers: string[], rows: string[][]): string {
  const head = `| ${headers.join(" | ")} |`;
  const sep = `| ${headers.map(() => "---").join(" | ")} |`;
  const body = rows.map((r) => `| ${r.join(" | ")} |`).join("\n");
  return [head, sep, body].filter(Boolean).join("\n");
}

export function buildReportMarkdown(rows: EvalRow[], k = 5): string {
  const metricHeaders = [
    `recall@${k}`,
    `precision@${k}`,
    "mrr",
    "correctness",
    "faithfulness",
    "citation_accuracy",
    "citation_grounding",
    "latency_s",
    "query_cost_usd",
  ];

  const summarizeGroup = (groupRows: EvalRow[]): string[] => [
    fmt(mean(groupRows.map((r) => r.recall_at_k))),
    fmt(mean(groupRows.map((r) => r.precision_at_k))),
    fmt(mean(groupRows.map((r) => r.mrr))),
    fmt(mean(groupRows.map((r) => r.correctness))),
    fmt(mean(groupRows.map((r) => r.faithfulness))),
    fmt(mean(groupRows.map((r) => r.citation_accuracy))),
    fmt(mean(groupRows.map((r) => r.citation_grounding))),
    fmt(mean(groupRows.map((r) => r.latency_s))),
    fmt(mean(groupRows.map((r) => r.query_cost_usd)), 5),
  ];

  const systems = Array.from(new Set(rows.map((r) => r.system)));
  const overallRows = systems.map((sys) => [
    sys,
    ...summarizeGroup(rows.filter((r) => r.system === sys)),
  ]);

  const catSysPairs = Array.from(
    new Set(rows.map((r) => `${r.category}|||${r.system}`))
  ).sort();
  const byCatRows = catSysPairs.map((pair) => {
    const [cat, sys] = pair.split("|||");
    return [
      cat || "uncategorized",
      sys,
      ...summarizeGroup(rows.filter((r) => r.category === cat && r.system === sys)),
    ];
  });

  const failures = rows.filter((r) => r.recall_at_k === 0);
  const failureSection =
    failures.length > 0
      ? mdTable(
          ["system", "pdf", "question", "retrieved"],
          failures.map((f) => [
            f.system,
            f.pdf,
            f.question.replace(/\|/g, "\\|"),
            f.retrieved.join(", ").replace(/\|/g, "\\|"),
          ])
        )
      : "None";

  return [
    "# Evaluation report",
    "",
    "## Overall",
    "",
    mdTable(["system", ...metricHeaders], overallRows),
    "",
    "## By document category",
    "",
    mdTable(["category", "system", ...metricHeaders], byCatRows),
    "",
    "## Retrieval failures (recall = 0)",
    "",
    failureSection,
    "",
  ].join("\n");
}

export async function runEvaluation(
  datasetPath: string,
  systems: EvalSystem[],
  judge: GeminiLLM,
  k = 5,
  outDir = EVAL_OUT_DIR,
  onProgress?: (msg: string) => void
): Promise<{ rows: EvalRow[]; csv: string; reportMd: string }> {
  const raw = fs.readFileSync(datasetPath, "utf-8");
  const items = JSON.parse(raw) as DatasetItem[];

  const byPdf = new Map<string, DatasetItem[]>();
  for (const it of items) {
    const resolved = path.isAbsolute(it.pdf) ? it.pdf : path.resolve(ROOT, it.pdf);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Dataset references missing PDF: ${it.pdf}`);
    }
    if (!byPdf.has(resolved)) byPdf.set(resolved, []);
    byPdf.get(resolved)!.push(it);
  }

  const rows: EvalRow[] = [];

  for (const [pdfAbsPath, qs] of byPdf.entries()) {
    const pdfDoc = await loadPdf(pdfAbsPath);
    const pages = pdfDoc.pages;

    for (const sys of systems) {
      onProgress?.(`Preparing ${sys.name} index for ${path.basename(pdfAbsPath)}...`);
      const sysLlm = sys.llm ?? sys.rag?.llm;
      const snap = sysLlm?.snapshot();
      await sys.prepare(pdfAbsPath);
      const indexUsage = sysLlm && snap ? sysLlm.usageSince(snap) : { input_tokens: 0, output_tokens: 0 };

      for (let qIdx = 0; qIdx < qs.length; qIdx++) {
        const it = qs[qIdx];
        onProgress?.(
          `[${sys.name}] ${path.basename(pdfAbsPath)} (${qIdx + 1}/${qs.length}): ${it.question.slice(0, 60)}...`
        );
        const res = await sys.answer(it.question);
        const gold = new Set(it.relevant_pages || []);
        const ranges: M.PageRange[] = res.retrieved.map((c) => [c.start_page, c.end_page]);

        const ctxParts: string[] = [];
        for (const c of res.retrieved) {
          const maxP = Math.min(c.end_page, c.start_page + 2);
          for (let p = c.start_page; p <= maxP; p++) {
            if (p >= 1 && p <= pages.length) {
              ctxParts.push(pages[p - 1].slice(0, 1500));
            }
          }
        }
        const ctx = ctxParts.join("\n");
        const judged = await judgeAnswer(judge, it.question, it.reference_answer || "", res, ctx);

        const tin = res.usage.input_tokens || 0;
        const tout = res.usage.output_tokens || 0;
        const cost = (tin * PRICE_IN_PER_M + tout * PRICE_OUT_PER_M) / 1e6;

        rows.push({
          system: sys.name,
          pdf: path.basename(pdfAbsPath),
          category: it.category || "",
          question: it.question,
          reference_answer: it.reference_answer || "",
          relevant_pages: it.relevant_pages || [],
          answer: res.answer,
          recall_at_k: M.recallAtK(ranges, gold, k),
          precision_at_k: M.precisionAtK(ranges, gold, k),
          mrr: M.mrr(ranges, gold),
          citation_accuracy: M.citationAccuracy(res.answer, gold),
          citation_grounding: M.citationGrounding(res.answer, ranges),
          correctness: judged.correctness,
          faithfulness: judged.faithfulness,
          judge_notes: judged.judge_notes,
          latency_s: res.latency_s,
          query_in_tokens: tin,
          query_out_tokens: tout,
          query_cost_usd: cost,
          index_in_tokens: indexUsage.input_tokens || 0,
          index_out_tokens: indexUsage.output_tokens || 0,
          retrieved: res.retrieved.map((c) => c.title),
        });
      }
    }
  }

  fs.mkdirSync(outDir, { recursive: true });

  const csvHeaders = [
    "system",
    "pdf",
    "category",
    "question",
    "answer",
    `recall@${k}`,
    `precision@${k}`,
    "mrr",
    "citation_accuracy",
    "citation_grounding",
    "correctness",
    "faithfulness",
    "judge_notes",
    "latency_s",
    "query_in_tokens",
    "query_out_tokens",
    "query_cost_usd",
    "index_in_tokens",
    "index_out_tokens",
    "retrieved",
  ];
  const csvLines = [
    csvHeaders.join(","),
    ...rows.map((r) =>
      [
        r.system,
        r.pdf,
        r.category,
        r.question,
        r.answer,
        r.recall_at_k,
        r.precision_at_k,
        r.mrr,
        r.citation_accuracy,
        r.citation_grounding,
        r.correctness,
        r.faithfulness,
        r.judge_notes,
        r.latency_s,
        r.query_in_tokens,
        r.query_out_tokens,
        r.query_cost_usd,
        r.index_in_tokens,
        r.index_out_tokens,
        r.retrieved,
      ]
        .map(csvCell)
        .join(",")
    ),
  ];
  const csv = csvLines.join("\n") + "\n";
  const reportMd = buildReportMarkdown(rows, k);

  fs.writeFileSync(path.join(outDir, "results.csv"), csv, "utf-8");
  fs.writeFileSync(path.join(outDir, "report.md"), reportMd, "utf-8");
  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(rows, null, 2), "utf-8");

  return { rows, csv, reportMd };
}
