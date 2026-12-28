from contextlib import asynccontextmanager
from uuid import uuid4

from arq import create_pool
from arq.connections import RedisSettings
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from redis.asyncio import Redis
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1.router import api_router
from app.config import get_settings
from app.core.errors import AppError, app_error_handler, http_error_handler, unhandled_error_handler, validation_error_handler
from app.core.logging import configure_logging
from app.db import init_engine


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    settings = get_settings()
    init_engine(settings)
    app.state.redis = Redis.from_url(settings.REDIS_URL, decode_responses=True)
    app.state.arq = await create_pool(RedisSettings.from_dsn(settings.QUEUE_REDIS_URL or settings.REDIS_URL))
    yield
    await app.state.redis.aclose()
    await app.state.arq.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Digital Closet",
        version="1.0.0",
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def request_id_mw(request: Request, call_next):
        rid = request.headers.get("x-request-id") or str(uuid4())
        request.state.request_id = rid
        response = await call_next(request)
        if request.url.path.startswith("/api/v1/images/") and response.status_code >= 400:
            response.headers["Cache-Control"] = "private, no-store"
        response.headers["x-request-id"] = rid
        return response

    app.add_exception_handler(AppError, app_error_handler)
    app.add_exception_handler(StarletteHTTPException, http_error_handler)
    app.add_exception_handler(RequestValidationError, validation_error_handler)
    app.add_exception_handler(Exception, unhandled_error_handler)
    app.include_router(api_router, prefix="/api/v1")
    return app


app = create_app()
