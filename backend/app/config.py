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

    SEGMENTATION_PROVIDER: str = "rembg_local"
    SEGMENTATION_MODEL: str = "isnet-general-use"
    SEGMENTATION_MODEL_CACHE_DIR: str = "./data/models"
    SEGMENTATION_TIMEOUT: int = 90
    SEGMENTATION_CONCURRENCY: int = 1
    SEGMENTATION_API_ENDPOINT: str | None = None
    SEGMENTATION_API_KEY: str | None = None

    STYLING_ENABLED: bool = True
    STYLING_PROVIDER: str = "openai_compatible"
    STYLING_BASE_URL: str = "https://open.bigmodel.cn/api/paas/v4/"
    STYLING_API_KEY: str = ""
    STYLING_MODEL: str = "glm-4v-flash"
    STYLING_VISION_MODEL: str = "glm-4v-flash"
    STYLING_TIMEOUT: int = 30
    STYLING_MAX_RETRIES: int = 2
    STYLING_DAILY_LIMIT_PER_USER: int = 100
    STYLING_USE_JSON_SCHEMA: bool = False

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

    WORKER_CONCURRENCY: int = 2
    WORKER_MAX_JOBS: int = 50
    JOB_MAX_ATTEMPTS: int = 3

    AI_STYLING_MIN_ITEMS: int = 8
    DORMANT_DEFAULT_DAYS: int = 90
    TEMPERATURE_INSIGHT_MIN_SAMPLES: int = 10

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
