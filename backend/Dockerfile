# =============================================================================
# ALPHA TRADE CENTRE – Backend Dockerfile
# Multi-stage build: install deps → production image
# =============================================================================

# --- Stage 1: dependencies ---
FROM python:3.15.2-slim@sha256:c4158543ecb725b99e57d129dfd43d761d4c43e4577b5e23326aabb223cf7f4e AS builder

WORKDIR /build

# The hashed lock is the complete dependency set: --require-hashes refuses any
# package or archive the lock does not name, so this build installs exactly the
# versions the Release Gate tested.
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --require-hashes --prefix=/install -r requirements.txt

# --- Stage 2: production image ---
FROM python:3.15.2-slim@sha256:c4158543ecb725b99e57d129dfd43d761d4c43e4577b5e23326aabb223cf7f4e AS runtime

WORKDIR /code

# Alembic's env.py imports app.* — keep /code importable for CLI entrypoints
ENV PYTHONPATH=/code

# Copy installed packages from builder
COPY --from=builder /install /usr/local

# Copy application code
COPY backend/app/ ./app/
COPY backend/alembic.ini .
COPY scripts/seed-db.py ./scripts/seed-db.py
COPY scripts/init-rustfs-bucket.py ./scripts/init-rustfs-bucket.py
COPY scripts/initialize_inventory_ledger.py ./scripts/initialize_inventory_ledger.py

# Validate the exact installed dependency graph used by the API and all worker
# groups. This catches packaging drift (for example a missing PDF renderer)
# before an image can ever be activated in production.
RUN python -m pip check && python -m app.runtime_smoke && \
    python scripts/initialize_inventory_ledger.py --help > /dev/null

# Create non-root user
RUN addgroup --system --gid 101 appgroup && \
    adduser --system --uid 100 --ingroup appgroup appuser && \
    chown -R appuser:appgroup /code

USER appuser

# Expose port
EXPOSE 8000

# Health check — dependency-free liveness probe (never /docs: it's not a
# stability contract and may be disabled in production)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/v1/health/live')"

# Default command (overridden in docker-compose)
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "4"]

# Integration-test image: keep the production target lean while providing the
# test runner with the backend test dependencies and fixtures. The Compose
# test service runs this target inside the disposable database network.
FROM runtime AS test

USER root
COPY backend/requirements.txt ./requirements.txt
COPY backend/requirements-test.txt ./requirements-test.txt
RUN pip install --no-cache-dir --require-hashes -r requirements-test.txt
COPY pytest.ini .
COPY backend/tests/ ./backend/tests/
# Migration regression fixtures load the revision files relative to backend/tests,
# while the runtime application itself lives at /code/app.
COPY backend/app/migrations/ ./backend/app/migrations/
COPY scripts/seed-test-inventory.py ./scripts/seed-test-inventory.py
COPY scripts/recovery-forward-probe-076-to-077.py ./scripts/recovery-forward-probe-076-to-077.py
# The operator integration test loads this script without executing its host
# entrypoint, and exercises its enable transaction against the disposable DB.
COPY scripts/recovery-controlled-release.sh ./scripts/recovery-controlled-release.sh
RUN chown -R appuser:appgroup /code

USER appuser
CMD ["python", "-m", "pytest", "-m", "integration", "backend/tests/integration"]
