import { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  GitBranch,
  PanelLeft,
  PanelRight,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getAuthToken } from "../firebase";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

interface PdfPagePreviewProps {
  docId: string;
  numPages: number;
  page: number;
  onPageChange: (p: number) => void;
  pageTexts?: string[];
  activeSectionPath?: string | null;
  matchedSectionTitle?: string | null;
  leftOpen?: boolean;
  onToggleLeft?: () => void;
  rightOpen?: boolean;
  onToggleRight?: () => void;
}

const ZOOM_STEPS = [0.75, 0.9, 1.0, 1.15, 1.35, 1.6];

export function PdfPagePreview({
  docId,
  numPages,
  page,
  onPageChange,
  pageTexts = [],
  activeSectionPath,
  matchedSectionTitle,
  leftOpen = true,
  onToggleLeft,
  rightOpen = true,
  onToggleRight,
}: PdfPagePreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(false);
  const [fallbackTextMode, setFallbackTextMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState(2); // 1.0x default (rendered at 1.35 * zoom for retina crispness)

  const zoomFactor = ZOOM_STEPS[zoomIndex] ?? 1.0;

  useEffect(() => {
    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    setLoading(true);
    setError(null);
    setFallbackTextMode(false);
    pdfRef.current = null;

    getAuthToken()
      .then((token) => {
        if (cancelled) return;
        activeTask = pdfjsLib.getDocument({
          url: `/api/documents/${docId}/pdf`,
          httpHeaders: { Authorization: `Bearer ${token}` },
        });
        return activeTask.promise;
      })
      .then((doc) => {
        if (!doc) return;
        if (cancelled) {
          void activeTask?.destroy();
          return;
        }
        pdfRef.current = doc;
        setLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          if (pageTexts.length > 0) {
            setFallbackTextMode(true);
            setLoading(false);
          } else {
            setError(err instanceof Error ? err.message : "Failed to load PDF");
            setLoading(false);
          }
        }
      });

    return () => {
      cancelled = true;
      void activeTask?.destroy();
    };
  }, [docId, pageTexts.length]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const render = async () => {
      const doc = pdfRef.current;
      const canvas = canvasRef.current;
      if (!doc || !canvas || fallbackTextMode) return;
      const safePage = Math.max(1, Math.min(page, doc.numPages));
      try {
        const pdfPage = await doc.getPage(safePage);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale: 1.35 * zoomFactor });
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        renderTask = pdfPage.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== "RenderingCancelledException") {
          setError(err instanceof Error ? err.message : "Failed to render page");
        }
      }
    };

    if (!loading && !fallbackTextMode && pdfRef.current) {
      void render();
    }
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [docId, page, loading, fallbackTextMode, zoomFactor]);

  const currentPageText = pageTexts[page - 1] || "";

  return (
    <div className="flex flex-col h-full bg-[#F4F4F6] min-h-0">
      {/* Clean reader toolbar inspired by research workspace */}
      <div className="h-11 shrink-0 flex items-center justify-between gap-2 px-3 border-b border-zinc-200 bg-white">
        <div className="flex items-center gap-1 min-w-0">
          {onToggleLeft && (
            <button
              type="button"
              onClick={onToggleLeft}
              title={leftOpen ? "Hide library & tree sidebar" : "Show library & tree sidebar"}
              className={`p-1.5 rounded-md transition cursor-pointer ${
                leftOpen
                  ? "text-zinc-700 hover:bg-zinc-100"
                  : "text-zinc-500 bg-zinc-100 hover:text-zinc-900"
              }`}
            >
              <PanelLeft className="w-4 h-4" />
            </button>
          )}

          <div className="flex items-center gap-0.5 pl-1">
            <button
              type="button"
              onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
              disabled={zoomIndex <= 0 || fallbackTextMode}
              title="Zoom out"
              className="p-1.5 rounded-md text-zinc-600 hover:bg-zinc-100 disabled:opacity-35 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-xs font-medium text-zinc-700 tabular-nums w-11 text-center select-none">
              {Math.round(zoomFactor * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
              disabled={zoomIndex >= ZOOM_STEPS.length - 1 || fallbackTextMode}
              title="Zoom in"
              className="p-1.5 rounded-md text-zinc-600 hover:bg-zinc-100 disabled:opacity-35 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {activeSectionPath && (
            <div className="hidden xl:flex items-center gap-1.5 pl-2 ml-2 border-l border-zinc-200 text-xs text-zinc-500 min-w-0">
              <GitBranch className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span className="truncate max-w-[260px]" title={activeSectionPath}>
                {activeSectionPath}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
            className="p-1.5 rounded-md text-zinc-600 hover:bg-zinc-100 disabled:opacity-35 cursor-pointer"
            aria-label="Previous page"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-1.5 text-xs text-zinc-600 tabular-nums">
            <input
              type="number"
              min={1}
              max={numPages}
              value={page}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(n)) onPageChange(Math.max(1, Math.min(numPages, n)));
              }}
              className="w-11 px-1.5 py-0.5 text-center border border-zinc-200 rounded bg-white text-zinc-900 font-medium focus:outline-none focus:border-zinc-400"
            />
            <span className="text-zinc-500 whitespace-nowrap">of {numPages}</span>
          </div>
          <button
            type="button"
            onClick={() => onPageChange(Math.min(numPages, page + 1))}
            disabled={page >= numPages}
            className="p-1.5 rounded-md text-zinc-600 hover:bg-zinc-100 disabled:opacity-35 cursor-pointer"
            aria-label="Next page"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {onToggleRight && (
            <button
              type="button"
              onClick={onToggleRight}
              title={rightOpen ? "Hide research assistant" : "Show research assistant"}
              className={`ml-1 p-1.5 rounded-md transition cursor-pointer ${
                rightOpen
                  ? "text-zinc-700 hover:bg-zinc-100"
                  : "text-zinc-500 bg-zinc-100 hover:text-zinc-900"
              }`}
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Document Viewport */}
      <div className="flex-1 overflow-auto p-5 flex flex-col items-center gap-3">
        {matchedSectionTitle && (
          <div className="w-full max-w-2xl px-3.5 py-2 rounded-lg bg-white border border-zinc-200 text-xs text-zinc-700 flex items-center justify-between gap-2 shrink-0">
            <span className="flex items-center gap-2 min-w-0">
              <GitBranch className="w-3.5 h-3.5 text-zinc-900 shrink-0" />
              <span className="truncate">
                Tree search matched: <strong className="font-semibold">{matchedSectionTitle}</strong>
              </span>
            </span>
            <span className="text-zinc-500 tabular-nums whitespace-nowrap shrink-0">
              Page {page}
            </span>
          </div>
        )}

        {loading && <p className="text-xs text-zinc-500 py-12">Rendering document pages...</p>}
        {error && !fallbackTextMode && <p className="text-xs text-red-600 py-12">{error}</p>}

        {!loading && fallbackTextMode && (
          <div className="w-full max-w-2xl bg-white border border-zinc-200 rounded-lg p-6 shadow-xs space-y-3">
            <div className="text-xs text-zinc-500 border-b border-zinc-100 pb-2 flex items-center justify-between">
              <span>Saved text layer &middot; Page {page}</span>
              <span className="tabular-nums">
                {page} / {numPages}
              </span>
            </div>
            <pre className="text-xs text-zinc-800 whitespace-pre-wrap leading-relaxed font-sans">
              {currentPageText || "No extracted text recorded for this page."}
            </pre>
          </div>
        )}

        {!loading && !error && !fallbackTextMode && (
          <canvas
            ref={canvasRef}
            className="max-w-full h-auto shadow-sm rounded-sm bg-white border border-zinc-200/90"
          />
        )}
      </div>
    </div>
  );
}
