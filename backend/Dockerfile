# Chaska API – production image (Render / Railway / Fly / AWS ECS / any container host)
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
RUN useradd --create-home --uid 10001 chaska
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY app ./app
COPY scripts ./scripts
RUN mkdir -p /app/storage && chown -R chaska:chaska /app
USER chaska
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD python -c "import urllib.request,os;urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT','8000'))"
# Gunicorn manages Uvicorn workers. Keep WEB_CONCURRENCY=1 while using the in-memory realtime hub / rate limiter
# (set REDIS_URL + scale out once you swap those for Redis).
CMD ["sh", "-c", "gunicorn app.main:app -k uvicorn.workers.UvicornWorker -w ${WEB_CONCURRENCY:-1} -b 0.0.0.0:${PORT:-8000} --timeout 60 --graceful-timeout 20 --access-logfile -"]
