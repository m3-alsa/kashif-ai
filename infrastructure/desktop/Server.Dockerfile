FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

FROM base AS reader
COPY apps/server/evidence/reader.py apps/server/evidence/mapped.py apps/server/evidence/structured.py apps/server/evidence/tabular.py apps/server/evidence/extensions.py /
COPY packages/reader-trust.json packages/reader-extensions.json /
COPY infrastructure/desktop/reader_service.py /
USER 10001:10001
ENTRYPOINT ["python", "-I", "/reader_service.py"]

FROM base AS dependencies
COPY uv.lock .
COPY infrastructure/desktop/requirements.py .
RUN python requirements.py > /tmp/requirements.txt && pip install --disable-pip-version-check --no-cache-dir --require-hashes --only-binary=:all: -r /tmp/requirements.txt

FROM dependencies AS server
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client-17 weasyprint fonts-dejavu-core fonts-liberation fonts-noto-core && rm -rf /var/lib/apt/lists/*
COPY apps/server apps/server
COPY packages/*.json packages/reader-example.xlsx packages/
COPY scripts/local.py scripts/
COPY infrastructure/desktop/entry.py .
ENV PYTHONPATH=/app/apps/server:/app/scripts KASHIF_ENV=desktop KASHIF_DB_PORT=5432 KASHIF_EVIDENCE_ROOT=/data/vault
USER 10001:10001
ENTRYPOINT ["python", "/app/entry.py"]
