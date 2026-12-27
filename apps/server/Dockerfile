# syntax=docker/dockerfile:1.7
# =============================================================================
# 트릭포(TrickFour) 게임 서버 — 멀티스테이지 프로덕션 이미지 (4단계)
#
# 빌드 컨텍스트는 저장소 루트입니다 (npm workspaces: packages/game-engine + apps/server):
#   docker build -f apps/server/Dockerfile -t trickfour-server .
#
# 실행 예:
#   docker run --rm -p 2567:2567 -e SESSION_SECRET=change-me trickfour-server
#   docker run --rm -p 2567:2567 \
#     -e SESSION_SECRET=... -e SUPABASE_URL=https://xxxx.supabase.co \
#     -e SUPABASE_SERVICE_ROLE_KEY=... -e SUPABASE_JWT_SECRET=... trickfour-server
#
# 환경변수 전체 목록은 apps/server/.env.example 참고.
# =============================================================================

ARG NODE_VERSION=22-alpine

# -----------------------------------------------------------------------------
# 1) builder — 워크스페이스 의존성 설치 + game-engine → server TypeScript 빌드
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION} AS builder
WORKDIR /app
ENV NODE_ENV=development

# 워크스페이스 package.json 먼저 복사 (레이어 캐시 활용)
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/game-engine/package.json packages/game-engine/
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/

# 서버·엔진 워크스페이스만 설치 (모바일 의존성 제외)
RUN npm ci --no-audit --no-fund \
      --workspace @trickfour/game-engine \
      --workspace @trickfour/server

COPY packages/game-engine packages/game-engine
COPY apps/server apps/server

# game-engine 빌드 → server 빌드 (dist/index.js, game-engine/dist/index.js 생성)
RUN npm run build --workspace @trickfour/game-engine \
 && npm run build --workspace @trickfour/server \
 && test -f apps/server/dist/index.js \
 && test -f packages/game-engine/dist/index.js

# -----------------------------------------------------------------------------
# 2) prod-deps — 프로덕션 의존성만 설치 (ws + 워크스페이스 링크)
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION} AS prod-deps
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/game-engine/package.json packages/game-engine/
COPY apps/server/package.json apps/server/
COPY apps/mobile/package.json apps/mobile/
RUN npm ci --omit=dev --no-audit --no-fund \
      --workspace @trickfour/game-engine \
      --workspace @trickfour/server

# -----------------------------------------------------------------------------
# 3) runner — 경량 실행 이미지 (non-root `node` 사용자, HEALTHCHECK /health)
# -----------------------------------------------------------------------------
FROM node:${NODE_VERSION} AS runner
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=2567
WORKDIR /app

# 프로덕션 의존성 + 빌드 산출물만 복사
COPY --from=prod-deps --chown=node:node /app /app
COPY --from=builder --chown=node:node /app/packages/game-engine/dist /app/packages/game-engine/dist
COPY --from=builder --chown=node:node /app/apps/server/dist /app/apps/server/dist

# 로컬 JSON 저장소(MATCH_STORE_PATH)를 쓰는 경우를 위한 데이터 디렉터리 (node 소유)
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node
WORKDIR /app/apps/server
EXPOSE 2567

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||2567)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
