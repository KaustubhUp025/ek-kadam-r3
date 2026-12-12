# Stage 1: the React frontend (r4/react-desk). Served only when UI=react; r3/ui stays the default.
FROM node:22-slim AS frontend
WORKDIR /build/web/frontend
COPY web/frontend/package.json web/frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/frontend ./
# tsc also checks the tests, which import the sample decks from web/samples.
COPY web/samples /build/web/samples
RUN npm run build

FROM python:3.11-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY web/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY web/app ./app
COPY web/static ./static
COPY --from=frontend /build/web/static/app ./static/app
COPY web/samples ./samples
RUN useradd --create-home kadam
USER kadam
EXPOSE 8080
# Uvicorn would print http://0.0.0.0:8080, which a browser cannot open, so say this instead.
CMD ["sh", "-c", "echo \"Ek Kadam is ready: open http://localhost:${PORT:-8080} in Chrome\" && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --log-level warning"]
