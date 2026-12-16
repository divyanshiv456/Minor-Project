import json
from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    APP_NAME: str = "CareBridge"
    ENV: str = "development"
    DATABASE_URL: str = "sqlite:///./carebridge.db"
    JWT_SECRET_KEY: str = "carebridge-dev-secret-key-change-in-production"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 480
    AVG_CONSULTATION_MINUTES: int = 10
    MAX_UPLOAD_SIZE_MB: int = 10
    UPLOAD_DIR: str = "uploads"
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"

    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    LLM_API_BASE_URL: str = ""
    TESSERACT_CMD: str = ""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> List[str]:
        raw = (self.CORS_ORIGINS or "").strip()
        if not raw:
            return []

        items: List[str]
        if raw.startswith("["):
            try:
                parsed = json.loads(raw)
                items = [str(x) for x in parsed] if isinstance(parsed, list) else [raw]
            except json.JSONDecodeError:
                items = raw.strip("[]").split(",")
        else:
            items = raw.replace(";", ",").replace("\n", ",").split(",")

        cleaned: List[str] = []
        for item in items:
            origin = item.strip().strip('"').strip("'").rstrip("/")
            if origin and origin not in cleaned:
                cleaned.append(origin)
        return cleaned

    @property
    def upload_path(self) -> Path:
        base = Path(__file__).resolve().parent.parent.parent
        p = base / self.UPLOAD_DIR
        p.mkdir(parents=True, exist_ok=True)
        return p


@lru_cache
def get_settings() -> Settings:
    return Settings()
