import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Download,
  FileCode2,
  FileSpreadsheet,
  FlaskConical,
  History,
  Loader2,
  Play,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { auth, authFetch } from "../firebase";
import {
  type EvalRunSummary,
  listEvalRunsFromFirestore,
  saveEvalRunToFirestore,
} from "../services/firestoreService";
import type { DatasetItem, EmbedderVerification, EvalRow } from "../types";

function avg(nums: Array<number | null | undefined>): number | null {
  const valid = nums.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function fmt(val: number | null, digits = 3): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "\u2014";
  return val.toFixed(digits);
}

export function EvaluationLab() {
  const [activeStep, setActiveStep] = useState<
    "dataset" | "embedder" | "run" | "csv" | "report" | "compare"
  >("dataset");

  const [items, setItems] = useState<DatasetItem[]>([]);
  const [samplePdfs, setSamplePdfs] = useState<string[]>([]);
  const [datasetSavedMsg, setDatasetSavedMsg] = useState<string | null>(null);

  const [embedderReport, setEmbedderReport] = useState<EmbedderVerification | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [k, setK] = useState(5);
  const [chunkChars, setChunkChars] = useState(1000);
  const [overlap, setOverlap] = useState(150);
  const [useExpert, setUseExpert] = useState(true);
  const [running, setRunning] = useState(false);
  const [runLogs, setRunLogs] = useState<string[]>([]);

  const [rows, setRows] = useState<EvalRow[]>([]);
  const [csvText, setCsvText] = useState("");
  const [reportMd, setReportMd] = useState("");
  const [pastRuns, setPastRuns] = useState<EvalRunSummary[]>([]);
  const [systemFilter, setSystemFilter] = useState<"all" | "tree" | "vector">("all");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    authFetch("/api/evaluation/dataset")
      .then((r) => r.json())
      .then((d) => {
        setItems(d.items || []);
        setSamplePdfs(d.samplePdfs || []);
      })
      .catch(() => {});

    authFetch("/api/evaluation/results")
      .then((r) => r.json())
      .then((d) => {
        if (d.exists) {
          setRows(d.rows || []);
          setCsvText(d.csv || "");
          setReportMd(d.reportMd || "");
        }
      })
      .catch(() => {});

    const uid = auth.currentUser?.uid;
    if (uid) {
      listEvalRunsFromFirestore(uid)
        .then(setPastRuns)
        .catch(() => {});
    }
  }, []);

  const saveDataset = async () => {
    setError(null);
    setDatasetSavedMsg(null);
    try {
      const resp = await authFetch("/api/evaluation/dataset", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to save dataset");
      setDatasetSavedMsg(`Saved ${data.saved} questions to ${data.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save dataset");
    }
  };

  const verifyEmbedder = async () => {
    setError(null);
    setVerifying(true);
    try {
      const resp = await authFetch("/api/evaluation/verify-embedder", { method: "POST" });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Embedder verification failed");
      setEmbedderReport(data as EmbedderVerification);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Embedder verification failed");
    } finally {
      setVerifying(false);
    }
  };

  const runEval = async () => {
    setError(null);
    setRunning(true);
    setRunLogs(["Starting Tree RAG vs Vector RAG evaluation..."]);
    try {
      const resp = await authFetch("/api/evaluation/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ k, chunkChars, overlap, useExpert }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Evaluation failed");
      const nextRows = (data.rows || []) as EvalRow[];
      const nextCsv = String(data.csv || "");
      const nextMd = String(data.reportMd || "");

      setRows(nextRows);
      setCsvText(nextCsv);
      setReportMd(nextMd);
      setRunLogs(data.logs || ["Evaluation complete."]);

      const uid = auth.currentUser?.uid;
      if (uid && nextRows.length > 0) {
        await saveEvalRunToFirestore(uid, nextRows, nextMd, k);
        const updated = await listEvalRunsFromFirestore(uid);
        setPastRuns(updated);
      }

      setActiveStep("compare");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluation failed");
    } finally {
      setRunning(false);
    }
  };

  const downloadProtectedFile = async (filename: "results.csv" | "report.md") => {
    const resp = await authFetch(`/api/evaluation/files/${filename}`);
    if (!resp.ok) return;
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const treeRows = useMemo(() => rows.filter((r) => r.system === "tree"), [rows]);
  const vectorRows = useMemo(() => rows.filter((r) => r.system === "vector"), [rows]);
  const filteredRows = useMemo(
    () => (systemFilter === "all" ? rows : rows.filter((r) => r.system === systemFilter)),
    [rows, systemFilter]
  );

  const hasResults = rows.length > 0;

  const steps: Array<{
    id: typeof activeStep;
    stepNum: number;
    label: string;
    done: boolean;
  }> = [
    { id: "dataset", stepNum: 1, label: "my_dataset.json", done: items.length > 0 },
    { id: "embedder", stepNum: 2, label: "Verify Vector Embedder", done: Boolean(embedderReport?.ok) },
    { id: "run", stepNum: 3, label: "Run Evaluation", done: hasResults },
    { id: "csv", stepNum: 4, label: "results.csv", done: Boolean(csvText) },
    { id: "report", stepNum: 5, label: "report.md", done: Boolean(reportMd) },
    { id: "compare", stepNum: 6, label: "Tree vs Vector", done: hasResults },
  ];

  const comparisonMetrics = useMemo(() => {
    if (!hasResults) return [];
    return [
      {
        label: `Recall@${k}`,
        tree: avg(treeRows.map((r) => r.recall_at_k)),
        vector: avg(vectorRows.map((r) => r.recall_at_k)),
        higherBetter: true,
      },
      {
        label: `Precision@${k}`,
        tree: avg(treeRows.map((r) => r.precision_at_k)),
        vector: avg(vectorRows.map((r) => r.precision_at_k)),
        higherBetter: true,
      },
      {
        label: "MRR",
        tree: avg(treeRows.map((r) => r.mrr)),
        vector: avg(vectorRows.map((r) => r.mrr)),
        higherBetter: true,
      },
      {
        label: "Correctness (Judge)",
        tree: avg(treeRows.map((r) => r.correctness)),
        vector: avg(vectorRows.map((r) => r.correctness)),
        higherBetter: true,
      },
      {
        label: "Faithfulness (Judge)",
        tree: avg(treeRows.map((r) => r.faithfulness)),
        vector: avg(vectorRows.map((r) => r.faithfulness)),
        higherBetter: true,
      },
      {
        label: "Citation Accuracy",
        tree: avg(treeRows.map((r) => r.citation_accuracy)),
        vector: avg(vectorRows.map((r) => r.citation_accuracy)),
        higherBetter: true,
      },
      {
        label: "Citation Grounding",
        tree: avg(treeRows.map((r) => r.citation_grounding)),
        vector: avg(vectorRows.map((r) => r.citation_grounding)),
        higherBetter: true,
      },
      {
        label: "Avg Latency (s)",
        tree: avg(treeRows.map((r) => r.latency_s)),
        vector: avg(vectorRows.map((r) => r.latency_s)),
        higherBetter: false,
      },
    ];
  }, [hasResults, treeRows, vectorRows, k]);

  const pairedQuestions = useMemo(() => {
    const map = new Map<string, { tree?: EvalRow; vector?: EvalRow }>();
    for (const r of rows) {
      const key = `${r.pdf}|||${r.question}`;
      if (!map.has(key)) map.set(key, {});
      const entry = map.get(key)!;
      if (r.system === "tree") entry.tree = r;
      else if (r.system === "vector") entry.vector = r;
    }
    return Array.from(map.values());
  }, [rows]);

  return (
    <div className="space-y-5">
      {/* Header + 6-step workflow bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-indigo-600" />
              Evaluation Lab: Tree RAG vs Vector RAG
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Benchmark hierarchical LLM tree search against chunk-embedding cosine retrieval on{" "}
              <code>data/evaluation_dataset/my_dataset.json</code>.
            </p>
          </div>
          {hasResults && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void downloadProtectedFile("results.csv")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                results.csv
              </button>
              <button
                type="button"
                onClick={() => void downloadProtectedFile("report.md")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                report.md
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {steps.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveStep(s.id)}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-left text-xs font-medium transition cursor-pointer ${
                activeStep === s.id
                  ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {s.done ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <span className="w-4 h-4 rounded-full border border-slate-300 text-[10px] flex items-center justify-center shrink-0">
                  {s.stepNum}
                </span>
              )}
              <span className="truncate">{s.label}</span>
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-2.5 text-sm text-red-800">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <div>{error}</div>
        </div>
      )}

      {/* Step 1: my_dataset.json */}
      {activeStep === "dataset" && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-slate-900">
                Step 1: Ground-Truth Dataset (<code>data/evaluation_dataset/my_dataset.json</code>)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Edit questions, reference answers, and verified <code>relevant_pages</code> against
                the sample PDFs.
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    {
                      pdf: samplePdfs[0] || "data/sample_pdfs/transformer_architecture_notes.pdf",
                      category: "research_paper",
                      question: "",
                      reference_answer: "",
                      relevant_pages: [1],
                    },
                  ])
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Question
              </button>
              <button
                type="button"
                onClick={() => void saveDataset()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save my_dataset.json
              </button>
            </div>
          </div>

          {datasetSavedMsg && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
              {datasetSavedMsg}
            </div>
          )}

          <div className="space-y-3">
            {items.map((it, idx) => (
              <div
                key={idx}
                className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3"
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <div className="md:col-span-5">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      PDF Path
                    </label>
                    <select
                      value={it.pdf}
                      onChange={(e) => {
                        const val = e.target.value;
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, pdf: val } : row))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      {Array.from(new Set([...samplePdfs, it.pdf])).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Category
                    </label>
                    <select
                      value={it.category}
                      onChange={(e) => {
                        const val = e.target.value;
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, category: val } : row))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="research_paper">research_paper</option>
                      <option value="report">report</option>
                      <option value="academic_notes">academic_notes</option>
                      <option value="manual">manual</option>
                      <option value="other">other</option>
                    </select>
                  </div>
                  <div className="md:col-span-3">
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Verified Relevant Pages (comma-sep)
                    </label>
                    <input
                      type="text"
                      value={it.relevant_pages.join(", ")}
                      onChange={(e) => {
                        const nums = e.target.value
                          .split(",")
                          .map((s) => Number.parseInt(s.trim(), 10))
                          .filter((n) => Number.isFinite(n) && n > 0);
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, relevant_pages: nums } : row))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div className="md:col-span-1 flex items-end justify-end">
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-red-600 cursor-pointer"
                      title="Delete question"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Question
                    </label>
                    <textarea
                      rows={2}
                      value={it.question}
                      onChange={(e) => {
                        const val = e.target.value;
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, question: val } : row))
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Reference Answer
                    </label>
                    <textarea
                      rows={2}
                      value={it.reference_answer}
                      onChange={(e) => {
                        const val = e.target.value;
                        setItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, reference_answer: val } : row
                          )
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Step 2: Verify Vector Embedder */}
      {activeStep === "embedder" && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="font-semibold text-slate-900">
                Step 2: Verify Dense Vector Embeddings (VectorRAG Baseline)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Runs a live semantic cosine-similarity probe using <code>gemini-embedding-2</code>{" "}
                to confirm the Vector RAG baseline is ready before benchmarking.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void verifyEmbedder()}
              disabled={verifying}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              {verifying && <Loader2 className="w-4 h-4 animate-spin" />}
              Verify Embeddings
            </button>
          </div>

          {embedderReport && (
            <div
              className={`rounded-xl border p-4 space-y-2 ${
                embedderReport.ok
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}
            >
              <div className="font-semibold text-sm">{embedderReport.message}</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
                <div className="bg-white/80 rounded-lg p-2.5 border border-emerald-200/60">
                  <div className="text-slate-500">Model</div>
                  <div className="font-semibold mt-0.5">{embedderReport.model}</div>
                </div>
                <div className="bg-white/80 rounded-lg p-2.5 border border-emerald-200/60">
                  <div className="text-slate-500">Vector Dimensions</div>
                  <div className="font-semibold mt-0.5">{embedderReport.dimensions}</div>
                </div>
                <div className="bg-white/80 rounded-lg p-2.5 border border-emerald-200/60">
                  <div className="text-slate-500">Related Cosine Sim</div>
                  <div className="font-semibold mt-0.5">{embedderReport.similar_pair_score}</div>
                </div>
                <div className="bg-white/80 rounded-lg p-2.5 border border-emerald-200/60">
                  <div className="text-slate-500">Unrelated Cosine Sim</div>
                  <div className="font-semibold mt-0.5">{embedderReport.dissimilar_pair_score}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Run Evaluation */}
      {activeStep === "run" && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div>
            <h3 className="font-semibold text-slate-900">
              Step 3: Run Tree RAG vs Vector RAG Evaluation
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Indexes each dataset PDF with both <code>TreeSystem</code> and{" "}
              <code>VectorRAG</code>, grades answers with the LLM judge, writes{" "}
              <code>evaluation_results/results.csv</code> &amp; <code>report.md</code>, and saves the
              run summary to your Firestore history.
            </p>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Top-K (metrics)</label>
              <input
                type="number"
                min={1}
                max={15}
                value={k}
                onChange={(e) => setK(Number(e.target.value) || 5)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Vector Chunk Chars
              </label>
              <input
                type="number"
                min={300}
                max={3000}
                step={100}
                value={chunkChars}
                onChange={(e) => setChunkChars(Number(e.target.value) || 1000)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Vector Overlap
              </label>
              <input
                type="number"
                min={0}
                max={500}
                step={50}
                value={overlap}
                onChange={(e) => setOverlap(Number(e.target.value) || 150)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useExpert}
                  onChange={(e) => setUseExpert(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Use Expert Rules (Tree)
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void runEval()}
            disabled={running || items.length === 0}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
            {running
              ? `Running evaluation across ${items.length} questions...`
              : `Run Evaluation (${items.length} questions \u00d7 2 systems)`}
          </button>

          {runLogs.length > 0 && (
            <div className="rounded-lg bg-slate-900 text-slate-100 p-3 font-mono text-xs space-y-1 max-h-52 overflow-auto">
              {runLogs.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}

          {pastRuns.length > 0 && (
            <div className="pt-4 border-t border-slate-200 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <History className="w-4 h-4 text-slate-500" />
                Saved Benchmark History (Firestore)
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {pastRuns.slice(0, 4).map((run) => (
                  <button
                    key={run.run_id}
                    type="button"
                    onClick={() => {
                      setReportMd(run.report_md);
                      setActiveStep("report");
                    }}
                    className="text-left p-3 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs space-y-1 cursor-pointer"
                  >
                    <div className="font-semibold text-slate-800">
                      {run.question_count} questions (k={run.k})
                    </div>
                    <div className="text-slate-600">
                      Recall: Tree {run.tree_recall.toFixed(2)} vs Vector {run.vector_recall.toFixed(2)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 4: evaluation_results/results.csv */}
      {activeStep === "csv" && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
              <h3 className="font-semibold text-slate-900">
                Step 4: <code>evaluation_results/results.csv</code>
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={systemFilter}
                onChange={(e) => setSystemFilter(e.target.value as "all" | "tree" | "vector")}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">All systems ({rows.length})</option>
                <option value="tree">tree ({treeRows.length})</option>
                <option value="vector">vector ({vectorRows.length})</option>
              </select>
              {csvText && (
                <button
                  type="button"
                  onClick={() => void downloadProtectedFile("results.csv")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV
                </button>
              )}
            </div>
          </div>

          {!hasResults ? (
            <p className="text-sm text-slate-500">
              No evaluation results yet. Run Step 3 first to generate{" "}
              <code>evaluation_results/results.csv</code>.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">System</th>
                      <th className="px-3 py-2">PDF</th>
                      <th className="px-3 py-2">Question</th>
                      <th className="px-3 py-2">Recall@{k}</th>
                      <th className="px-3 py-2">Prec@{k}</th>
                      <th className="px-3 py-2">MRR</th>
                      <th className="px-3 py-2">Correct</th>
                      <th className="px-3 py-2">Faithful</th>
                      <th className="px-3 py-2">Cite Acc</th>
                      <th className="px-3 py-2">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredRows.map((r, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-semibold">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] ${
                              r.system === "tree"
                                ? "bg-indigo-50 text-indigo-700"
                                : "bg-amber-50 text-amber-800"
                            }`}
                          >
                            {r.system}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-600 max-w-[140px] truncate">
                          {r.pdf}
                        </td>
                        <td className="px-3 py-2 text-slate-800 max-w-[260px] truncate">
                          {r.question}
                        </td>
                        <td className="px-3 py-2 font-mono">{fmt(r.recall_at_k, 2)}</td>
                        <td className="px-3 py-2 font-mono">{fmt(r.precision_at_k, 2)}</td>
                        <td className="px-3 py-2 font-mono">{fmt(r.mrr, 2)}</td>
                        <td className="px-3 py-2 font-mono">{fmt(r.correctness, 2)}</td>
                        <td className="px-3 py-2 font-mono">{fmt(r.faithfulness, 2)}</td>
                        <td className="px-3 py-2 font-mono">{fmt(r.citation_accuracy, 2)}</td>
                        <td className="px-3 py-2 font-mono">{r.latency_s}s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <details className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <summary className="text-xs font-medium text-slate-700 cursor-pointer">
                  View raw CSV contents
                </summary>
                <pre className="mt-2 text-[11px] font-mono text-slate-700 overflow-x-auto max-h-64">
                  {csvText}
                </pre>
              </details>
            </>
          )}
        </div>
      )}

      {/* Step 5: evaluation_results/report.md */}
      {activeStep === "report" && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-5 h-5 text-indigo-600" />
              <h3 className="font-semibold text-slate-900">
                Step 5: <code>evaluation_results/report.md</code>
              </h3>
            </div>
            {reportMd && (
              <button
                type="button"
                onClick={() => void downloadProtectedFile("report.md")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download report.md
              </button>
            )}
          </div>

          {!reportMd ? (
            <p className="text-sm text-slate-500">
              No report generated yet. Run Step 3 first to produce{" "}
              <code>evaluation_results/report.md</code>.
            </p>
          ) : (
            <div className="prose-doc text-sm border border-slate-200 rounded-xl p-5 bg-slate-50 overflow-x-auto">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{reportMd}</ReactMarkdown>
            </div>
          )}
        </div>
      )}

      {/* Step 6: Compare Tree RAG vs Vector RAG */}
      {activeStep === "compare" && (
        <div className="space-y-5">
          {!hasResults ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
              Run Step 3 first to compare <strong>Tree RAG</strong> vs{" "}
              <strong>Vector RAG</strong> across your dataset.
            </div>
          ) : (
            <>
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <div className="flex items-center gap-2 mb-4">
                  <BarChart3 className="w-5 h-5 text-indigo-600" />
                  <h3 className="font-semibold text-slate-900">
                    Step 6: Head-to-Head Comparison (Tree RAG vs Vector RAG)
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {comparisonMetrics.map((m) => {
                    const t = m.tree ?? 0;
                    const v = m.vector ?? 0;
                    const treeWins = m.higherBetter ? t > v : t < v;
                    const tie = Math.abs(t - v) < 0.001;
                    return (
                      <div
                        key={m.label}
                        className="rounded-xl border border-slate-200 p-3.5 bg-slate-50"
                      >
                        <div className="text-xs font-medium text-slate-500">{m.label}</div>
                        <div className="mt-2 flex items-baseline justify-between">
                          <div>
                            <div className="text-[11px] text-indigo-600 font-semibold">
                              Tree RAG
                            </div>
                            <div className="text-lg font-bold text-slate-900">
                              {fmt(m.tree)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[11px] text-amber-700 font-semibold">
                              Vector RAG
                            </div>
                            <div className="text-lg font-bold text-slate-700">
                              {fmt(m.vector)}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2 text-[11px] font-medium">
                          {tie ? (
                            <span className="text-slate-500">Tie</span>
                          ) : treeWins ? (
                            <span className="text-emerald-700">Tree RAG leads</span>
                          ) : (
                            <span className="text-amber-700">Vector RAG leads</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <h4 className="font-semibold text-slate-900">
                  Per-Question Retrieval &amp; Answer Comparison
                </h4>
                <div className="space-y-4">
                  {pairedQuestions.map((pair, idx) => {
                    const q = pair.tree || pair.vector!;
                    return (
                      <div
                        key={idx}
                        className="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-semibold text-slate-900">{q.question}</div>
                          <span className="text-xs text-slate-500">
                            {q.pdf} &middot; Gold pages: [{q.relevant_pages.join(", ")}]
                          </span>
                        </div>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                          {pair.tree && (
                            <div className="bg-white border border-indigo-200 rounded-lg p-3 space-y-1.5">
                              <div className="flex items-center justify-between text-xs font-semibold text-indigo-700">
                                <span>Tree RAG</span>
                                <span>
                                  R@{k}: {fmt(pair.tree.recall_at_k, 2)} &middot; Correct:{" "}
                                  {fmt(pair.tree.correctness, 2)} &middot; Faithful:{" "}
                                  {fmt(pair.tree.faithfulness, 2)}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Retrieved: {pair.tree.retrieved.join(" | ") || "None"}
                              </div>
                              <div className="text-xs text-slate-800 whitespace-pre-wrap">
                                {pair.tree.answer}
                              </div>
                              {pair.tree.judge_notes && (
                                <div className="text-[11px] text-slate-500 italic pt-1">
                                  Judge: {pair.tree.judge_notes}
                                </div>
                              )}
                            </div>
                          )}
                          {pair.vector && (
                            <div className="bg-white border border-amber-200 rounded-lg p-3 space-y-1.5">
                              <div className="flex items-center justify-between text-xs font-semibold text-amber-800">
                                <span>Vector RAG</span>
                                <span>
                                  R@{k}: {fmt(pair.vector.recall_at_k, 2)} &middot; Correct:{" "}
                                  {fmt(pair.vector.correctness, 2)} &middot; Faithful:{" "}
                                  {fmt(pair.vector.faithfulness, 2)}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Retrieved: {pair.vector.retrieved.join(" | ") || "None"}
                              </div>
                              <div className="text-xs text-slate-800 whitespace-pre-wrap">
                                {pair.vector.answer}
                              </div>
                              {pair.vector.judge_notes && (
                                <div className="text-[11px] text-slate-500 italic pt-1">
                                  Judge: {pair.vector.judge_notes}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
