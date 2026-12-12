# Stage 1: Build the React SVGViewer Studio UI
FROM node:22-slim AS frontend-builder
WORKDIR /build/app
COPY app/package.json app/package-lock.json ./
RUN npm ci
COPY app/ ./
RUN npm run build

# Stage 2: Lightweight Python runtime serving Studio UI + Remote HTTP/SSE MCP
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOST=0.0.0.0 \
    PORT=7860 \
    USE_GITHUB_RELEASE=1 \
    ICON_LIBRARY_REPO=nehalmahamuddev/svg-icon-library-mcp \
    ICON_LIBRARY_TAG=latest \
    ICON_LIBRARY_CACHE_DIR=/tmp/svg-icon-library-mcp

# Non-root user (required by Hugging Face Spaces)
RUN useradd -m -u 1000 user
WORKDIR /home/user/app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY --chown=user:user server.py mcp_server.py ./
COPY --chown=user:user scraper ./scraper
COPY --chown=user:user --from=frontend-builder /build/app/dist ./app/dist

RUN mkdir -p /tmp/svg-icon-library-mcp && chown -R user:user /tmp/svg-icon-library-mcp
USER user

EXPOSE 7860

CMD ["python", "server.py", "--host", "0.0.0.0", "--port", "7860"]
