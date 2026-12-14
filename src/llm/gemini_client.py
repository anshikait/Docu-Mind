from __future__ import annotations
from src import config
from .base import BaseLLM, LLMConfigError


class GeminiLLM(BaseLLM):
    name = "gemini"

    def __init__(self, model: str | None = None, api_key: str | None = None):
        super().__init__(model or config.GEMINI_MODEL)
        self.api_key = api_key or config.GEMINI_API_KEY
        self._client = None

    @property
    def client(self):
        if self._client is None:
            if not self.api_key:
                raise LLMConfigError("GEMINI_API_KEY is not set")
            from google import genai
            self._client = genai.Client(api_key=self.api_key)
        return self._client

    def _generate(self, prompt, system, temperature, json_mode):
        from google.genai import types
        cfg = types.GenerateContentConfig(
            system_instruction=system,
            temperature=temperature,
            response_mime_type="application/json" if json_mode else None,
        )
        r = self.client.models.generate_content(model=self.model, contents=prompt, config=cfg)
        um = getattr(r, "usage_metadata", None)
        return (r.text or "",
                getattr(um, "prompt_token_count", 0) or 0,
                getattr(um, "candidates_token_count", 0) or 0)
