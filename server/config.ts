import path from "path";
import fs from "fs";
import dotenv from "dotenv";

dotenv.config();

export const ROOT = process.cwd();
export const DATA_DIR = path.resolve(ROOT, "data");
export const SAMPLE_PDFS_DIR = path.join(DATA_DIR, "sample_pdfs");
export const EVAL_DATASET_PATH = path.join(DATA_DIR, "evaluation_dataset", "my_dataset.json");
export const EVAL_OUT_DIR = path.resolve(ROOT, "evaluation_results");

export const STORAGE_DIR = path.resolve(ROOT, process.env.STORAGE_DIR || "storage");
export const TREES_DIR = path.join(STORAGE_DIR, "trees");
export const META_DIR = path.join(STORAGE_DIR, "metadata");
export const PDF_DIR = path.join(STORAGE_DIR, "pdfs");

for (const dir of [TREES_DIR, META_DIR, PDF_DIR, SAMPLE_PDFS_DIR, path.dirname(EVAL_DATASET_PATH), EVAL_OUT_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const requestedModel = process.env.GEMINI_MODEL || "gemini-4-hydrogen";
const PROHIBITED_MODELS = new Set([
  "gemini-1.5-flash",
  "gemini-1.5-pro",
  "gemini-pro",
  "gemini-2.0-flash",
  "gemini-2.0-pro",
  "gemini-2.0-flash-thinking",
  "gemini-2.5-flash",
]);

export const GEMINI_MODEL = PROHIBITED_MODELS.has(requestedModel)
  ? "gemini-4-hydrogen"
  : requestedModel;

export const EMBEDDING_MODEL = process.env.EMBEDDING_MODEL || "gemini-embedding-2";

export const PRICE_IN_PER_M = Number.parseFloat(process.env.PRICE_IN_PER_M || "0") || 0;
export const PRICE_OUT_PER_M = Number.parseFloat(process.env.PRICE_OUT_PER_M || "0") || 0;

export function getGeminiApiKey(): string | undefined {
  return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined;
}
