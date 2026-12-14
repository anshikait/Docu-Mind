import type { PDFDocument } from "../ingestion/pdfLoader.js";
import { detectHeadings, type OutlineItem, outlineFromToc } from "../ingestion/structureExtractor.js";
import { type GeminiLLM, ThinkingLevel } from "../llm/geminiClient.js";
import { type DocumentTree, iterNodes, type TreeNode } from "./schema.js";

export const DOC_TYPES = ["research_paper", "academic_notes", "report", "manual", "other"] as const;

const DOC_TYPE_HINTS: Record<string, string> = {
  research_paper:
    "Typical sections: Abstract, Introduction, Related Work, Method, Experiments, Results, Limitations, Conclusion, References.",
  academic_notes:
    "Lecture/study notes: headings are usually topics, definitions, chapters or lecture titles.",
  report:
    "Technical/financial report: executive summary, business sections, financial statements, notes, risk factors, appendices.",
  manual: "Manual/handbook: chapters, procedures, specifications, troubleshooting.",
  other: "",
};

function bisectRight(arr: number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export class TreeBuilder {
  private llm: GeminiLLM | null;
  private summarize: boolean;
  private minHeadings: number;
  private summaryBatch: number;
  private summaryChars: number;

  constructor(
    llm: GeminiLLM | null = null,
    summarize = true,
    minHeadings = 3,
    summaryBatch = 16,
    summaryChars = 1200
  ) {
    this.llm = llm;
    this.summarize = summarize && llm !== null;
    this.minHeadings = minHeadings;
    this.summaryBatch = summaryBatch;
    this.summaryChars = summaryChars;
  }

  async build(pdf: PDFDocument, docId: string, docType = "auto"): Promise<DocumentTree> {
    // Check deterministic structures immediately (0ms) before waiting on any LLM call
    const toc = outlineFromToc(pdf);
    const heads = toc.length >= 2 ? [] : detectHeadings(pdf);

    const classifyPromise: Promise<[string, string]> =
      docType === "auto"
        ? this.llm
          ? this.classify(pdf)
          : Promise.resolve(["other", ""])
        : Promise.resolve([docType, ""]);

    let outlinePromise: Promise<[OutlineItem[], string]>;
    if (toc.length >= 2) {
      outlinePromise = Promise.resolve([toc, "embedded_toc"]);
    } else if (heads.length >= this.minHeadings) {
      outlinePromise = Promise.resolve([heads, "font_heuristics"]);
    } else if (this.llm) {
      outlinePromise = this.llmOutline(pdf, docType)
        .then((items): [OutlineItem[], string] =>
          items.length >= 2 ? [items, "llm_outline"] : [this.pageGroups(pdf), "page_groups"]
        )
        .catch((): [OutlineItem[], string] => [this.pageGroups(pdf), "page_groups"]);
    } else {
      outlinePromise = Promise.resolve([this.pageGroups(pdf), "page_groups"]);
    }

    const [[resolvedType, description], [rawItems, source]] = await Promise.all([
      classifyPromise,
      outlinePromise,
    ]);

    const items = this.normalise(rawItems, pdf.numPages);
    const flat = this.attachText(pdf, items);
    flat.forEach((n, i) => {
      n.node_id = String(i).padStart(4, "0");
    });
    const roots = this.nest(flat);
    const tree: DocumentTree = {
      doc_id: docId,
      doc_name: pdf.name,
      doc_type: resolvedType,
      description,
      num_pages: pdf.numPages,
      structure_source: source,
      created_at: new Date().toISOString(),
      nodes: roots,
    };
    await this.summarizeNodes(tree, resolvedType);
    return tree;
  }

  private async llmOutline(pdf: PDFDocument, docType: string): Promise<OutlineItem[]> {
    const step = 30;
    const chunks: Array<{ start: number; end: number }> = [];
    for (let s = 0; s < pdf.numPages; s += step) {
      chunks.push({ start: s, end: Math.min(s + step, pdf.numPages) });
    }

    const chunkResults = await Promise.all(
      chunks.map(async ({ start, end }) => {
        const block = Array.from({ length: end - start }, (_, idx) => {
          const p = start + idx;
          return `<page ${p + 1}>\n${pdf.pages[p].slice(0, 400)}`;
        }).join("\n");

        const prompt = `TASK: extract_outline
Below is the beginning of each page of a PDF (${docType}). ${DOC_TYPE_HINTS[docType] || ""}
Identify real section headings (not running headers/footers). level 1 = chapter/top-level, 2 = section, 3 = subsection.
Use the page where each heading appears. Reproduce the heading text exactly as printed.
Return JSON: {"headings": [{"title": "...", "level": 1, "page": 1}]}

${block}`;
        const data = await this.llm!.generateJson<{ headings?: Array<Record<string, unknown>> }>(
          prompt,
          undefined,
          ThinkingLevel.LOW
        );
        const items: OutlineItem[] = [];
        for (const h of data.headings || []) {
          const level = Number(h.level);
          const title = String(h.title || "").trim();
          const page = Number(h.page);
          if (title && Number.isFinite(level) && Number.isFinite(page)) {
            items.push({ level: Math.trunc(level), title, page: Math.trunc(page) });
          }
        }
        return items;
      })
    );

    return chunkResults.flat();
  }

  private pageGroups(pdf: PDFDocument, size = 5): OutlineItem[] {
    const n = pdf.numPages;
    const items: OutlineItem[] = [];
    for (let a = 1; a <= n; a += size) {
      items.push({ level: 1, title: `Pages ${a}\u2013${Math.min(a + size - 1, n)}`, page: a });
    }
    return items;
  }

  private normalise(items: OutlineItem[], nPages: number): OutlineItem[] {
    const out: OutlineItem[] = [];
    let prev = 0;
    for (const it of items) {
      const title = it.title.split(/\s+/).join(" ").trim();
      if (!title) continue;
      const level = Math.max(1, Math.min(it.level, prev + 1));
      prev = level;
      out.push({ level, title, page: Math.min(Math.max(it.page, 1), nPages) });
    }
    return out;
  }

  private attachText(pdf: PDFDocument, items: OutlineItem[]): TreeNode[] {
    const nPages = pdf.numPages;
    let full = "";
    const offsets: number[] = [];
    for (const t of pdf.pages) {
      offsets.push(full.length);
      full += t + "\n";
    }

    const pageOf = (pos: number) => Math.max(1, Math.min(bisectRight(offsets, pos), nPages));

    let workItems = [...items];
    const positions: number[] = [];
    let prev = 0;
    for (const it of workItems) {
      const ps = offsets[it.page - 1] ?? 0;
      const pe = it.page < nPages ? offsets[it.page] : full.length;
      const start = Math.max(prev, ps);
      const pat = it.title.split(/\s+/).map(escapeRegex).join("\\s+");
      let pos = start;
      if (start < pe && pat) {
        const re = new RegExp(pat, "i");
        const slice = full.slice(start, pe);
        const m = re.exec(slice);
        if (m) pos = start + m.index;
      }
      positions.push(pos);
      prev = pos;
    }

    if (positions.length > 0 && positions[0] > 300) {
      workItems = [{ level: 1, title: "Front Matter", page: 1 }, ...workItems];
      positions.unshift(0);
    }

    const nodes: TreeNode[] = [];
    for (let i = 0; i < workItems.length; i++) {
      const it = workItems[i];
      const pos = positions[i];
      const ownEnd = i + 1 < workItems.length ? positions[i + 1] : full.length;
      let spanEnd = full.length;
      for (let j = i + 1; j < workItems.length; j++) {
        if (workItems[j].level <= it.level) {
          spanEnd = positions[j];
          break;
        }
      }
      nodes.push({
        node_id: "",
        title: it.title,
        level: it.level,
        start_page: pageOf(pos),
        end_page: pageOf(Math.max(spanEnd - 1, pos)),
        text_start_page: pageOf(pos),
        text_end_page: pageOf(Math.max(ownEnd - 1, pos)),
        summary: "",
        text: full.slice(pos, ownEnd).trim(),
        children: [],
      });
    }
    return nodes;
  }

  private nest(flat: TreeNode[]): TreeNode[] {
    const roots: TreeNode[] = [];
    const stack: TreeNode[] = [];
    for (const node of flat) {
      while (stack.length > 0 && stack[stack.length - 1].level >= node.level) {
        stack.pop();
      }
      const target = stack.length > 0 ? stack[stack.length - 1].children : roots;
      target.push(node);
      stack.push(node);
    }
    return roots;
  }

  private async classify(pdf: PDFDocument): Promise<[string, string]> {
    const sample = pdf.pages.slice(0, 2).join("\n").slice(0, 1500);
    const prompt = `TASK: classify_document
File name: ${pdf.name}
Pages: ${pdf.numPages}
First pages:
${sample}

Classify as one of ${JSON.stringify(DOC_TYPES)} and write a one-sentence description of the document.
Return JSON: {"doc_type": "...", "description": "..."}`;
    try {
      const d = await this.llm!.generateJson<{ doc_type?: string; description?: string }>(
        prompt,
        undefined,
        ThinkingLevel.LOW
      );
      const t = d.doc_type || "other";
      return [
        (DOC_TYPES as readonly string[]).includes(t) ? t : "other",
        String(d.description || ""),
      ];
    } catch {
      return ["other", ""];
    }
  }

  private async summarizeNodes(tree: DocumentTree, docType: string): Promise<void> {
    const nodes = iterNodes(tree);
    for (const n of nodes) {
      const body = n.text.startsWith(n.title) ? n.text.slice(n.title.length).trim() : n.text;
      n.summary = body.split(/\s+/).join(" ").slice(0, 200);
    }
    if (!this.summarize || !this.llm || nodes.length === 0) return;

    const batches: TreeNode[][] = [];
    for (let s = 0; s < nodes.length; s += this.summaryBatch) {
      batches.push(nodes.slice(s, s + this.summaryBatch));
    }

    // Run summary batches concurrently (capped to 4 at a time) with ThinkingLevel.LOW
    const concurrency = 4;
    for (let i = 0; i < batches.length; i += concurrency) {
      await Promise.all(
        batches.slice(i, i + concurrency).map(async (batch) => {
          const parts = batch.map((n) => {
            let body = n.text.slice(0, this.summaryChars);
            if (n.text.trim().length < 80 && n.children.length > 0) {
              body += "\nSubsections: " + n.children.map((c) => c.title).join("; ");
            }
            return `[${n.node_id}] Title: ${n.title} | Pages ${n.start_page}-${n.end_page}\n${body}`;
          });
          const prompt = `TASK: summarize_sections
Document type: ${docType}. Write a concise factual 1-sentence summary for each section below, mentioning key concepts, terms, or numbers. Do not invent content.
Return JSON: {"summaries": {"<node_id>": "<summary>"}}

${parts.join("\n\n")}`;
          try {
            const resp = await this.llm!.generateJson<{ summaries?: Record<string, string> }>(
              prompt,
              undefined,
              ThinkingLevel.LOW
            );
            const sums = resp.summaries || {};
            for (const n of batch) {
              if (sums[n.node_id]) {
                n.summary = String(sums[n.node_id]);
              }
            }
          } catch {
            // keep deterministic excerpt fallback
          }
        })
      );
    }
  }
}
