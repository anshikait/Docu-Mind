from __future__ import annotations
from src import config
from .base import BaseLLM, LLMConfigError


class HuggingFaceLLM(BaseLLM):
    """Hugging Face Inference Providers (chat-completion API)."""
    name = "huggingface"

    def __init__(self, model: str | None = None, api_key: str | None = None,
                 provider: str | None = None):
        super().__init__(model or config.HF_MODEL)
        self.api_key = api_key or config.HF_TOKEN
        self.provider = provider or config.HF_PROVIDER
        self._client = None

    @property
    def client(self):
        if self._client is None:
            if not self.api_key:
                raise LLMConfigError("HF_TOKEN is not set")
            from huggingface_hub import InferenceClient
            kw = {"model": self.model, "token": self.api_key}
            if self.provider:
                kw["provider"] = self.provider
            self._client = InferenceClient(**kw)
        return self._client

    def _generate(self, prompt, system, temperature, json_mode):
        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})
        r = self.client.chat_completion(messages=messages, max_tokens=4096,
                                        temperature=max(temperature, 0.01))
        usage = getattr(r, "usage", None)
        return (r.choices[0].message.content or "",
                getattr(usage, "prompt_tokens", 0) or 0,
                getattr(usage, "completion_tokens", 0) or 0)
