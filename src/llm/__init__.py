from src import config
from .base import BaseLLM, LLMConfigError, extract_json


def get_llm(provider: str | None = None, model: str | None = None,
            api_key: str | None = None) -> BaseLLM:
    provider = (provider or config.LLM_PROVIDER).lower()
    if provider == "gemini":
        from .gemini_client import GeminiLLM
        return GeminiLLM(model, api_key)
    if provider in ("huggingface", "hf"):
        from .huggingface_client import HuggingFaceLLM
        return HuggingFaceLLM(model, api_key)
    raise ValueError(f"Unknown LLM provider: {provider}")
