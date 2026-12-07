FROM node:20-alpine AS builder
WORKDIR /app

ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL

COPY package.json package-lock.json ./
COPY packages/engine/package.json ./packages/engine/
COPY server/package.json ./server/
COPY client/package.json ./client/
RUN npm ci

COPY packages/engine ./packages/engine
COPY client ./client
RUN npm --workspace=packages/engine run build && npm --workspace=client run build

FROM nginx:1.27-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/client/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
