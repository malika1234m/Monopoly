FROM golang:1.27.4-alpine AS builder
RUN --mount=type=bind,source=backend,target=/src \
    --mount=type=secret,id=go_ca \
    if [ -f /run/secrets/go_ca ]; then export SSL_CERT_FILE=/run/secrets/go_ca; fi; \
    cd /src && \
    CGO_ENABLED=0 GOMODCACHE=/tmp/monopoly-modules GOCACHE=/tmp/monopoly-build \
      go build -p 2 -trimpath -ldflags="-s -w" -o /out/monopoly ./cmd/api && \
    rm -rf /tmp/monopoly-modules /tmp/monopoly-build

FROM alpine:3.23
COPY --from=builder /out/monopoly /usr/local/bin/monopoly
USER 65532:65532
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/monopoly"]
