import { type DocumentTree, nodeIndex, type TreeNode } from "../indexing/schema.js";

const CONTAINER_TEXT_LIMIT = 1500;

export interface Chunk {
  node_id: string;
  title: string;
  path: string;
  start_page: number;
  end_page: number;
  text: string;
}

export interface ChunkMeta {
  node_id: string;
  title: string;
  path: string;
  start_page: number;
  end_page: number;
}

export function chunkHeader(c: Chunk): string {
  const pages = c.start_page === c.end_page ? `p.${c.start_page}` : `pp.${c.start_page}\u2013${c.end_page}`;
  return `[node_id=${c.node_id} | Section: ${c.title} | ${pages}]`;
}

export function chunkToDict(c: Chunk): ChunkMeta {
  return {
    node_id: c.node_id,
    title: c.title,
    path: c.path,
    start_page: c.start_page,
    end_page: c.end_page,
  };
}

function buildPaths(tree: DocumentTree): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (nodes: TreeNode[], prefix: string[]) => {
    for (const n of nodes) {
      const next = [...prefix, n.title];
      out.set(n.node_id, next.join(" > "));
      walk(n.children, next);
    }
  };
  walk(tree.nodes, []);
  return out;
}

export function retrieve(
  tree: DocumentTree,
  nodeIds: string[],
  maxChars = 24000,
  expandChildren = true,
  skipIds?: Set<string>
): Chunk[] {
  const index = nodeIndex(tree);
  const paths = buildPaths(tree);
  const seen = new Set<string>(skipIds || []);
  const chunks: Chunk[] = [];
  let budget = maxChars;

  const add = (n: TreeNode): boolean => {
    if (seen.has(n.node_id) || budget <= 0) return false;
    seen.add(n.node_id);
    let text = n.text;
    if (text.length > budget) {
      text = text.slice(0, budget) + " \u2026[truncated]";
    }
    budget -= text.length;
    chunks.push({
      node_id: n.node_id,
      title: n.title,
      path: paths.get(n.node_id) || n.title,
      start_page: n.text_start_page,
      end_page: n.text_end_page,
      text,
    });
    return true;
  };

  const selected = nodeIds.map((id) => index.get(id)).filter((n): n is TreeNode => Boolean(n));
  for (const n of selected) {
    add(n);
  }
  if (expandChildren) {
    const queue: TreeNode[] = [];
    for (const n of selected) {
      if (n.text.length < CONTAINER_TEXT_LIMIT) {
        queue.push(...n.children);
      }
    }
    while (queue.length > 0 && budget > 0) {
      const c = queue.shift()!;
      add(c);
      if (c.text.length < CONTAINER_TEXT_LIMIT) {
        queue.push(...c.children);
      }
    }
  }
  return chunks;
}
