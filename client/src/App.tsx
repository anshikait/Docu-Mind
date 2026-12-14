import { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import {
  FileText,
  FlaskConical,
  FolderTree,
  GitBranch,
  Library,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ConceptTreeExplorer } from "./components/ConceptTreeExplorer";
import { DocumentWorkspace } from "./components/DocumentWorkspace";
import { EvaluationLab } from "./components/EvaluationLab";
import { LoginScreen } from "./components/LoginScreen";
import { auth, authFetch } from "./firebase";
import {
  clearMessagesInFirestore,
  deleteDocumentFromFirestore,
  ensureUserProfile,
  listSavedDocuments,
  loadDocumentFromFirestore,
  loadMessagesFromFirestore,
  saveDocumentToFirestore,
  saveMessageToFirestore,
  updateDocumentCustomRules,
} from "./services/firestoreService";
import type { ChatMessage, DocumentMeta, DocumentTree } from "./types";

export function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [mode, setMode] = useState<"workspace" | "evaluation">("workspace");
  const [leftOpen, setLeftOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<"files" | "tree" | "chats">("files");
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [showUploadPanel, setShowUploadPanel] = useState(false);

  const [docs, setDocs] = useState<DocumentMeta[]>([]);
  const [openTabIds, setOpenTabIds] = useState<string[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activeTree, setActiveTree] = useState<DocumentTree | null>(null);
  const [activePageTexts, setActivePageTexts] = useState<string[]>([]);
  const [loadingTree, setLoadingTree] = useState(false);

  const [previewPage, setPreviewPage] = useState<number>(1);
  const [highlightedNodeIds, setHighlightedNodeIds] = useState<Set<string>>(new Set());

  const [useExpert, setUseExpert] = useState(true);
  const [customRules, setCustomRules] = useState("");
  const [docType, setDocType] = useState("auto");
  const [indexing, setIndexing] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [sidebarError, setSidebarError] = useState<string | null>(null);

  const [chats, setChats] = useState<Record<string, ChatMessage[]>>({});
  const [summaries, setSummaries] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setDocs([]);
        setOpenTabIds([]);
        setActiveDocId(null);
        setActiveTree(null);
        setActivePageTexts([]);
        setChats({});
        setSummaries({});
      }
    });
    return unsub;
  }, []);

  const openDocument = (docId: string) => {
    setMode("workspace");
    setActiveDocId(docId);
    setOpenTabIds((prev) => (prev.includes(docId) ? prev : [...prev, docId]));
    setPreviewPage(1);
    setHighlightedNodeIds(new Set());
  };

  const refreshDocs = async (uid: string, selectId?: string) => {
    const list = await listSavedDocuments(uid);
    setDocs(list);
    setOpenTabIds((prev) => prev.filter((id) => list.some((d) => d.doc_id === id)));

    if (selectId && list.some((d) => d.doc_id === selectId)) {
      openDocument(selectId);
    } else if (list.length > 0 && (!activeDocId || !list.some((d) => d.doc_id === activeDocId))) {
      openDocument(list[0].doc_id);
    } else if (list.length === 0) {
      setActiveDocId(null);
      setActiveTree(null);
      setActivePageTexts([]);
    }
  };

  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;
    (async () => {
      await ensureUserProfile(user);
      if (cancelled) return;
      await refreshDocs(user.uid);
    })().catch((err) => {
      if (!cancelled) {
        setSidebarError(err instanceof Error ? err.message : "Failed to load saved library");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid]);

  useEffect(() => {
    if (!authReady || !user || !activeDocId) {
      setActiveTree(null);
      setActivePageTexts([]);
      return;
    }
    let cancelled = false;
    setLoadingTree(true);
    setSidebarError(null);
    setPreviewPage(1);
    setHighlightedNodeIds(new Set());

    Promise.all([
      loadDocumentFromFirestore(user.uid, activeDocId),
      loadMessagesFromFirestore(user.uid, activeDocId),
    ])
      .then(async ([docData, savedMessages]) => {
        if (cancelled) return;
        setActiveTree(docData.tree);
        setActivePageTexts(docData.pages);
        setCustomRules(docData.customRules);
        setChats((prev) => ({ ...prev, [activeDocId]: savedMessages }));
        await authFetch(`/api/documents/${activeDocId}/sync-tree`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tree: docData.tree }),
        }).catch(() => {});
      })
      .catch((err) => {
        if (!cancelled) {
          setSidebarError(err instanceof Error ? err.message : "Failed to open document");
          setActiveTree(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTree(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, activeDocId]);

  const handleUploadFiles = async (selectedFiles: FileList | null) => {
    if (!user || !selectedFiles || selectedFiles.length === 0) return;
    setSidebarError(null);
    setIndexing(true);
    try {
      const results = await Promise.all(
        Array.from(selectedFiles).map(async (file) => {
          const fd = new FormData();
          fd.append("file", file);
          fd.append("docType", docType);
          const resp = await authFetch("/api/documents", { method: "POST", body: fd });
          const data = await resp.json();
          if (!resp.ok) throw new Error(data.error || `Failed to index ${file.name}`);
          const { tree, pages } = data as { tree: DocumentTree; pages: string[] };
          await saveDocumentToFirestore(user.uid, tree, pages, customRules);
          return tree.doc_id;
        })
      );
      const lastId = results[results.length - 1];
      if (fileInputRef.current) fileInputRef.current.value = "";
      setShowUploadPanel(false);
      await refreshDocs(user.uid, lastId);
      setSidebarTab("tree");
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setIndexing(false);
    }
  };

  const handleSeedSamples = async () => {
    if (!user) return;
    setSidebarError(null);
    setSeeding(true);
    try {
      const resp = await authFetch("/api/documents/seed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docType: "auto" }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to index sample PDFs");
      const indexed = (data.indexed || []) as Array<{ tree: DocumentTree; pages: string[] }>;
      await Promise.all(
        indexed.map((item) => saveDocumentToFirestore(user.uid, item.tree, item.pages))
      );
      const firstId = indexed[0]?.tree?.doc_id;
      setShowUploadPanel(false);
      await refreshDocs(user.uid, firstId);
      setSidebarTab("tree");
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : "Failed to load sample PDFs");
    } finally {
      setSeeding(false);
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    if (!user) return;
    setSidebarError(null);
    try {
      await deleteDocumentFromFirestore(user.uid, docId);
      await authFetch(`/api/documents/${docId}`, { method: "DELETE" }).catch(() => {});
      setChats((prev) => {
        const next = { ...prev };
        delete next[docId];
        return next;
      });
      setOpenTabIds((prev) => prev.filter((id) => id !== docId));
      await refreshDocs(user.uid);
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleCloseTab = (docId: string) => {
    const remaining = openTabIds.filter((id) => id !== docId);
    setOpenTabIds(remaining);
    if (activeDocId === docId) {
      setActiveDocId(remaining[0] ?? null);
    }
  };

  const handleAppendMessages = async (docId: string, newMessages: ChatMessage[]) => {
    if (!user) return;
    const prevMsgs = chats[docId] || [];
    const nextMsgs = [...prevMsgs, ...newMessages];
    setChats((prev) => ({ ...prev, [docId]: nextMsgs }));

    for (let i = 0; i < newMessages.length; i++) {
      await saveMessageToFirestore(user.uid, docId, newMessages[i], prevMsgs.length + i);
    }
  };

  const handleClearChat = async (docId: string) => {
    if (!user) return;
    await clearMessagesInFirestore(user.uid, docId);
    setChats((prev) => ({ ...prev, [docId]: [] }));
  };

  const handleRulesBlur = () => {
    if (!user || !activeDocId) return;
    void updateDocumentCustomRules(user.uid, activeDocId, customRules).catch(() => {});
  };

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.doc_name.toLowerCase().includes(q) ||
        d.doc_type.toLowerCase().includes(q)
    );
  }, [docs, searchQuery]);

  const openTabDocs = useMemo(
    () =>
      openTabIds
        .map((id) => docs.find((d) => d.doc_id === id))
        .filter((d): d is DocumentMeta => Boolean(d)),
    [openTabIds, docs]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FAFAFB] flex items-center justify-center">
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin text-zinc-900" />
          Restoring workspace...
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  return (
    <div className="h-screen flex bg-[#FAFAFB] text-zinc-900 overflow-hidden">
      {/* Hidden multi-PDF file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={(e) => void handleUploadFiles(e.target.files)}
      />

      {/* Left Pane: Workspace Navigation, Library & Concept Tree */}
      {leftOpen && (
        <aside className="w-64 lg:w-[272px] shrink-0 bg-[#FAFAFB] border-r border-zinc-200 flex flex-col min-h-0">
          {/* Workspace Header */}
          <div className="h-11 px-3.5 flex items-center justify-between border-b border-zinc-200/80 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-6 h-6 rounded-md bg-zinc-900 text-white flex items-center justify-center shrink-0">
                <FolderTree className="w-3.5 h-3.5" />
              </div>
              <span className="text-sm font-semibold tracking-tight text-zinc-900 truncate">
                DocuMind
              </span>
            </div>

            <button
              type="button"
              onClick={() => void signOut(auth)}
              title={`Sign out (${user.email || "user"})`}
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-900 hover:bg-zinc-200/60 cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Primary Actions (matching Create / Library / Eval / Search) */}
          <div className="px-2.5 py-2.5 space-y-0.5 border-b border-zinc-200/80 shrink-0">
            <button
              type="button"
              onClick={() => setShowUploadPanel((v) => !v)}
              className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-700 hover:bg-zinc-200/60 hover:text-zinc-950 cursor-pointer transition"
            >
              <Upload className="w-3.5 h-3.5 text-zinc-500" />
              <span>Upload PDF</span>
            </button>

            <button
              type="button"
              onClick={() => setMode("workspace")}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                mode === "workspace"
                  ? "bg-zinc-200/75 text-zinc-950"
                  : "text-zinc-700 hover:bg-zinc-200/60"
              }`}
            >
              <Library className="w-3.5 h-3.5 text-zinc-500" />
              <span>Library</span>
            </button>

            <button
              type="button"
              onClick={() => setMode("evaluation")}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                mode === "evaluation"
                  ? "bg-zinc-200/75 text-zinc-950"
                  : "text-zinc-700 hover:bg-zinc-200/60"
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5 text-zinc-500" />
              <span>Eval Lab (Tree vs Vector)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSearch((v) => !v);
                setSidebarTab("files");
              }}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                showSearch
                  ? "bg-zinc-200/75 text-zinc-950"
                  : "text-zinc-700 hover:bg-zinc-200/60"
              }`}
            >
              <Search className="w-3.5 h-3.5 text-zinc-500" />
              <span>Search papers</span>
            </button>
          </div>

          {/* Inline Upload / Sample Seeder Drawer */}
          {showUploadPanel && (
            <div className="p-3 border-b border-zinc-200 bg-white space-y-2.5 shrink-0">
              <div>
                <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                  Document category
                </label>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="w-full px-2 py-1 text-xs border border-zinc-200 rounded-md bg-white"
                >
                  <option value="auto">Auto-detect</option>
                  <option value="research_paper">Research paper</option>
                  <option value="academic_notes">Academic notes</option>
                  <option value="report">Report</option>
                  <option value="manual">Manual</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={indexing}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {indexing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                {indexing ? "Building tree index..." : "Choose PDF file(s)"}
              </button>
              <button
                type="button"
                onClick={() => void handleSeedSamples()}
                disabled={seeding}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 bg-[#FAFAFB] text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 cursor-pointer"
              >
                {seeding ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {seeding ? "Loading samples..." : "Load sample papers"}
              </button>
            </div>
          )}

          {showSearch && (
            <div className="px-3 py-2 border-b border-zinc-200 bg-white shrink-0">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter saved papers..."
                autoFocus
                className="w-full px-2.5 py-1.5 text-xs border border-zinc-200 rounded-md focus:outline-none focus:border-zinc-400"
              />
            </div>
          )}

          {sidebarError && (
            <div className="mx-3 mt-2 p-2 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700 shrink-0">
              {sidebarError}
            </div>
          )}

          {/* Segmented Switcher: Files | Tree | Chats */}
          <div className="px-3 pt-2.5 pb-1.5 shrink-0">
            <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-zinc-200/70 rounded-lg text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setSidebarTab("files")}
                className={`py-1 rounded-md cursor-pointer transition ${
                  sidebarTab === "files"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Files
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab("tree")}
                className={`py-1 rounded-md cursor-pointer transition ${
                  sidebarTab === "tree"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Tree
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab("chats")}
                className={`py-1 rounded-md cursor-pointer transition ${
                  sidebarTab === "chats"
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Chats
              </button>
            </div>
          </div>

          {/* Scrollable Sidebar Body */}
          <div className="flex-1 overflow-auto px-2.5 py-1.5">
            {sidebarTab === "files" && (
              <div className="space-y-0.5">
                {filteredDocs.length === 0 ? (
                  <div className="px-2 py-6 text-center space-y-2">
                    <p className="text-xs text-zinc-400">No saved PDFs yet.</p>
                    <button
                      type="button"
                      onClick={() => void handleSeedSamples()}
                      disabled={seeding}
                      className="text-xs font-medium text-zinc-800 underline hover:text-zinc-950 cursor-pointer"
                    >
                      Load sample research papers
                    </button>
                  </div>
                ) : (
                  filteredDocs.map((d) => {
                    const isActive = activeDocId === d.doc_id && mode === "workspace";
                    return (
                      <div
                        key={d.doc_id}
                        className={`group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg text-xs transition cursor-pointer ${
                          isActive
                            ? "bg-zinc-200/80 text-zinc-950 font-medium"
                            : "text-zinc-700 hover:bg-zinc-200/50 hover:text-zinc-900"
                        }`}
                        onClick={() => openDocument(d.doc_id)}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="truncate">{d.doc_name}</div>
                            <div className="text-[11px] text-zinc-400 tabular-nums">
                              {d.num_pages}p &middot; {d.n_nodes} nodes
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteDoc(d.doc_id);
                          }}
                          title="Delete document"
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-zinc-400 hover:text-red-600 cursor-pointer shrink-0 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {sidebarTab === "tree" && (
              <div>
                {activeTree ? (
                  <ConceptTreeExplorer
                    tree={activeTree}
                    currentPage={previewPage}
                    highlightedNodeIds={highlightedNodeIds}
                    variant="sidebar"
                    onSelectPage={(p) => {
                      setMode("workspace");
                      setPreviewPage(p);
                    }}
                  />
                ) : (
                  <div className="px-2 py-6 text-xs text-zinc-400 text-center">
                    Select or upload a PDF to inspect its hierarchical tree.
                  </div>
                )}
              </div>
            )}

            {sidebarTab === "chats" && (
              <div className="space-y-1">
                {docs.map((d) => {
                  const msgs = chats[d.doc_id] || [];
                  const lastUser = [...msgs].reverse().find((m) => m.role === "user");
                  return (
                    <button
                      key={d.doc_id}
                      type="button"
                      onClick={() => openDocument(d.doc_id)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition cursor-pointer ${
                        activeDocId === d.doc_id
                          ? "bg-zinc-200/80 text-zinc-950"
                          : "text-zinc-700 hover:bg-zinc-200/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium">
                        <span className="truncate flex items-center gap-1.5">
                          <MessageSquare className="w-3 h-3 text-zinc-400 shrink-0" />
                          <span className="truncate">{d.doc_name}</span>
                        </span>
                        <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
                          {msgs.length}
                        </span>
                      </div>
                      {lastUser && (
                        <div className="text-[11px] text-zinc-500 truncate mt-0.5 pl-4">
                          {lastUser.content}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Authenticated User Footer */}
          <div className="p-2.5 border-t border-zinc-200/80 flex items-center gap-2.5 shrink-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || "User"}
                className="w-7 h-7 rounded-full object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-7 h-7 rounded-full bg-zinc-900 text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
                {(user.displayName || user.email || "U").charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-zinc-900 truncate">
                {user.displayName || "Researcher"}
              </div>
              <div className="text-[11px] text-zinc-400 truncate">{user.email}</div>
            </div>
          </div>
        </aside>
      )}

      {/* Main Content Area (Top Open Tabs + Center Reader + Right Assistant) */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Open Document Tab Bar (matching reference screenshot top tabs) */}
        <header className="h-11 shrink-0 bg-[#FAFAFB] border-b border-zinc-200 px-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
            {openTabDocs.map((d) => {
              const isActive = mode === "workspace" && activeDocId === d.doc_id;
              return (
                <div
                  key={d.doc_id}
                  onClick={() => openDocument(d.doc_id)}
                  className={`group flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer transition max-w-[200px] shrink-0 ${
                    isActive
                      ? "bg-white text-zinc-950 font-medium border border-zinc-200 shadow-2xs"
                      : "text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/50"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="truncate">{d.doc_name}</span>
                  {openTabDocs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseTab(d.doc_id);
                      }}
                      aria-label={`Close ${d.doc_name}`}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-zinc-200 text-zinc-400 hover:text-zinc-800 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={indexing}
              title="Upload and open another PDF"
              className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200/60 cursor-pointer shrink-0"
            >
              {indexing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0 pr-1">
            <button
              type="button"
              onClick={() => setMode(mode === "evaluation" ? "workspace" : "evaluation")}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium text-zinc-600 hover:text-zinc-950 hover:bg-zinc-200/60 cursor-pointer whitespace-nowrap"
            >
              {mode === "evaluation" ? (
                <>
                  <GitBranch className="w-3.5 h-3.5" />
                  Back to Reader
                </>
              ) : (
                <>
                  <FlaskConical className="w-3.5 h-3.5" />
                  Eval Lab
                </>
              )}
            </button>
          </div>
        </header>

        {/* Active View */}
        {mode === "evaluation" ? (
          <main className="flex-1 overflow-auto p-5 lg:p-6 bg-[#FAFAFB]">
            <div className="max-w-6xl mx-auto">
              <EvaluationLab />
            </div>
          </main>
        ) : loadingTree ? (
          <div className="flex-1 flex items-center justify-center bg-[#F4F4F6] text-xs text-zinc-500 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-zinc-900" />
            Loading document tree and saved chat...
          </div>
        ) : activeTree ? (
          <DocumentWorkspace
            key={activeTree.doc_id}
            tree={activeTree}
            pageTexts={activePageTexts}
            chat={chats[activeTree.doc_id] || []}
            onAppendMessages={handleAppendMessages}
            onClearChat={handleClearChat}
            summaries={summaries}
            onSummaryUpdate={(k, v) => setSummaries((prev) => ({ ...prev, [k]: v }))}
            useExpert={useExpert}
            onToggleExpert={setUseExpert}
            customRules={customRules}
            onCustomRulesChange={setCustomRules}
            onCustomRulesBlur={handleRulesBlur}
            previewPage={previewPage}
            onPreviewPageChange={setPreviewPage}
            highlightedNodeIds={highlightedNodeIds}
            onHighlightedNodesChange={setHighlightedNodeIds}
            leftOpen={leftOpen}
            onToggleLeft={() => setLeftOpen((v) => !v)}
          />
        ) : (
          <main className="flex-1 overflow-auto p-8 flex items-center justify-center bg-[#F4F4F6]">
            <div className="max-w-lg w-full bg-white border border-zinc-200 rounded-2xl p-8 space-y-5">
              <div className="space-y-2">
                <h2 className="text-xl font-semibold tracking-tight text-zinc-900">
                  Open a research paper to build its concept tree
                </h2>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  DocuMind indexes any PDF into a hierarchical section tree instead of flat vector
                  chunks—helping you read papers conceptually, trace how Vectorless RAG finds
                  answers, and jump straight to cited pages.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={indexing}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                >
                  {indexing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  Upload PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleSeedSamples()}
                  disabled={seeding}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 cursor-pointer"
                >
                  {seeding ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  Index sample papers
                </button>
              </div>
            </div>
          </main>
        )}
      </div>
    </div>
  );
}

export default App;
