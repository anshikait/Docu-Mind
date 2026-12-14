"""Provider-agnostic LLM interface. Everything else in the project only sees BaseLLM."""
from __future__ import annotations
import json
import re
import time
from abc import ABC, abstractmethod


class LLMConfigError(RuntimeError):
    """Missing key / bad configuration. Never retried."""


def extract_json(text: str) -> dict:
    """Parse a JSON object from LLM output, tolerating code fences and chatter."""
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        try:
            return json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            pass
    raise ValueError(f"No valid JSON object in LLM output: {text[:200]!r}")


class BaseLLM(ABC):
    name = "base"

    def __init__(self, model: str, max_retries: int = 4):
        self.model = model
        self.max_retries = max_retries
        self.usage = {"calls": 0, "input_tokens": 0, "output_tokens": 0}

    @abstractmethod
    def _generate(self, prompt: str, system: str | None, temperature: float,
                  json_mode: bool) -> tuple[str, int, int]:
        """Return (text, input_tokens, output_tokens). Tokens may be 0 if unknown."""

    def generate(self, prompt: str, system: str | None = None,
                 temperature: float = 0.0, json_mode: bool = False) -> str:
        last: Exception | None = None
        for attempt in range(self.max_retries):
            try:
                text, tin, tout = self._generate(prompt, system, temperature, json_mode)
                self.usage["calls"] += 1
                self.usage["input_tokens"] += tin or len(prompt) // 4
                self.usage["output_tokens"] += tout or len(text) // 4
                return text
            except LLMConfigError:
                raise
            except Exception as e:  # rate limits, transient network errors
                last = e
                time.sleep(min(2 ** attempt, 16))
        raise RuntimeError(f"{self.name} failed after {self.max_retries} attempts: {last}") from last

    def generate_json(self, prompt: str, system: str | None = None) -> dict:
        err: Exception | None = None
        for _ in range(2):
            text = self.generate(prompt, system, json_mode=True)
            try:
                return extract_json(text)
            except ValueError as e:
                err = e
                prompt += "\n\nIMPORTANT: reply with ONLY one valid JSON object, nothing else."
        raise err  # type: ignore[misc]

    def snapshot(self) -> dict:
        return dict(self.usage)

    def usage_since(self, snap: dict) -> dict:
        return {k: self.usage[k] - snap[k] for k in self.usage}
