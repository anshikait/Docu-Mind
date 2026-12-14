import type { PDFDocument } from "./pdfLoader.js";

export interface OutlineItem {
  level: number;
  title: string;
  page: number;
}

const NUMBERED = /^(?:(\d+(?:\.\d+){0,3})\.?|[IVX]{1,5}\.|[A-Z]\.|(?:chapter|section|module)\s+\d+\b[:.]?)\s+\S/i;
const NUM_DEPTH = /^(\d+(?:\.\d+){0,3})/;

export function outlineFromToc(pdf: PDFDocument): OutlineItem[] {
  return pdf.toc.map(([level, title, page]) => ({ level, title, page }));
}

export function detectHeadings(pdf: PDFDocument, maxItems = 400): OutlineItem[] {
  if (!pdf.lines.length) return [];

  const weight = new Map<number, number>();
  for (const ln of pdf.lines) {
    const rounded = Math.round(ln.size * 2) / 2;
    weight.set(rounded, (weight.get(rounded) || 0) + ln.text.length);
  }
  let bodySize = 10;
  let bestWeight = -1;
  for (const [sz, w] of weight.entries()) {
    if (w > bestWeight) {
      bestWeight = w;
      bodySize = sz;
    }
  }

  const pageHits = new Map<string, number>();
  for (const ln of pdf.lines) {
    const key = ln.text.toLowerCase();
    pageHits.set(key, (pageHits.get(key) || 0) + 1);
  }
  const repeatedThreshold = Math.max(3, Math.floor(0.3 * pdf.numPages));

  const cands: Array<{ item: OutlineItem; size: number }> = [];
  for (const ln of pdf.lines) {
    const t = ln.text;
    if (t.length < 3 || t.length > 100) continue;
    if ((pageHits.get(t.toLowerCase()) || 0) >= repeatedThreshold) continue;
    const alphaCount = (t.match(/[a-zA-Z]/g) || []).length;
    if (alphaCount / t.length < 0.5) continue;
    if (/^(?:page\s*)?\d+(?:\s*\/\s*\d+)?$/i.test(t)) continue;

    const numbered = NUMBERED.test(t);
    const larger = ln.size >= bodySize + 1.0;
    const boldNumbered = ln.bold && ln.size >= bodySize - 0.1 && numbered && t.length <= 80;
    const boldShortHeading =
      ln.bold &&
      ln.size >= bodySize - 0.1 &&
      t.length >= 4 &&
      t.length <= 65 &&
      t.split(/\s+/).length <= 9 &&
      !/[.,;:!?]$/.test(t);
    if (!(larger || boldNumbered || boldShortHeading)) continue;
    if (/[.,;]$/.test(t) && !numbered) continue;

    cands.push({
      item: { level: 1, title: t, page: ln.page },
      size: Math.round(ln.size * 2) / 2,
    });
  }

  const sizes = Array.from(new Set(cands.map((c) => c.size))).sort((a, b) => b - a);
  const items: OutlineItem[] = [];
  for (const { item, size } of cands.slice(0, maxItems)) {
    let level = Math.min(sizes.indexOf(size) + 1, 4);
    const m = NUM_DEPTH.exec(item.title);
    if (m) {
      level = Math.min((m[1].match(/\./g) || []).length + 1, 4);
    }
    item.level = level;
    items.push(item);
  }
  return items;
}
