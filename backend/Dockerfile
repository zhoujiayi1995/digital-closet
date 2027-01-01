FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 U2NET_HOME=/opt/models

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential curl libpq-dev && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml /app/pyproject.toml
ARG INSTALL_REMBG=false
ARG SEGMENTATION_MODEL=isnet-general-use
RUN pip install --no-cache-dir pip -U && \
    if [ "$INSTALL_REMBG" = "true" ]; then \
      pip install --no-cache-dir '.[segmentation]' && \
      python -c 'import os; from rembg.sessions import sessions; model = sessions[os.environ["SEGMENTATION_MODEL"]]; assert model.is_local(); model.download_models()'; \
    else pip install --no-cache-dir .; fi

COPY . /app
ENV PYTHONPATH=/app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
