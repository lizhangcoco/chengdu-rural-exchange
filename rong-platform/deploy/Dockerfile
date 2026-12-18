FROM node:22-alpine

WORKDIR /app

# 零 npm 依赖：仅需 Node 22+（内置 node:sqlite）
COPY package.json ./
COPY server ./server
COPY public ./public
COPY data ./data
COPY scripts ./scripts
COPY .env.example ./.env.example

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DB_FILE=/app/data/rong.db

EXPOSE 8787
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1

CMD ["node", "server/index.js"]
