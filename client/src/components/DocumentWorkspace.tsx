import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FileText,
  GitBranch,
  Loader2,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { authFetch } from "../firebase";
import type { ChatMessage, ChunkMeta, DocumentTree, RAGResult, TreeNode } from "../types";
import { ConceptTreeExplorer } from "./ConceptTreeExplorer";
import { PdfPagePreview } from "./PdfPagePreview";

interface DocumentWorkspaceProps {
  tree: DocumentTree;
  pageTexts: string[];
  chat: ChatMessage[];
  onAppendMessages: (docId: string, newMessages: ChatMessage[]) => Promise<void>;
  onClearChat: (docId: string) => Promise<void>;
  summaries: Record<string, string>;
  onSummaryUpdate: (key: string, value: string) => void;
  useExpert: boolean;
  onToggleExpert: (v: boolean) => void;
  customRules: string;
  onCustomRulesChange: (v: string) => void;
  onCustomRulesBlur: () => void;
  previewPage: number;
  onPreviewPageChange: (page: number) => void;
  highlightedNodeIds: Set<string>;
  onHighlightedNodesChange: (ids: Set<string>) => void;
  leftOpen: boolean;
  onToggleLeft: () => void;
}

function flattenNodes(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (list: TreeNode[]) => {
    for (const n of list) {
      out.push(n);
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

function findDeepestNodePath(nodes: TreeNode[], page: number, trail: string[] = []): string | null {
  for (const n of nodes) {
    if (page >= n.start_page && page <= n.end_page) {
      const nextTrail = [...trail, n.title];
      if (n.children?.length) {
        const deeper = findDeepestNodePath(n.children, page, nextTrail);
        if (deeper) return deeper;
      }
      return nextTrail.join(" \u203a ");
    }
  }
  return null;
}

function pagesLabel(s: ChunkMeta): string {
  return s.start_page === s.end_page ? `p.${s.start_page}` : `pp.${s.start_page}\u2013${s.end_page}`;
}

export function DocumentWorkspace({
  tree,
  pageTexts,
  chat,
  onAppendMessages,
  onClearChat,
  summaries,
  onSummaryUpdate,
  useExpert,
  onToggleExpert,
  customRules,
  onCustomRulesChange,
  onCustomRulesBlur,
  previewPage,
  onPreviewPageChange,
  highlightedNodeIds,
  onHighlightedNodesChange,
  leftOpen,
  onToggleLeft,
}: DocumentWorkspaceProps) {
  const [rightOpen, setRightOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<"ask" | "tree" | "summaries" | "details">("ask");
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string>("");
  const [streamingText, setStreamingText] = useState<string>("");
  const [pendingUserMsg, setPendingUserMsg] = useState<ChatMessage | null>(null);
  const [matchedSectionTitle, setMatchedSectionTitle] = useState<string | null>(null);

  const [summarizingDoc, setSummarizingDoc] = useState(false);
  const [summarizingSec, setSummarizingSec] = useState(false);
  const [expandedReasoning, setExpandedReasoning] = useState<Record<number, boolean>>({});
  const [showRulesPopover, setShowRulesPopover] = useState(false);

  const flatNodes = useMemo(() => flattenNodes(tree.nodes), [tree.nodes]);
  const topNodes = useMemo(() => flatNodes.filter((n) => n.level <= 2), [flatNodes]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>(topNodes[0]?.node_id || "");

  const activeSectionPath = useMemo(
    () => findDeepestNodePath(tree.nodes, previewPage),
    [tree.nodes, previewPage]
  );

  const docSummaryKey = `${tree.doc_id}:__doc__`;
  const secSummaryKey = `${tree.doc_id}:${selectedSectionId}`;

  const submitQuestion = async (rawQuestion: string) => {
    const q = rawQuestion.trim();
    if (!q || asking) return;
    setQuestion("");
    setActiveTab("ask");
    setRightOpen(true);

    const history = chat.map((m) => ({ role: m.role, content: m.content }));
    const userMsg: ChatMessage = { role: "user", content: q };
    setPendingUserMsg(userMsg);
    setStreamingText("");
    setStreamStatus("Navigating document tree...");
    setAsking(true);

    try {
      const resp = await authFetch(`/api/documents/${tree.doc_id}/ask-stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          history,
          useExpert,
          customRules,
          tree,
        }),
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error((errData as { error?: string }).error || "Streaming request failed");
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalResult: RAGResult | null = null;
      let accumulated = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const evt of events) {
          const line = evt.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          const payload = JSON.parse(line.slice(6)) as
            | { type: "status"; message: string }
            | { type: "delta"; text: string }
            | { type: "done"; result: RAGResult }
            | { type: "error"; error: string };

          if (payload.type === "status") {
            setStreamStatus(payload.message);
          } else if (payload.type === "delta") {
            accumulated += payload.text;
            setStreamingText(accumulated);
          } else if (payload.type === "done") {
            finalResult = payload.result;
          } else if (payload.type === "error") {
            throw new Error(payload.error);
          }
        }
      }

      if (!finalResult) {
        throw new Error("Stream ended without a final response.");
      }

      const assistantMsg: ChatMessage = {
        role: "assistant",
        content: finalResult.answer,
        sources: finalResult.sources,
        meta: finalResult,
      };
      await onAppendMessages(tree.doc_id, [userMsg, assistantMsg]);

      const nextHighlightIds = new Set(finalResult.retrieved.map((r) => r.node_id));
      onHighlightedNodesChange(nextHighlightIds);

      if (finalResult.sources?.length > 0) {
        onPreviewPageChange(finalResult.sources[0].start_page);
        setMatchedSectionTitle(finalResult.sources[0].title);
      }
    } catch (err) {
      const errorMsg: ChatMessage = {
        role: "assistant",
        content: `Error: ${err instanceof Error ? err.message : "Request failed"}`,
        sources: [],
      };
      await onAppendMessages(tree.doc_id, [userMsg, errorMsg]);
    } finally {
      setPendingUserMsg(null);
      setStreamingText("");
      setStreamStatus("");
      setAsking(false);
    }
  };

  const handleAsk = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const handleSummarize = async (nodeId: string | null) => {
    if (nodeId === null) setSummarizingDoc(true);
    else setSummarizingSec(true);
    try {
      const resp = await authFetch(`/api/documents/${tree.doc_id}/summarize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId, tree }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Summarization failed");
      onSummaryUpdate(nodeId === null ? docSummaryKey : `${tree.doc_id}:${nodeId}`, data.summary);
    } catch (err) {
      onSummaryUpdate(
        nodeId === null ? docSummaryKey : `${tree.doc_id}:${nodeId}`,
        `Error: ${err instanceof Error ? err.message : "Failed to summarize"}`
      );
    } finally {
      setSummarizingDoc(false);
      setSummarizingSec(false);
    }
  };

  const handleJumpToCitation = (source: ChunkMeta) => {
    onPreviewPageChange(source.start_page);
    setMatchedSectionTitle(source.title);
    onHighlightedNodesChange(new Set([source.node_id]));
  };

  const suggestedPrompts = useMemo(() => {
    const prompts: string[] = [
      `Give me a concise conceptual overview of ${tree.doc_name}`,
    ];
    for (const n of topNodes.slice(0, 2)) {
      prompts.push(`Explain "${n.title}" and its key findings`);
    }
    return prompts;
  }, [tree.doc_name, topNodes]);

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Center Pane: Crisp PDF / Text Reader */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        <PdfPagePreview
          docId={tree.doc_id}
          numPages={tree.num_pages}
          page={previewPage}
          onPageChange={(p) => {
            onPreviewPageChange(p);
            setMatchedSectionTitle(null);
          }}
          pageTexts={pageTexts}
          activeSectionPath={activeSectionPath}
          matchedSectionTitle={matchedSectionTitle}
          leftOpen={leftOpen}
          onToggleLeft={onToggleLeft}
          rightOpen={rightOpen}
          onToggleRight={() => setRightOpen((v) => !v)}
        />
      </div>

      {/* Right Pane: Research Assistant & Vectorless Tree Explorer */}
      {rightOpen && (
        <aside className="w-full md:w-[420px] xl:w-[460px] shrink-0 bg-white border-l border-zinc-200 flex flex-col min-h-0">
          {/* Underlined tab navigation matching reference UI */}
          <div className="h-11 shrink-0 px-4 border-b border-zinc-200 flex items-center justify-between gap-2">
            <nav className="flex items-center gap-5 h-full">
              {(
                [
                  { id: "ask", label: "Ask" },
                  { id: "tree", label: "Tree Map" },
                  { id: "summaries", label: "Summaries" },
                  { id: "details", label: "Details" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative h-full flex items-center text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition ${
                    activeTab === tab.id
                      ? "text-zinc-950 font-semibold"
                      : "text-zinc-500 hover:text-zinc-800"
                  }`}
                >
                  {tab.label}
                  {activeTab === tab.id && (
                    <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-zinc-950 rounded-full" />
                  )}
                </button>
              ))}
            </nav>

            {activeTab === "ask" && chat.length > 0 && (
              <button
                type="button"
                onClick={() => void onClearChat(tree.doc_id)}
                title="Clear conversation"
                className="p-1.5 rounded-md text-zinc-400 hover:text-red-600 hover:bg-zinc-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Ask Tab */}
          {activeTab === "ask" && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-auto px-4 py-4 space-y-5">
                {chat.length === 0 && !pendingUserMsg && (
                  <div className="space-y-4 py-2">
                    <div className="space-y-1">
                      <h3 className="text-sm font-semibold text-zinc-900">
                        Understand this paper via its concept tree
                      </h3>
                      <p className="text-xs text-zinc-500 leading-relaxed">
                        Ask a question below. DocuMind reasons over the document&apos;s section
                        hierarchy instead of flat embeddings, and cites exact pages.
                      </p>
                    </div>
                    <div className="space-y-2">
                      {suggestedPrompts.map((promptText, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => void submitQuestion(promptText)}
                          className="w-full text-left px-3.5 py-2.5 rounded-xl border border-zinc-200 bg-[#FAFAFB] hover:bg-zinc-100 text-xs text-zinc-800 transition cursor-pointer"
                        >
                          {promptText}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {chat.map((m, idx) =>
                  m.role === "user" ? (
                    <div
                      key={idx}
                      className="rounded-2xl bg-[#F3F4F6] text-zinc-900 px-4 py-3 text-[13.5px] leading-relaxed"
                    >
                      {m.content}
                    </div>
                  ) : (
                    <div key={idx} className="space-y-3">
                      {/* Collapsible Tree Traversal Step Indicator (like "Thought and read docs 2 steps") */}
                      {m.meta && (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedReasoning((prev) => ({ ...prev, [idx]: !prev[idx] }))
                            }
                            className="inline-flex items-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-900 cursor-pointer"
                          >
                            {expandedReasoning[idx] ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                            <span>
                              Traversed tree &middot; {m.meta.retrieved.length}{" "}
                              {m.meta.retrieved.length === 1 ? "section" : "sections"}
                              {m.meta.refinements > 0
                                ? ` (${m.meta.refinements + 1} steps)`
                                : ""}
                            </span>
                          </button>

                          {expandedReasoning[idx] && (
                            <div className="mt-2 rounded-xl border border-zinc-200 bg-[#FAFAFB] p-3 text-xs text-zinc-600 space-y-2">
                              <div>
                                <span className="font-semibold text-zinc-800">Query intent:</span>{" "}
                                {m.meta.standalone_query} ({m.meta.query_type})
                              </div>
                              <div>
                                <span className="font-semibold text-zinc-800">
                                  Tree routing logic:
                                </span>{" "}
                                {m.meta.thinking || "Direct section match"}
                              </div>
                              {m.meta.retrieved.length > 0 && (
                                <div className="space-y-1 pt-1">
                                  <div className="font-semibold text-zinc-800">
                                    Traversed tree path:
                                  </div>
                                  {m.meta.retrieved.map((r) => (
                                    <button
                                      key={r.node_id}
                                      type="button"
                                      onClick={() => handleJumpToCitation(r)}
                                      className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-white border border-zinc-200 hover:border-zinc-400 cursor-pointer"
                                    >
                                      <span className="flex items-center gap-1.5 truncate text-zinc-800">
                                        <GitBranch className="w-3 h-3 text-zinc-500 shrink-0" />
                                        <span className="truncate">{r.path || r.title}</span>
                                      </span>
                                      <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                                        {pagesLabel(r)}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                              <div className="text-[11px] text-zinc-400 tabular-nums pt-1 border-t border-zinc-200/70">
                                {m.meta.latency_s}s &middot; {m.meta.usage?.calls ?? 0} LLM calls
                                &middot; {m.meta.usage?.input_tokens ?? 0} in /{" "}
                                {m.meta.usage?.output_tokens ?? 0} out tokens
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="prose-doc text-[13.5px] text-zinc-900">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                      </div>

                      {/* Clickable numbered page citations */}
                      {m.sources && m.sources.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {m.sources.map((s, sIdx) => (
                            <button
                              key={`${s.node_id}-${sIdx}`}
                              type="button"
                              title={`${s.path} (${pagesLabel(s)})`}
                              onClick={() => handleJumpToCitation(s)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 bg-[#FAFAFB] text-zinc-700 hover:border-zinc-900 hover:text-zinc-950 cursor-pointer transition tabular-nums"
                            >
                              <span className="w-4 h-4 rounded-full bg-zinc-200 text-zinc-800 text-[10px] font-semibold inline-flex items-center justify-center">
                                {sIdx + 1}
                              </span>
                              <span className="truncate max-w-[160px]">{s.title}</span>
                              <span className="text-zinc-400">{pagesLabel(s)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                )}

                {pendingUserMsg && (
                  <div className="rounded-2xl bg-[#F3F4F6] text-zinc-900 px-4 py-3 text-[13.5px]">
                    {pendingUserMsg.content}
                  </div>
                )}

                {asking && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs text-zinc-500">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-900" />
                      <span>{streamStatus || "Traversing concept tree..."}</span>
                    </div>
                    {streamingText && (
                      <div className="prose-doc text-[13.5px] text-zinc-900">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamingText}</ReactMarkdown>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Docked Bottom Composer matching reference UI */}
              <div className="p-3 border-t border-zinc-200 bg-white">
                {showRulesPopover && (
                  <div className="mb-2.5 p-3 rounded-xl border border-zinc-200 bg-[#FAFAFB] space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <label className="font-medium text-zinc-800 flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useExpert}
                          onChange={(e) => onToggleExpert(e.target.checked)}
                          className="rounded border-zinc-300 text-zinc-900"
                        />
                        Expert-guided tree routing
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowRulesPopover(false)}
                        className="text-zinc-400 hover:text-zinc-800 cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                    <textarea
                      rows={2}
                      value={customRules}
                      onChange={(e) => onCustomRulesChange(e.target.value)}
                      onBlur={onCustomRulesBlur}
                      placeholder="Optional routing rule, e.g. When asked about benchmarks -> check Section 4"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg focus:outline-none focus:border-zinc-400"
                    />
                  </div>
                )}

                <form
                  onSubmit={handleAsk}
                  className="rounded-2xl border border-zinc-200 bg-[#FAFAFB] p-2.5 space-y-2 focus-within:border-zinc-400 transition"
                >
                  <div className="flex items-center gap-1.5 px-1 text-[11px] text-zinc-500">
                    <FileText className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                    <span className="truncate font-medium text-zinc-700">{tree.doc_name}</span>
                  </div>

                  <textarea
                    rows={2}
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void submitQuestion(question);
                      }
                    }}
                    placeholder="Ask about this paper..."
                    className="w-full px-1 text-[13.5px] text-zinc-900 placeholder:text-zinc-400 bg-transparent resize-none focus:outline-none"
                  />

                  <div className="flex items-center justify-between pt-0.5">
                    <button
                      type="button"
                      onClick={() => setShowRulesPopover((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium text-zinc-600 hover:bg-zinc-200/70 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3 h-3" />
                      <span>{useExpert ? "Vectorless Tree + Rules" : "Vectorless Tree"}</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowRulesPopover((v) => !v)}
                        title="Configure expert routing rules"
                        className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                      <button
                        type="submit"
                        disabled={asking || !question.trim()}
                        aria-label="Send question"
                        className="w-7 h-7 rounded-full flex items-center justify-center bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-30 cursor-pointer transition"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Tree Map Tab: Visual Vectorless RAG Concept Hierarchy */}
          {activeTab === "tree" && (
            <div className="flex-1 overflow-auto p-4">
              <ConceptTreeExplorer
                tree={tree}
                currentPage={previewPage}
                highlightedNodeIds={highlightedNodeIds}
                variant="visual"
                onSelectPage={(page, node) => {
                  onPreviewPageChange(page);
                  setMatchedSectionTitle(node?.title || null);
                }}
                onAskAboutNode={(node) => {
                  void submitQuestion(
                    `Explain the key concepts in "${node.title}" (pp. ${node.start_page}-${node.end_page})`
                  );
                }}
                onSummarizeNode={(node) => {
                  setSelectedSectionId(node.node_id);
                  setActiveTab("summaries");
                  void handleSummarize(node.node_id);
                }}
              />
            </div>
          )}

          {/* Summaries Tab */}
          {activeTab === "summaries" && (
            <div className="flex-1 overflow-auto p-4 space-y-5">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-zinc-900">Full Paper Summary</h3>
                  <button
                    type="button"
                    onClick={() => void handleSummarize(null)}
                    disabled={summarizingDoc}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                  >
                    {summarizingDoc && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {summaries[docSummaryKey] ? "Regenerate" : "Generate"}
                  </button>
                </div>
                {summaries[docSummaryKey] ? (
                  <div className="p-3.5 rounded-xl bg-[#FAFAFB] border border-zinc-200 prose-doc text-xs">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {summaries[docSummaryKey]}
                    </ReactMarkdown>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-500">
                    Generate a structured conceptual brief across all sections of the paper.
                  </p>
                )}
              </div>

              <div className="pt-4 border-t border-zinc-200 space-y-2.5">
                <label className="block text-xs font-semibold text-zinc-900">
                  Section / Concept Summary
                </label>
                <div className="flex gap-2">
                  <select
                    value={selectedSectionId}
                    onChange={(e) => setSelectedSectionId(e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-zinc-200 rounded-lg bg-white"
                  >
                    {topNodes.map((n) => (
                      <option key={n.node_id} value={n.node_id}>
                        {"  ".repeat(Math.max(0, n.level - 1))}
                        {n.title} (pp.{n.start_page}\u2013{n.end_page})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleSummarize(selectedSectionId)}
                    disabled={summarizingSec || !selectedSectionId}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {summarizingSec && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Summarize
                  </button>
                </div>
                {summaries[secSummaryKey] && (
                  <div className="p-3.5 rounded-xl bg-[#FAFAFB] border border-zinc-200 prose-doc text-xs">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {summaries[secSummaryKey]}
                    </ReactMarkdown>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Details & Expert Rules Tab */}
          {activeTab === "details" && (
            <div className="flex-1 overflow-auto p-4 space-y-5 text-xs">
              <div className="space-y-2">
                <h3 className="font-semibold text-zinc-900">Document Metadata</h3>
                <dl className="grid grid-cols-2 gap-y-2 gap-x-4 p-3.5 rounded-xl border border-zinc-200 bg-[#FAFAFB]">
                  <dt className="text-zinc-500">Title</dt>
                  <dd className="text-zinc-900 font-medium truncate">{tree.doc_name}</dd>
                  <dt className="text-zinc-500">Category</dt>
                  <dd className="text-zinc-900">{tree.doc_type.replace(/_/g, " ")}</dd>
                  <dt className="text-zinc-500">Total Pages</dt>
                  <dd className="text-zinc-900 tabular-nums">{tree.num_pages}</dd>
                  <dt className="text-zinc-500">Tree Nodes</dt>
                  <dd className="text-zinc-900 tabular-nums">{flatNodes.length}</dd>
                  <dt className="text-zinc-500">Structure Source</dt>
                  <dd className="text-zinc-900">{tree.structure_source}</dd>
                </dl>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-zinc-900">Expert Routing Rules</h3>
                  <label className="inline-flex items-center gap-1.5 text-zinc-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useExpert}
                      onChange={(e) => onToggleExpert(e.target.checked)}
                      className="rounded border-zinc-300 text-zinc-900"
                    />
                    Enabled
                  </label>
                </div>
                <p className="text-zinc-500 leading-relaxed">
                  Guide how the Vectorless RAG tree search routes domain-specific questions. Saved
                  per document in Firestore.
                </p>
                <textarea
                  rows={4}
                  value={customRules}
                  onChange={(e) => onCustomRulesChange(e.target.value)}
                  onBlur={onCustomRulesBlur}
                  placeholder="- If asked about ablation results -> check Section 4&#10;- For equations -> inspect Methodology"
                  className="w-full p-3 text-xs border border-zinc-200 rounded-xl bg-white focus:outline-none focus:border-zinc-400"
                />
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
