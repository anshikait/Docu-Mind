export type PageRange = [number, number];

function hit(rng: PageRange, gold: Set<number>): boolean {
  for (const p of gold) {
    if (rng[0] <= p && p <= rng[1]) return true;
  }
  return false;
}

export function precisionAtK(ranges: PageRange[], gold: Set<number>, k: number): number {
  const top = ranges.slice(0, k);
  if (top.length === 0) return 0;
  let hits = 0;
  for (const r of top) {
    if (hit(r, gold)) hits += 1;
  }
  return hits / top.length;
}

export function recallAtK(ranges: PageRange[], gold: Set<number>, k: number): number {
  if (gold.size === 0) return 0;
  const top = ranges.slice(0, k);
  let covered = 0;
  for (const p of gold) {
    if (top.some((r) => r[0] <= p && p <= r[1])) {
      covered += 1;
    }
  }
  return covered / gold.size;
}

export function mrr(ranges: PageRange[], gold: Set<number>): number {
  for (let i = 0; i < ranges.length; i++) {
    if (hit(ranges[i], gold)) return 1 / (i + 1);
  }
  return 0;
}

const CITE_RE = /pp?\.\s*(\d+)(?:\s*[\u2013\-]\s*(\d+))?/gi;

export function citedPages(answer: string): Set<number> {
  const pages = new Set<number>();
  let match: RegExpExecArray | null;
  CITE_RE.lastIndex = 0;
  while ((match = CITE_RE.exec(answer)) !== null) {
    const lo = Number.parseInt(match[1], 10);
    const hi = match[2] ? Number.parseInt(match[2], 10) : lo;
    const cap = Math.min(hi, lo + 30);
    for (let p = lo; p <= cap; p++) {
      pages.add(p);
    }
  }
  return pages;
}

export function citationAccuracy(
  answer: string,
  gold: Set<number>,
  tolerance = 1
): number | null {
  const cited = citedPages(answer);
  if (cited.size === 0) return null;
  let accurate = 0;
  for (const c of cited) {
    for (const g of gold) {
      if (Math.abs(c - g) <= tolerance) {
        accurate += 1;
        break;
      }
    }
  }
  return accurate / cited.size;
}

export function citationGrounding(answer: string, ranges: PageRange[]): number | null {
  const cited = citedPages(answer);
  if (cited.size === 0) return null;
  let grounded = 0;
  for (const c of cited) {
    if (ranges.some((r) => r[0] <= c && c <= r[1])) {
      grounded += 1;
    }
  }
  return grounded / cited.size;
}
