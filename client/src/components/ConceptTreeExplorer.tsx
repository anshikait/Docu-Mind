import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  MessageSquarePlus,
  Sparkles,
} from "lucide-react";
import type { DocumentTree, TreeNode } from "../types";

interface ConceptTreeExplorerProps {
  tree: DocumentTree;
  currentPage: number;
  highlightedNodeIds?: Set<string>;
  onSelectPage: (page: number, node?: TreeNode) => void;
  onAskAboutNode?: (node: TreeNode) => void;
  onSummarizeNode?: (node: TreeNode) => void;
  variant?: "sidebar" | "visual";
}

function TreeBranchItem({
  node,
  depth,
  currentPage,
  highlightedNodeIds,
  expanded,
  onToggleExpand,
  onSelectPage,
  onAskAboutNode,
  onSummarizeNode,
  variant,
}: {
  node: TreeNode;
  depth: number;
  currentPage: number;
  highlightedNodeIds?: Set<string>;
  expanded: Record<string, boolean>;
  onToggleExpand: (id: string) => void;
  onSelectPage: (page: number, node?: TreeNode) => void;
  onAskAboutNode?: (node: TreeNode) => void;
  onSummarizeNode?: (node: TreeNode) => void;
  variant: "sidebar" | "visual";
}) {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const isExpanded = expanded[node.node_id] ?? depth < 2;
  const isPageInNode = currentPage >= node.start_page && currentPage <= node.end_page;
  const isMatched = highlightedNodeIds?.has(node.node_id) ?? false;
  const pageLabel =
    node.start_page === node.end_page
      ? `p.${node.start_page}`
      : `pp.${node.start_page}\u2013${node.end_page}`;

  if (variant === "sidebar") {
    return (
      <div>
        <div
          style={{ paddingLeft: `${depth * 14 + 6}px` }}
          className={`group flex items-center gap-1 py-1.5 pr-2 rounded-md text-xs transition cursor-pointer ${
            isMatched
              ? "bg-zinc-900 text-white font-medium"
              : isPageInNode
                ? "bg-zinc-200/70 text-zinc-900 font-medium"
                : "text-zinc-700 hover:bg-zinc-200/50 hover:text-zinc-900"
          }`}
          onClick={() => onSelectPage(node.start_page, node)}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(node.node_id);
              }}
              className="p-0.5 rounded hover:bg-black/10 shrink-0 cursor-pointer"
              aria-label={isExpanded ? "Collapse section" : "Expand section"}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 opacity-70" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 opacity-70" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0 flex items-center justify-center">
              <FileText className="w-3 h-3 opacity-55" />
            </span>
          )}

          {hasChildren &&
            (isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 shrink-0 opacity-75" />
            ) : (
              <Folder className="w-3.5 h-3.5 shrink-0 opacity-75" />
            ))}

          <span className="truncate flex-1" title={node.title}>
            {node.title}
          </span>
          <span
            className={`text-[11px] tabular-nums shrink-0 ${
              isMatched ? "text-zinc-300" : "text-zinc-400"
            }`}
          >
            {pageLabel}
          </span>
        </div>

        {hasChildren && isExpanded && (
          <div className="relative">
            {node.children.map((child) => (
              <TreeBranchItem
                key={child.node_id}
                node={child}
                depth={depth + 1}
                currentPage={currentPage}
                highlightedNodeIds={highlightedNodeIds}
                expanded={expanded}
                onToggleExpand={onToggleExpand}
                onSelectPage={onSelectPage}
                variant={variant}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // Rich Visual Tree Map mode (demonstrates Vectorless RAG hierarchy & concepts)
  return (
    <div className="relative">
      <div
        className={`rounded-xl border p-3.5 transition ${
          isMatched
            ? "border-zinc-900 bg-zinc-50"
            : isPageInNode
              ? "border-zinc-400 bg-white"
              : "border-zinc-200 bg-white hover:border-zinc-300"
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => onToggleExpand(node.node_id)}
                className="mt-0.5 p-0.5 rounded hover:bg-zinc-100 text-zinc-500 shrink-0 cursor-pointer"
                aria-label={isExpanded ? "Collapse branch" : "Expand branch"}
              >
                {isExpanded ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </button>
            ) : (
              <span className="mt-1 w-5 flex justify-center shrink-0">
                <GitBranch className="w-3.5 h-3.5 text-zinc-400" />
              </span>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <button
                  type="button"
                  onClick={() => onSelectPage(node.start_page, node)}
                  className="text-left text-sm font-semibold text-zinc-900 hover:underline cursor-pointer"
                >
                  {node.title}
                </button>
              </div>
              <div className="text-[11px] text-zinc-500 tabular-nums mt-0.5 flex flex-wrap items-center gap-1.5">
                <span className="font-mono">{node.node_id}</span>
                <span aria-hidden="true">&middot;</span>
                <span>{pageLabel}</span>
                {hasChildren && (
                  <>
                    <span aria-hidden="true">&middot;</span>
                    <span>{node.children.length} sub-concepts</span>
                  </>
                )}
                {isMatched && (
                  <>
                    <span aria-hidden="true">&middot;</span>
                    <span className="font-semibold text-zinc-900">Matched by tree search</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onSelectPage(node.start_page, node)}
            className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 shrink-0 whitespace-nowrap cursor-pointer tabular-nums"
          >
            Open p.{node.start_page}
          </button>
        </div>

        {node.summary && (
          <p className="mt-2 pl-7 text-xs text-zinc-600 leading-relaxed">{node.summary}</p>
        )}

        <div className="mt-2.5 pl-7 flex flex-wrap items-center gap-3 text-[11px]">
          {onAskAboutNode && (
            <button
              type="button"
              onClick={() => onAskAboutNode(node)}
              className="inline-flex items-center gap-1 font-medium text-zinc-700 hover:text-zinc-950 cursor-pointer whitespace-nowrap"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              Ask about concept
            </button>
          )}
          {onSummarizeNode && (
            <button
              type="button"
              onClick={() => onSummarizeNode(node)}
              className="inline-flex items-center gap-1 font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Summarize branch
            </button>
          )}
        </div>
      </div>

      {hasChildren && isExpanded && (
        <div className="ml-5 pl-4 mt-2 border-l border-zinc-200 space-y-2">
          {node.children.map((child) => (
            <TreeBranchItem
              key={child.node_id}
              node={child}
              depth={depth + 1}
              currentPage={currentPage}
              highlightedNodeIds={highlightedNodeIds}
              expanded={expanded}
              onToggleExpand={onToggleExpand}
              onSelectPage={onSelectPage}
              onAskAboutNode={onAskAboutNode}
              onSummarizeNode={onSummarizeNode}
              variant={variant}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ConceptTreeExplorer({
  tree,
  currentPage,
  highlightedNodeIds,
  onSelectPage,
  onAskAboutNode,
  onSummarizeNode,
  variant = "visual",
}: ConceptTreeExplorerProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const totalNodes = useMemo(() => {
    let count = 0;
    const walk = (list: TreeNode[]) => {
      for (const n of list) {
        count++;
        if (n.children?.length) walk(n.children);
      }
    };
    walk(tree.nodes);
    return count;
  }, [tree.nodes]);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? true),
    }));
  };

  if (variant === "sidebar") {
    return (
      <div className="space-y-1">
        <div className="px-1.5 pb-1 text-[11px] text-zinc-500 flex items-center justify-between">
          <span className="truncate font-medium text-zinc-700">{tree.doc_name}</span>
          <span className="tabular-nums shrink-0">{totalNodes} nodes</span>
        </div>
        {tree.nodes.map((node) => (
          <TreeBranchItem
            key={node.node_id}
            node={node}
            depth={0}
            currentPage={currentPage}
            highlightedNodeIds={highlightedNodeIds}
            expanded={expanded}
            onToggleExpand={toggleExpand}
            onSelectPage={onSelectPage}
            variant="sidebar"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Vectorless RAG explanation header */}
      <div className="rounded-xl border border-zinc-200 bg-[#FAFAFB] p-3.5 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
            <GitBranch className="w-3.5 h-3.5" />
            Hierarchical Concept Tree (Vectorless Index)
          </div>
          <span className="text-[11px] text-zinc-500 tabular-nums">
            {totalNodes} nodes &middot; {tree.num_pages} pages
          </span>
        </div>
        <p className="text-xs text-zinc-600 leading-relaxed">
          Instead of flat vector chunks, DocuMind organizes this paper into a navigable concept
          tree from <span className="font-medium text-zinc-800">{tree.structure_source}</span>.
          Click any node to jump straight to its pages or ask a targeted question.
        </p>
      </div>

      {/* Root node representing the whole paper */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 px-1 text-xs font-medium text-zinc-500">
          <FolderOpen className="w-3.5 h-3.5 text-zinc-700" />
          <span className="text-zinc-900 font-semibold truncate">{tree.doc_name}</span>
          <span aria-hidden="true">&middot;</span>
          <span className="tabular-nums shrink-0">Root (pp. 1&ndash;{tree.num_pages})</span>
        </div>

        <div className="ml-2 pl-3 border-l border-zinc-200 space-y-2.5">
          {tree.nodes.map((node) => (
            <TreeBranchItem
              key={node.node_id}
              node={node}
              depth={0}
              currentPage={currentPage}
              highlightedNodeIds={highlightedNodeIds}
              expanded={expanded}
              onToggleExpand={toggleExpand}
              onSelectPage={onSelectPage}
              onAskAboutNode={onAskAboutNode}
              onSummarizeNode={onSummarizeNode}
              variant="visual"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
