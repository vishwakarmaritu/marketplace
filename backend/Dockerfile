FROM golang:1.26-alpine AS builder
WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /bin/api ./cmd/api
RUN CGO_ENABLED=0 GOOS=linux go build -o /bin/seed ./cmd/seed
RUN CGO_ENABLED=0 GOOS=linux go build -o /bin/seed-demo ./cmd/seed-demo

FROM alpine:3.21
RUN apk add --no-cache ca-certificates wget \
  && addgroup -S appgroup && adduser -S appuser -G appgroup

WORKDIR /app
COPY --from=builder /bin/api /app/api
COPY --from=builder /bin/seed /app/seed
COPY --from=builder /bin/seed-demo /app/seed-demo

USER appuser
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1

CMD ["/app/api"]
