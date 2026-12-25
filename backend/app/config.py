from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    APP_ENV: str = "development"
    APP_SECRET_KEY: str
    APP_BASE_URL: str = "http://localhost:8000"
    CORS_ORIGINS: str = "http://localhost:5173"

    DATABASE_URL: str
    DATABASE_POOL_SIZE: int = 10

    REDIS_URL: str = "redis://localhost:6379/0"

    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    IMAGE_URL_EXPIRE_SECONDS: int = 21600

    STORAGE_PROVIDER: str = "local_fs"
    STORAGE_LOCAL_ROOT: str = "./data/images"
    S3_ENDPOINT: str | None = None
    S3_BUCKET: str | None = None
    S3_ACCESS_KEY: str | None = None
    S3_SECRET_KEY: str | None = None
    S3_REGION: str | None = None

    SEGMENTATION_PROVIDER: str = "image_gen"
    SEGMENTATION_MODEL: str = "isnet-general-use"
    SEGMENTATION_MODEL_CACHE_DIR: str = "./data/models"
    SEGMENTATION_TIMEOUT: int = 120
    SEGMENTATION_CONCURRENCY: int = 3
    SEGMENTATION_API_ENDPOINT: str | None = None
    SEGMENTATION_API_KEY: str | None = None

    IMAGE_GEN_ENABLED: bool = True
    IMAGE_GEN_BASE_URL: str = "https://cf.api.fan/v1"
    IMAGE_GEN_API_KEY: str = ""
    IMAGE_GEN_MODEL: str = "gpt-image-2.6-flare"
    IMAGE_GEN_CUTOUT_MODEL: str = "gpt-image-2.6-flare"
    IMAGE_GEN_LOOKBOOK_MODEL: str = "gpt-image-2.6-sunburst"
    IMAGE_GEN_RENDER_STANDARD_MODEL: str = ""
    IMAGE_GEN_RENDER_HIGH_MODEL: str = ""
    IMAGE_GEN_QUALITY: str = "medium"
    IMAGE_GEN_PORTRAIT_QUALITY: str = "high"
    IMAGE_GEN_PORTRAIT_INPUT_FIDELITY: str = ""
    IMAGE_GEN_CUTOUT_SIZE: str = "1024x1024"
    IMAGE_GEN_LOOKBOOK_SIZE: str = "960x1280"
    IMAGE_GEN_PORTRAIT_SIZE: str = ""
    IMAGE_GEN_TIMEOUT: int = 120
    IMAGE_GEN_HIGH_QUALITY_TIMEOUT: int = 210
    IMAGE_GEN_MAX_RETRIES: int = 1
    IMAGE_GEN_ALPHA_FALLBACK: bool = True
    IMAGE_GEN_DAILY_LIMIT_PER_USER: int = 100

    STYLING_ENABLED: bool = True
    STYLING_PROVIDER: str = "openai_compatible"
    STYLING_BASE_URL: str = "https://api.deepseek.com/v1"
    STYLING_API_KEY: str = ""
    STYLING_MODEL: str = "deepseek-flash"
    STYLING_VISION_BASE_URL: str = ""
    STYLING_VISION_API_KEY: str = ""
    STYLING_VISION_MODEL: str = "deepseek-flash"
    STYLING_TIMEOUT: int = 45
    STYLING_MAX_RETRIES: int = 2
    CHAT_DAILY_LIMIT_PER_USER: int = 200
    STYLING_CACHE_TTL: int = 300
    STYLING_USE_JSON_SCHEMA: bool = False
    ATTRIBUTE_RECOGNITION_ENABLED: bool = True
    PORTRAIT_VALIDATION_ENABLED: bool = True
    PORTRAIT_VALIDATION_TIMEOUT: int = 20

    ASSISTANT_ENABLED: bool = True
    ASSISTANT_MODEL: str = ""
    ASSISTANT_MAX_HISTORY_TURNS: int = 8
    ASSISTANT_MAX_TOOL_ROUNDS: int = 3
    ASSISTANT_INLINE_CATALOG_LIMIT: int = 200
    WARDROBE_NOTES_MAX_COUNT: int = 30
    ASSISTANT_DAILY_SUGGESTIONS_ENABLED: bool = True
    ASSISTANT_DAILY_MANUAL_REFRESH_LIMIT: int = 3
    ASSISTANT_DAILY_SUGGESTIONS_TIMEOUT: int = 20
    ASSISTANT_DAILY_DEFAULT_TIMEZONE: str = "Asia/Shanghai"
    ASSISTANT_DAILY_PREWARM_ENABLED: bool = True
    ASSISTANT_DAILY_PREWARM_HOUR: int = 5
    ASSISTANT_DAILY_PREWARM_ACTIVE_DAYS: int = 14
    ASSISTANT_DAILY_PREWARM_BATCH_LIMIT: int = 50

    WEATHER_PROVIDER: str = "open_meteo"
    WEATHER_FORECAST_URL: str = "https://api.open-meteo.com/v1/forecast"
    WEATHER_ARCHIVE_URL: str = "https://archive-api.open-meteo.com/v1/archive"
    WEATHER_GEOCODE_URL: str = "https://geocoding-api.open-meteo.com/v1/search"
    WEATHER_API_KEY: str = ""
    WEATHER_CACHE_CURRENT_TTL: int = 1800
    WEATHER_CACHE_FORECAST_TTL: int = 10800
    WEATHER_GRID_PRECISION: int = 2

    UPLOAD_MAX_FILE_SIZE: int = 20 * 1024 * 1024
    UPLOAD_MAX_BATCH: int = 9
    UPLOAD_MAX_DIMENSION: int = 2048

    IMAGE_DERIVATIVE_FORMAT: str = "webp"
    IMAGE_WEBP_QUALITY: int = 80
    IMAGE_WEBP_QUALITY_LARGE: int = 85
    IMAGE_SIZES: str = "100,200,600,1200"
    IMAGE_CACHE_MAX_AGE: int = 31536000
    IMAGE_KEEP_ORIGINAL: bool = True

    WORKER_CONCURRENCY: int = 4
    WORKER_MAX_JOBS: int = 500
    JOB_MAX_ATTEMPTS: int = 3

    AI_STYLING_MIN_ITEMS: int = 8
    DORMANT_DEFAULT_DAYS: int = 90
    TEMPERATURE_INSIGHT_MIN_SAMPLES: int = 10

    @property
    def effective_segmentation_provider(self) -> str:
        kind = (self.SEGMENTATION_PROVIDER or "image_gen").strip().lower()
        if kind == "image_gen" and not (self.IMAGE_GEN_ENABLED and self.IMAGE_GEN_API_KEY.strip()):
            return "passthrough"
        return kind

    @property
    def effective_cutout_model(self) -> str:
        return self.IMAGE_GEN_CUTOUT_MODEL.strip() or self.IMAGE_GEN_MODEL

    @property
    def effective_lookbook_model(self) -> str:
        return self.IMAGE_GEN_LOOKBOOK_MODEL.strip() or self.IMAGE_GEN_MODEL

    @property
    def effective_render_standard_model(self) -> str:
        return self.IMAGE_GEN_RENDER_STANDARD_MODEL.strip() or self.IMAGE_GEN_MODEL

    @property
    def effective_render_high_model(self) -> str:
        return self.IMAGE_GEN_RENDER_HIGH_MODEL.strip() or self.effective_lookbook_model

    def resolve_render_model(self, render_quality: str | None) -> str:
        if (render_quality or "").strip().lower() == "high":
            return self.effective_render_high_model
        return self.effective_render_standard_model

    def resolve_render_timeout(self, render_quality: str | None) -> int:
        if (render_quality or "").strip().lower() == "high":
            return max(int(self.IMAGE_GEN_TIMEOUT), int(self.IMAGE_GEN_HIGH_QUALITY_TIMEOUT))
        return int(self.IMAGE_GEN_TIMEOUT)

    @property
    def effective_portrait_quality(self) -> str:
        return self.IMAGE_GEN_PORTRAIT_QUALITY.strip() or self.IMAGE_GEN_QUALITY

    @property
    def effective_portrait_size(self) -> str:
        return self.IMAGE_GEN_PORTRAIT_SIZE.strip() or self.IMAGE_GEN_LOOKBOOK_SIZE

    def resolve_portrait_input_fidelity(self, model_name: str | None = None) -> str | None:
        explicit = self.IMAGE_GEN_PORTRAIT_INPUT_FIDELITY.strip().lower()
        if explicit:
            return None if explicit in ("none", "off", "false") else explicit
        target = (model_name or self.effective_lookbook_model).strip().lower()
        # gpt-image-1 / 1.5 support input_fidelity="high"; gpt-image-2.6-* omits this parameter.
        if target.startswith("gpt-image-1"):
            return "high"
        return None

    @property
    def effective_portrait_input_fidelity(self) -> str | None:
        return self.resolve_portrait_input_fidelity(self.effective_lookbook_model)

    @property
    def effective_vision_base_url(self) -> str:
        return self.STYLING_VISION_BASE_URL.strip() or self.STYLING_BASE_URL

    @property
    def effective_vision_api_key(self) -> str:
        return self.STYLING_VISION_API_KEY.strip() or self.STYLING_API_KEY

    @property
    def effective_vision_model(self) -> str:
        return self.STYLING_VISION_MODEL.strip() or self.STYLING_MODEL

    @property
    def effective_assistant_model(self) -> str:
        return self.ASSISTANT_MODEL.strip() or self.STYLING_MODEL

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def image_size_list(self) -> list[int]:
        return [int(s) for s in self.IMAGE_SIZES.split(",") if s.strip()]

    @property
    def is_dev(self) -> bool:
        return self.APP_ENV == "development"


@lru_cache
def get_settings() -> Settings:
    return Settings()
