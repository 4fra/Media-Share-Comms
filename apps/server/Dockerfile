# =============================================================================
# Stage 1: Build @media-share/shared and @media-share/server
# =============================================================================
FROM node:22-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable && corepack prepare pnpm@12.21.0 --activate

WORKDIR /workspace

# Copy workspace manifests first for layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/server/package.json ./apps/server/package.json

RUN pnpm install --frozen-lockfile --filter @media-share/shared... --filter @media-share/server...

# Copy source files and build
COPY packages/shared ./packages/shared
COPY apps/server ./apps/server

RUN pnpm --filter @media-share/shared build \
 && pnpm --filter @media-share/server build \
 && pnpm --config.inject-workspace-packages=true deploy --filter=@media-share/server --prod /prod/server \
 && cp -r /workspace/apps/server/dist /prod/server/dist \
 && cp -r /workspace/apps/server/drizzle /prod/server/drizzle \
 && cp /workspace/apps/server/docker-entrypoint.sh /prod/server/docker-entrypoint.sh \
 && chmod +x /prod/server/docker-entrypoint.sh

# =============================================================================
# Stage 2: Minimal hardened non-root runtime with ffmpeg + yt-dlp
# =============================================================================
FROM node:22-bookworm-slim AS runtime

ARG APP_VERSION=""
ENV APP_VERSION=${APP_VERSION}
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV MEDIA_STORAGE_DIR=/app/storage

# Install ffmpeg and latest yt-dlp[default] in an isolated virtualenv (Debian apt yt-dlp is outdated)
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      ffmpeg \
      python3 \
      python3-venv \
 && python3 -m venv /opt/yt-dlp \
 && /opt/yt-dlp/bin/pip install --no-cache-dir --upgrade pip "yt-dlp[default,curl-cffi]" \
 && ln -s /opt/yt-dlp/bin/yt-dlp /usr/local/bin/yt-dlp \
 && ffmpeg -version >/dev/null \
 && yt-dlp --version \
 && yt-dlp --list-impersonate-targets | grep -qi curl_cffi \
 && rm -rf /var/lib/apt/lists/*

# Create dedicated non-root user and writable media storage volume directory
RUN groupadd --gid 1001 appgroup \
 && useradd --uid 1001 --gid appgroup --shell /usr/sbin/nologin --create-home appuser \
 && mkdir -p /app /app/storage \
 && chown -R appuser:appgroup /app

WORKDIR /app

COPY --from=builder --chown=appuser:appgroup /prod/server ./
COPY --chown=appuser:appgroup app.json ./app.json

VOLUME ["/app/storage"]

USER appuser

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/docker-entrypoint.sh"]
