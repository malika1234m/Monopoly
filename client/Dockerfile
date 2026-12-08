FROM node:22-alpine AS builder
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL

RUN --mount=type=bind,target=/source \
    --mount=type=secret,id=npm_ca \
    if [ -f /run/secrets/npm_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/npm_ca; fi; \
    mkdir -p /build/packages /build/server && \
    cp /source/package.json /source/package-lock.json /build/ && \
    cp /source/server/package.json /build/server/ && \
    cp -R /source/packages/engine /build/packages/engine && \
    cp -R /source/client /build/client && \
    cd /build && \
    npm ci --no-audit --no-fund && \
    npm run build:client && \
    mv client/dist /out && \
    rm -rf /build /root/.npm

FROM nginx:1.27-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /out /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
