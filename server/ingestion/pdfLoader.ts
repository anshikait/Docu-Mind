import fs from "fs";
import path from "path";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

export interface Line {
  text: string;
  size: number;
  bold: boolean;
  page: number;
}

export interface PDFDocument {
  path: string;
  name: string;
  pages: string[];
  lines: Line[];
  toc: Array<[number, string, number]>;
  metadata: Record<string, unknown>;
  numPages: number;
  needsOcr: boolean;
}

interface TextItemLike {
  str: string;
  transform: number[];
  fontName?: string;
  hasEOL?: boolean;
}

interface OutlineNodeLike {
  title?: string;
  dest?: string | unknown[] | null;
  items?: OutlineNodeLike[];
}

export async function loadPdf(pdfPath: string): Promise<PDFDocument> {
  const absPath = path.resolve(pdfPath);
  const bytes = new Uint8Array(fs.readFileSync(absPath));
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;

  const pages: string[] = [];
  const lines: Line[] = [];

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const styles = (content.styles || {}) as Record<string, { fontFamily?: string }>;
    const rawItems = (content.items || []) as TextItemLike[];

    // Group spans into visual lines by Y coordinate (rounded to 2pt buckets)
    const rowMap = new Map<number, Array<{ x: number; text: string; size: number; bold: boolean }>>();

    for (const item of rawItems) {
      if (!item.str) continue;
      const tr = item.transform || [10, 0, 0, 10, 0, 0];
      const x = tr[4] ?? 0;
      const y = tr[5] ?? 0;
      const fontSize = Math.max(Math.hypot(tr[0] ?? 0, tr[1] ?? 0), Math.hypot(tr[2] ?? 0, tr[3] ?? 0), 8);
      const yKey = Math.round(y / 2) * 2;
      const fontName = (item.fontName || "").toLowerCase();
      const fontFamily = (styles[item.fontName || ""]?.fontFamily || "").toLowerCase();
      const bold = fontName.includes("bold") || fontFamily.includes("bold") || fontName.includes("black");

      if (!rowMap.has(yKey)) rowMap.set(yKey, []);
      rowMap.get(yKey)!.push({ x, text: item.str, size: fontSize, bold });
    }

    // Sort rows top-to-bottom (higher Y first in PDF coordinates)
    const sortedY = Array.from(rowMap.keys()).sort((a, b) => b - a);
    const pageLines: string[] = [];

    for (const yKey of sortedY) {
      const spans = rowMap.get(yKey)!.sort((a, b) => a.x - b.x);
      let joined = "";
      let prevEndX = -Infinity;
      for (const s of spans) {
        if (prevEndX !== -Infinity && s.x - prevEndX > 2 && !joined.endsWith(" ") && !s.text.startsWith(" ")) {
          joined += " ";
        }
        joined += s.text;
        prevEndX = s.x + s.text.length * s.size * 0.45;
      }
      const clean = joined.replace(/\s+/g, " ").trim();
      if (!clean) continue;
      pageLines.push(clean);

      const nonEmptySpans = spans.filter((s) => s.text.trim().length > 0);
      if (nonEmptySpans.length > 0) {
        const maxSize = Math.max(...nonEmptySpans.map((s) => s.size));
        const allBold = nonEmptySpans.every((s) => s.bold);
        lines.push({
          text: clean,
          size: Math.round(maxSize * 10) / 10,
          bold: allBold,
          page: p,
        });
      }
    }

    pages.push(pageLines.join("\n"));
  }

  // Extract embedded TOC / outline if present
  const toc: Array<[number, string, number]> = [];
  try {
    const outline = (await doc.getOutline()) as OutlineNodeLike[] | null;
    if (outline && outline.length > 0) {
      const walkOutline = async (nodes: OutlineNodeLike[], level: number) => {
        for (const node of nodes) {
          const title = (node.title || "").trim();
          let pageNum = 1;
          try {
            let dest = node.dest;
            if (typeof dest === "string") {
              dest = await doc.getDestination(dest);
            }
            if (Array.isArray(dest) && dest[0]) {
              const idx = await doc.getPageIndex(dest[0] as Parameters<typeof doc.getPageIndex>[0]);
              pageNum = idx + 1;
            }
          } catch {
            // fallback page 1
          }
          if (title && pageNum >= 1) {
            toc.push([level, title, pageNum]);
          }
          if (node.items && node.items.length > 0) {
            await walkOutline(node.items, level + 1);
          }
        }
      };
      await walkOutline(outline, 1);
    }
  } catch {
    // ignore outline extraction failures
  }

  let metadata: Record<string, unknown> = {};
  try {
    const meta = await doc.getMetadata();
    if (meta?.info && typeof meta.info === "object") {
      metadata = Object.fromEntries(
        Object.entries(meta.info as Record<string, unknown>).filter(([, v]) => Boolean(v))
      );
    }
  } catch {
    // ignore
  }

  const totalChars = pages.reduce((acc, p) => acc + p.trim().length, 0);
  const numPages = doc.numPages;
  await loadingTask.destroy();

  return {
    path: absPath,
    name: path.basename(absPath),
    pages,
    lines,
    toc,
    metadata,
    numPages,
    needsOcr: totalChars < 40 * Math.max(numPages, 1),
  };
}
