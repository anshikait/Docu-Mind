import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { EMBEDDING_MODEL, GEMINI_MODEL, getGeminiApiKey } from "../config.js";

export { ThinkingLevel };

export class LLMConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LLMConfigError";
  }
}

export interface UsageStats {
  calls: number;
  input_tokens: number;
  output_tokens: number;
}

export function extractJson<T = Record<string, unknown>>(text: string): T {
  let cleaned = (text || "").trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Fallback: extract outermost JSON object
  }
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    } catch {
      // ignore
    }
  }
  throw new Error(`No valid JSON object in LLM output: ${cleaned.slice(0, 200)}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class GeminiLLM {
  readonly name = "gemini";
  readonly model: string;
  readonly maxRetries: number;
  usage: UsageStats = { calls: 0, input_tokens: 0, output_tokens: 0 };
  private _client: GoogleGenAI | null = null;

  constructor(model?: string, maxRetries = 3) {
    this.model = model || GEMINI_MODEL;
    this.maxRetries = maxRetries;
  }

  private get client(): GoogleGenAI {
    if (!this._client) {
      const apiKey = getGeminiApiKey();
      if (!apiKey) {
        throw new LLMConfigError(
          "GEMINI_API_KEY is not set. Configure your Gemini API key in Settings > Secrets."
        );
      }
      this._client = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return this._client;
  }

  private async _generate(
    prompt: string,
    system?: string,
    jsonMode = false,
    thinkingLevel?: ThinkingLevel
  ): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
    const config: Record<string, unknown> = {};
    if (system) {
      config.systemInstruction = system;
    }
    if (jsonMode) {
      config.responseMimeType = "application/json";
    }
    if (thinkingLevel) {
      config.thinkingConfig = { thinkingLevel };
    }
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: prompt,
      config,
    });
    const um = response.usageMetadata;
    const text = response.text ?? "";
    return {
      text,
      inputTokens: um?.promptTokenCount ?? 0,
      outputTokens: um?.candidatesTokenCount ?? 0,
    };
  }

  async generate(
    prompt: string,
    system?: string,
    jsonMode = false,
    thinkingLevel?: ThinkingLevel
  ): Promise<string> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      try {
        const { text, inputTokens, outputTokens } = await this._generate(
          prompt,
          system,
          jsonMode,
          thinkingLevel
        );
        this.usage.calls += 1;
        this.usage.input_tokens += inputTokens || Math.floor(prompt.length / 4);
        this.usage.output_tokens += outputTokens || Math.floor(text.length / 4);
        return text;
      } catch (err) {
        if (err instanceof LLMConfigError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes("API_KEY_INVALID") ||
          msg.includes("PERMISSION_DENIED") ||
          msg.includes("NOT_FOUND") ||
          msg.includes("INVALID_ARGUMENT")
        ) {
          throw new LLMConfigError(msg);
        }
        lastError = err;
        await sleep(Math.min(2 ** attempt * 300, 4000));
      }
    }
    throw new Error(
      `${this.name} failed after ${this.maxRetries} attempts: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    );
  }

  async generateStream(
    prompt: string,
    onChunk: (delta: string) => void,
    system?: string
  ): Promise<string> {
    const config: Record<string, unknown> = {};
    if (system) config.systemInstruction = system;
    const stream = await this.client.models.generateContentStream({
      model: this.model,
      contents: prompt,
      config,
    });
    let fullText = "";
    let inputTokens = 0;
    let outputTokens = 0;
    for await (const chunk of stream) {
      const delta = chunk.text ?? "";
      if (delta) {
        fullText += delta;
        onChunk(delta);
      }
      const um = chunk.usageMetadata;
      if (um?.promptTokenCount) inputTokens = um.promptTokenCount;
      if (um?.candidatesTokenCount) outputTokens = um.candidatesTokenCount;
    }
    this.usage.calls += 1;
    this.usage.input_tokens += inputTokens || Math.floor(prompt.length / 4);
    this.usage.output_tokens += outputTokens || Math.floor(fullText.length / 4);
    return fullText;
  }

  async extractPdfOcrPages(pdfBytes: Buffer, expectedPages: number): Promise<string[] | null> {
    if (pdfBytes.byteLength > 15 * 1024 * 1024) return null;
    const response = await this.client.models.generateContent({
      model: this.model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: "application/pdf",
              data: pdfBytes.toString("base64"),
            },
          },
          {
            text: `Extract all visible text page by page from this ${expectedPages}-page PDF. Return JSON: {"pages": [{"page": 1, "text": "..."}]}`,
          },
        ],
      },
      config: {
        responseMimeType: "application/json",
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    const um = response.usageMetadata;
    this.usage.calls += 1;
    this.usage.input_tokens += um?.promptTokenCount ?? 0;
    this.usage.output_tokens += um?.candidatesTokenCount ?? 0;

    const parsed = extractJson<{ pages?: Array<{ page?: number; text?: string }> }>(
      response.text ?? "{}"
    );
    if (!Array.isArray(parsed.pages) || parsed.pages.length === 0) return null;
    const out = Array.from({ length: expectedPages }, () => "");
    for (const p of parsed.pages) {
      const idx = Number(p.page) - 1;
      if (idx >= 0 && idx < expectedPages) {
        out[idx] = String(p.text || "").trim();
      }
    }
    return out;
  }

  async generateJson<T = Record<string, unknown>>(
    prompt: string,
    system?: string,
    thinkingLevel?: ThinkingLevel
  ): Promise<T> {
    let currentPrompt = prompt;
    let lastErr: unknown = null;
    for (let i = 0; i < 2; i++) {
      const text = await this.generate(currentPrompt, system, true, thinkingLevel);
      try {
        return extractJson<T>(text);
      } catch (err) {
        lastErr = err;
        currentPrompt += "\n\nIMPORTANT: reply with ONLY one valid JSON object, nothing else.";
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Failed to parse JSON from LLM");
  }

  async embedTexts(texts: string[], modelName = EMBEDDING_MODEL): Promise<number[][]> {
    if (texts.length === 0) return [];
    const batchSize = 32;
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const result = await this.client.models.embedContent({
        model: modelName,
        contents: batch,
      });
      const embeddings = result.embeddings ?? [];
      for (const emb of embeddings) {
        const vals = emb.values ?? [];
        const norm = Math.hypot(...vals) || 1;
        vectors.push(vals.map((v) => v / norm));
      }
    }
    return vectors;
  }

  snapshot(): UsageStats {
    return { ...this.usage };
  }

  usageSince(snap: UsageStats): UsageStats {
    return {
      calls: this.usage.calls - snap.calls,
      input_tokens: this.usage.input_tokens - snap.input_tokens,
      output_tokens: this.usage.output_tokens - snap.output_tokens,
    };
  }
}
