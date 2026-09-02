FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 U2NET_HOME=/opt/models

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential curl libpq-dev && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml /app/pyproject.toml
RUN pip install --no-cache-dir pip -U && pip install --no-cache-dir .

ARG INSTALL_REMBG=false
RUN if [ "$INSTALL_REMBG" = "true" ]; then pip install --no-cache-dir rembg onnxruntime; fi

# Optional: bake model at build time. Skip if download fails.
RUN mkdir -p /opt/models && \
    curl -fsSL -o /opt/models/isnet-general-use.onnx \
      https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx \
    || true

COPY . /app
ENV PYTHONPATH=/app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
