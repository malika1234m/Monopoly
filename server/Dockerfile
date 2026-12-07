FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/engine/package.json ./packages/engine/
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci

COPY packages/engine ./packages/engine
COPY server ./server
RUN npm --workspace=packages/engine run build && npm --workspace=server run build

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/engine/package.json ./packages/engine/
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci --omit=dev

COPY --from=builder /app/packages/engine/dist ./packages/engine/dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/migrations ./server/migrations

EXPOSE 4000
CMD ["node", "server/dist/index.js"]
