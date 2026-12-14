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

export interface CompactNode {
  node_id: string;
  title: string;
  pages: string;
  summary: string;
  children?: CompactNode[];
}

export function iterNodes(tree: DocumentTree): TreeNode[] {
  const result: TreeNode[] = [];
  const stack: TreeNode[] = [...tree.nodes].reverse();
  while (stack.length > 0) {
    const n = stack.pop()!;
    result.push(n);
    if (n.children.length > 0) {
      for (let i = n.children.length - 1; i >= 0; i--) {
        stack.push(n.children[i]);
      }
    }
  }
  return result;
}

export function nodeIndex(tree: DocumentTree): Map<string, TreeNode> {
  const map = new Map<string, TreeNode>();
  for (const n of iterNodes(tree)) {
    map.set(n.node_id, n);
  }
  return map;
}

export function compactTree(tree: DocumentTree, summaryChars = 200): CompactNode[] {
  const conv = (n: TreeNode): CompactNode => {
    const d: CompactNode = {
      node_id: n.node_id,
      title: n.title,
      pages: `${n.start_page}-${n.end_page}`,
      summary: n.summary.slice(0, summaryChars),
    };
    if (n.children.length > 0) {
      d.children = n.children.map(conv);
    }
    return d;
  };
  return tree.nodes.map(conv);
}

export function outlineText(tree: DocumentTree): string {
  return iterNodes(tree)
    .map((n) => `${"  ".repeat(Math.max(0, n.level - 1))}[${n.node_id}] ${n.title} (p.${n.start_page}-${n.end_page})`)
    .join("\n");
}
