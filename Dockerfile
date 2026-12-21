# syntax=docker/dockerfile:1
# Nucleus 自托管镜像：Next.js (pnpm 生产依赖) + SQLite 持久卷或外部 Postgres（DATABASE_URL）
#   docker build -t nucleus --build-arg NEXT_PUBLIC_PREVIEW_ORIGIN=https://preview.example.com .
#   docker run -p 3000:3000 -v nucleus-data:/app/data -e LLM_API_KEY=... nucleus
# 启动时显式执行迁移（scripts/migrate.ts，幂等；生产不自动建表）

FROM node:24-alpine AS base
RUN npm install -g pnpm@9.15.4
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS prod-deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* 在构建期内联进客户端 bundle，需要作为 build arg 传入
ARG NEXT_PUBLIC_PREVIEW_ORIGIN=""
ENV NEXT_PUBLIC_PREVIEW_ORIGIN=$NEXT_PUBLIC_PREVIEW_ORIGIN
ARG NEXT_PUBLIC_NUCLEUS_PERF=""
ENV NEXT_PUBLIC_NUCLEUS_PERF=$NEXT_PUBLIC_NUCLEUS_PERF
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV DATABASE_PATH=/app/data/app.db
RUN addgroup -S nodejs -g 1001 \
  && adduser -S nextjs -u 1001 \
  && mkdir -p /app/data \
  && chown -R nextjs:nodejs /app/data
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/next.config.ts ./next.config.ts
# 显式迁移脚本（Node 24 原生运行 .ts）：仅依赖 store 模块与 node:sqlite / pg
COPY --from=builder /app/scripts/migrate.ts ./scripts/migrate.ts
COPY --from=builder /app/src/lib/store ./src/lib/store
USER nextjs
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["sh", "-c", "node scripts/migrate.ts && ./node_modules/.bin/next start -p ${PORT:-3000} -H 0.0.0.0"]
