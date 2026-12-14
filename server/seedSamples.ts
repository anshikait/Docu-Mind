import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import { EVAL_DATASET_PATH, SAMPLE_PDFS_DIR } from "./config.js";
import type { DatasetItem } from "./evaluation/evaluator.js";

interface SectionSpec {
  title: string;
  level: number;
  paragraphs: string[];
}

interface PageSpec {
  sections: SectionSpec[];
}

async function writeStructuredPdf(
  outPath: string,
  docTitle: string,
  author: string,
  pages: PageSpec[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "LETTER",
      margin: 54,
      info: { Title: docTitle, Author: author },
    });
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);

    const rootOutline = doc.outline;
    let currentL1: ReturnType<typeof rootOutline.addItem> | null = null;

    pages.forEach((pageSpec, pageIdx) => {
      if (pageIdx > 0) doc.addPage();

      if (pageIdx === 0) {
        doc.font("Helvetica-Bold").fontSize(18).text(docTitle, { align: "left" });
        doc.moveDown(0.5);
        doc.font("Helvetica").fontSize(10).fillColor("#475569").text(`Author: ${author}`);
        doc.fillColor("#000000").moveDown(1);
      }

      for (const sec of pageSpec.sections) {
        if (sec.level === 1) {
          currentL1 = rootOutline.addItem(sec.title);
          doc.font("Helvetica-Bold").fontSize(14).text(sec.title);
        } else {
          if (currentL1) {
            currentL1.addItem(sec.title);
          } else {
            rootOutline.addItem(sec.title);
          }
          doc.font("Helvetica-Bold").fontSize(11.5).text(sec.title);
        }
        doc.moveDown(0.35);

        doc.font("Helvetica").fontSize(10);
        for (const para of sec.paragraphs) {
          doc.text(para, { lineGap: 3 });
          doc.moveDown(0.5);
        }
        doc.moveDown(0.4);
      }
    });

    doc.end();
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
}

export async function ensureSampleAssets(): Promise<{ pdfs: string[]; datasetPath: string }> {
  fs.mkdirSync(SAMPLE_PDFS_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(EVAL_DATASET_PATH), { recursive: true });

  const paperPath = path.join(SAMPLE_PDFS_DIR, "transformer_architecture_notes.pdf");
  const reportPath = path.join(SAMPLE_PDFS_DIR, "aurora_cloud_annual_report.pdf");

  if (!fs.existsSync(paperPath)) {
    await writeStructuredPdf(
      paperPath,
      "Attention Mechanisms and Transformer Architecture Overview",
      "DocuMind Research Corpus",
      [
        {
          sections: [
            {
              title: "Abstract",
              level: 1,
              paragraphs: [
                "Recurrent neural networks process tokens sequentially, creating a fundamental bottleneck for parallel training across long sequences. This technical paper reviews the Transformer architecture, which relies entirely on self-attention mechanisms to capture global dependencies between input and output tokens without recurrence or convolution.",
              ],
            },
            {
              title: "1. Introduction",
              level: 1,
              paragraphs: [
                "Prior sequence transduction models such as LSTMs and GRUs compute hidden states h_t as a function of h_{t-1} and the current input token. Because each step depends on the previous step, computation cannot be parallelized within training examples, and memory constraints limit batching across long documents.",
                "Self-attention connects any two positions in a constant number of sequential operations O(1), drastically reducing path length between distant tokens compared to O(n) in recurrent layers.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "2. Attention Mechanisms",
              level: 1,
              paragraphs: [
                "An attention function maps a query and a set of key-value pairs to an output vector computed as a weighted sum of the values.",
              ],
            },
            {
              title: "2.1 Scaled Dot-Product Attention",
              level: 2,
              paragraphs: [
                "Scaled Dot-Product Attention computes Attention(Q, K, V) = softmax((Q * K^T) / sqrt(d_k)) * V. Dividing by sqrt(d_k) prevents dot products from growing large in magnitude when dimensionality d_k is high, which would otherwise push the softmax function into regions with vanishingly small gradients.",
              ],
            },
            {
              title: "2.2 Multi-Head Attention",
              level: 2,
              paragraphs: [
                "Rather than performing a single attention pass with d_model-dimensional vectors, Multi-Head Attention linearly projects queries, keys, and values h times into learned subspaces. In the base configuration, h = 8 parallel attention heads are used, with per-head dimensions d_k = d_v = 64 and model width d_model = 512.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "3. Encoder-Decoder Stack and Positional Encoding",
              level: 1,
              paragraphs: [
                "Both the encoder and decoder consist of N = 6 identical stacked layers. Each sub-layer is wrapped in a residual connection followed by Layer Normalization: LayerNorm(x + Sublayer(x)).",
              ],
            },
            {
              title: "3.1 Positional Encoding",
              level: 2,
              paragraphs: [
                "Because self-attention contains no recurrence or positional ordering, sinusoidal positional encodings are added to token embeddings at the bottom of the encoder and decoder stacks. Even dimensions use sin(pos / 10000^(2i / d_model)) and odd dimensions use cos(pos / 10000^(2i / d_model)), allowing the model to extrapolate to sequence lengths longer than those seen during training.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "4. Training Setup and Hyperparameters",
              level: 1,
              paragraphs: [
                "Experiments were conducted on the WMT 2014 English-to-German dataset (4.5 million sentence pairs) and English-to-French dataset (36 million sentence pairs) using byte-pair encoding (BPE) with a shared source-target vocabulary of 37,000 tokens.",
              ],
            },
            {
              title: "4.1 Optimizer Schedule and Regularization",
              level: 2,
              paragraphs: [
                "Models were trained using the Adam optimizer with beta_1 = 0.9, beta_2 = 0.98, and epsilon = 1e-9. The learning rate increases linearly for warmup_steps = 4000 steps and decays proportionally to the inverse square root of the step number. Residual dropout is set to P_drop = 0.1 and label smoothing is applied with epsilon_ls = 0.1.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "5. Experimental Results and Ablations",
              level: 1,
              paragraphs: [
                "On WMT 2014 English-to-German translation, the Big Transformer model achieved a BLEU score of 28.4, outperforming previous ensembles by more than 2.0 BLEU points. On English-to-French, the single model achieved 41.8 BLEU after 3.5 days of training on 8 P100 GPUs.",
                "Ablation studies varying the number of attention heads h in {1, 4, 8, 16} showed that single-head attention (h = 1) degrades BLEU by 0.9 points compared to h = 8, while excessive heads (h = 16 or h = 32) also reduce translation quality because each head's dimension becomes too small.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "6. Limitations and Conclusion",
              level: 1,
              paragraphs: [
                "Despite strong empirical gains, standard full self-attention incurs O(n^2) memory and computational complexity with respect to sequence length n. For very long documents or high-resolution inputs, quadratic attention maps limit context window scaling unless paired with sparse, local, or hierarchical retrieval architectures.",
              ],
            },
          ],
        },
      ]
    );
  }

  if (!fs.existsSync(reportPath)) {
    await writeStructuredPdf(
      reportPath,
      "Aurora Cloud Systems FY2025 Annual Financial Report",
      "Aurora Cloud Investor Relations",
      [
        {
          sections: [
            {
              title: "1. Executive Summary and CEO Letter",
              level: 1,
              paragraphs: [
                "Fiscal Year 2025 marked an inflection point for Aurora Cloud Systems. Total revenue reached $412.6 million, representing 34% year-over-year growth from $307.9 million in FY2024. Net dollar retention across enterprise accounts stood at 124%, and our customer base expanded to 1,840 enterprise organizations worldwide.",
                "Growth was propelled by strong adoption of our serverless inference fabric and distributed vectorless document pipelines across regulated financial and healthcare customers.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "2. Financial Review and Profitability (MD&A)",
              level: 1,
              paragraphs: [
                "GAAP Gross Margin improved by 310 basis points to 76.4% in FY2025, driven by multi-tenant cluster utilization and custom kernel scheduling. Non-GAAP Adjusted EBITDA rose to $68.2 million, representing a 16.5% Adjusted EBITDA margin compared to 9.8% in the prior fiscal year.",
                "Research and Development (R&D) investment totaled $94.1 million (22.8% of revenue), focused on deterministic reasoning routers and zero-copy storage layers.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "3. Cash Flow and Debt Structure",
              level: 1,
              paragraphs: [
                "Operating Cash Flow increased to $81.4 million in FY2025, yielding Free Cash Flow of $63.0 million (15.3% FCF margin) after $18.4 million in capital expenditures.",
                "As of December 31, 2025, Aurora Cloud held $245.0 million in cash, cash equivalents, and marketable securities. Long-term debt consists solely of a $90.0 million Senior Term Loan bearing interest at SOFR + 2.25% and maturing in October 2029, with no covenant breaches.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "4. Risk Factors and Regulatory Compliance",
              level: 1,
              paragraphs: [
                "Key operational risks include multi-cloud egress pricing volatility and specialized accelerator supply lead times of 18 to 24 weeks. A prolonged shortage of high-bandwidth memory modules could delay planned capacity deployments in Northern Virginia and Frankfurt.",
                "Aurora Cloud maintains SOC 2 Type II, ISO 27001, and HIPAA attestations, and completed EU AI Act transparency readiness audits across all commercial endpoints in Q4 FY2025.",
              ],
            },
          ],
        },
        {
          sections: [
            {
              title: "5. FY2026 Outlook and Strategic Priorities",
              level: 1,
              paragraphs: [
                "For Fiscal Year 2026, management guides total revenue between $530.0 million and $545.0 million (28% to 32% YoY growth) and targets an Adjusted EBITDA margin of 19.0%.",
                "Strategic priorities include launching sovereign data zones in Singapore and Tokyo during H1 FY2026 and expanding automated audit-trail citations for regulated enterprise workflows.",
              ],
            },
          ],
        },
      ]
    );
  }

  const defaultDataset: DatasetItem[] = [
    {
      pdf: "data/sample_pdfs/transformer_architecture_notes.pdf",
      category: "research_paper",
      question: "Why does Scaled Dot-Product Attention divide by sqrt(d_k), and how many heads does the base Multi-Head Attention use?",
      reference_answer:
        "It divides by sqrt(d_k) to prevent large dot products from pushing the softmax function into regions with extremely small gradients. Base Multi-Head Attention uses h = 8 parallel heads with d_k = d_v = 64 and d_model = 512.",
      relevant_pages: [2],
    },
    {
      pdf: "data/sample_pdfs/transformer_architecture_notes.pdf",
      category: "research_paper",
      question: "What optimizer parameters, warmup steps, and dropout rate were used during Transformer training?",
      reference_answer:
        "Training used the Adam optimizer with beta_1 = 0.9, beta_2 = 0.98, epsilon = 1e-9, warmup_steps = 4000, residual dropout P_drop = 0.1, and label smoothing epsilon_ls = 0.1.",
      relevant_pages: [4],
    },
    {
      pdf: "data/sample_pdfs/transformer_architecture_notes.pdf",
      category: "research_paper",
      question: "What BLEU scores did the Transformer achieve on WMT 2014 English-to-German and English-to-French, and what happened with h = 1 head?",
      reference_answer:
        "The Big Transformer achieved 28.4 BLEU on WMT 2014 English-to-German and 41.8 BLEU on English-to-French. Single-head attention (h = 1) degraded BLEU by 0.9 points compared to h = 8.",
      relevant_pages: [5],
    },
    {
      pdf: "data/sample_pdfs/transformer_architecture_notes.pdf",
      category: "research_paper",
      question: "What is the main computational limitation of standard self-attention for long documents?",
      reference_answer:
        "Standard full self-attention incurs O(n^2) memory and computational complexity with respect to sequence length n, limiting context window scaling on very long documents.",
      relevant_pages: [6],
    },
    {
      pdf: "data/sample_pdfs/aurora_cloud_annual_report.pdf",
      category: "report",
      question: "What were Aurora Cloud's FY2025 GAAP gross margin, Adjusted EBITDA, and R&D investment?",
      reference_answer:
        "GAAP Gross Margin was 76.4%, Non-GAAP Adjusted EBITDA was $68.2 million (16.5% margin), and R&D investment totaled $94.1 million (22.8% of revenue).",
      relevant_pages: [2],
    },
    {
      pdf: "data/sample_pdfs/aurora_cloud_annual_report.pdf",
      category: "report",
      question: "How much cash did Aurora Cloud hold at year-end, and what are the terms of its Senior Term Loan?",
      reference_answer:
        "Aurora Cloud held $245.0 million in cash, cash equivalents, and marketable securities. Its $90.0 million Senior Term Loan bears interest at SOFR + 2.25% and matures in October 2029.",
      relevant_pages: [3],
    },
    {
      pdf: "data/sample_pdfs/aurora_cloud_annual_report.pdf",
      category: "report",
      question: "What supply chain lead times and compliance certifications are noted in the Risk Factors section?",
      reference_answer:
        "Specialized accelerator supply lead times are 18 to 24 weeks. Aurora Cloud maintains SOC 2 Type II, ISO 27001, and HIPAA attestations and completed EU AI Act transparency readiness audits.",
      relevant_pages: [4],
    },
    {
      pdf: "data/sample_pdfs/aurora_cloud_annual_report.pdf",
      category: "report",
      question: "Compare Aurora Cloud's FY2025 total revenue and Adjusted EBITDA margin against its FY2026 guidance.",
      reference_answer:
        "FY2025 total revenue was $412.6 million with a 16.5% Adjusted EBITDA margin, whereas FY2026 guidance projects $530.0 million to $545.0 million in revenue and a 19.0% Adjusted EBITDA margin.",
      relevant_pages: [1, 2, 5],
    },
  ];

  if (!fs.existsSync(EVAL_DATASET_PATH)) {
    fs.writeFileSync(EVAL_DATASET_PATH, JSON.stringify(defaultDataset, null, 2), "utf-8");
  }

  return { pdfs: [paperPath, reportPath], datasetPath: EVAL_DATASET_PATH };
}
