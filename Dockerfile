FROM golang:1.26.12-alpine AS build

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -tags netgo -ldflags='-s -w' -o /out/mithril-api ./cmd/api \
    && CGO_ENABLED=0 go build -trimpath -tags netgo -ldflags='-s -w' -o /out/make-admin ./cmd/make-admin

FROM alpine:3.22

RUN apk add --no-cache ca-certificates \
    && addgroup -S -g 10001 mithril \
    && adduser -S -D -H -u 10001 -G mithril mithril

WORKDIR /app

# Files stay owned by root, so the server cannot change its own program.
COPY --from=build /out/mithril-api /out/make-admin ./
COPY migrations ./migrations

USER 10001:10001

ENV PORT=4000
EXPOSE 4000

# Uses BusyBox wget, which Alpine includes. Platforms that have their own health
# checks ignore this one.
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-4000}/v1/healthcheck" || exit 1

# exec makes the server the main process, so that it receives stop signals.
CMD ["sh", "-c", "exec ./mithril-api -port \"${PORT:-4000}\" -env production -db-max-open-conns 10 -db-min-idle-conns 1"]
