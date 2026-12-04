# OrbitGate

[![CI](https://github.com/Topmatrixmor2014/OrbitGate/actions/workflows/ci.yml/badge.svg)](https://github.com/Topmatrixmor2014/OrbitGate/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Rust](https://img.shields.io/badge/rust-1.94%2B-orange.svg)](https://www.rust-lang.org)

A non-custodial Stellar payment gateway API maintained by [@Topmatrixmor2014](https://github.com/Topmatrixmor2014) for accepting, verifying, and settling payments in XLM, USDC, and configured Stellar assets.

> Originally forked from [StellarGate](https://github.com/StellarGateLabs/StellarGate). Preserves full upstream commit/contributor history as well as `X-StellarGate-*` webhook headers and `stellargate_*` Prometheus metrics for drop-in compatibility.

---

## Overview

OrbitGate turns on-chain Stellar payments into a standard REST + webhook workflow without ever holding secret keys, signing transactions, or taking custody of funds:

```text
Merchant App  ──(POST /v1/payments)──▶  OrbitGate  ──(watch SSE + poll)──▶  Stellar Horizon
      ▲                                     │
      └─────(signed webhook event)──────────┘
```

- **Strict verification:** Matches payments on memo, destination, asset (code + issuer), and exact integer stroop amounts (`1 XLM = 10,000,000 stroops`; zero floating-point math).
- **Resilient settlement:** Pairs Horizon's SSE stream (~1 s settlement) with a cursor-persisted interval reconciler; idempotency via `processed_transactions` prevents double settlement.
- **Over/underpayment & expiry:** Distinct terminal/partial states, automatic top-up support on underpaid intents, and configurable TTL expiry sweeps.
- **Hardened webhooks:** Timestamped HMAC-SHA256 signatures, SSRF target protection, exponential retry backoff, and a crash-recovery redrive worker.
- **Embedded dashboard:** Self-contained operator & admin UI served directly from the binary at `/dashboard` and `/dashboard/admin`.

---

## Architecture

```text
src/
├── main.rs        Entry point: boot, background task spawn, graceful shutdown
├── lib.rs         Shared AppState and task-health tracking
├── config.rs      Environment parsing and validation (fails fast on bad input)
├── db.rs          SQLite persistence via sqlx (idempotent startup schema)
├── money.rs       Stroop-exact amount parsing and canonical serialization
├── strkey.rs      Stellar address (strkey) validation
├── ssrf.rs        Webhook target resolution and private-range filtering
├── horizon.rs     Horizon SSE listener, interval poller, payment verification
├── expiry.rs      Background sweeper for overdue pending intents
├── retention.rs   Background pruning of aged rows
├── metrics.rs     Prometheus counters, gauges, and histograms
├── webhook.rs     Signed dispatch and background redrive worker
└── api/
    ├── mod.rs     Router, auth, rate limiting, CORS, timeouts, dashboard routes
    └── payments.rs  Payment and webhook-delivery handlers

static/            Embedded operator/admin dashboard (HTML/CSS/ES modules)
tests/             Integration, contract, concurrency, and asset tests
```

| Layer | Technology |
|---|---|
| Language | Rust (2024 edition, MSRV 1.94+) |
| HTTP | [axum](https://github.com/tokio-rs/axum) + [tower-http](https://github.com/tower-http) |
| Storage | SQLite via [sqlx](https://github.com/launchbadge/sqlx) (WAL mode) |
| Runtime & TLS | [tokio](https://tokio.rs) + `rustls` (no OpenSSL) |
| Chain access | [Stellar Horizon API](https://developers.stellar.org/api) |

---

## Quick Start

### Local (Cargo)

**Prerequisites:** Rust `1.94+` ([rustup](https://rustup.rs)) and a Stellar public address for receiving payments.

```bash
git clone https://github.com/Topmatrixmor2014/OrbitGate.git
cd OrbitGate

cp .env.example .env
# Edit .env: set STELLAR_GATEWAY_PUBLIC, WEBHOOK_SECRET (>= 32 chars),
# and ADMIN_PROVISIONING_SECRET (>= 32 chars)

cargo run
```

The server listens on `http://localhost:3000` by default.

### Docker Compose

```bash
cp .env.example .env   # configure secrets and Stellar address
docker compose up --build
```

SQLite state persists in the `orbitgate_data` named volume (`/data/orbitgate.db`).

### Smoke Test

```bash
# 1. Health check
curl http://localhost:3000/health

# 2. Provision a merchant (requires ADMIN_PROVISIONING_SECRET)
curl -X POST http://localhost:3000/v1/merchants \
  -H "X-Admin-Secret: $ADMIN_PROVISIONING_SECRET"

# 3. Create a payment intent
curl -X POST http://localhost:3000/v1/payments \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"amount":"10","asset":"XLM"}'
```

---

## Configuration

All environment variables are documented in [`.env.example`](.env.example) and [`deploy/orbitgate.env.example`](deploy/orbitgate.env.example).

| Variable | Purpose | Default / Requirement |
|---|---|---|
| `PORT` / `BIND_ADDR` | HTTP bind port and address | `3000` / `0.0.0.0` |
| `DATABASE_URL` | SQLite connection URI | `sqlite:orbitgate.db` |
| `STELLAR_NETWORK` | `testnet` or `public` | `testnet` |
| `STELLAR_HORIZON_URL` | Horizon endpoint (must match network) | Network default |
| `STELLAR_GATEWAY_PUBLIC` | Destination public key (no secret key) | Required (or `UNCONFIGURED`) |
| `ACCEPTED_ASSETS` | Comma-separated assets (`XLM`, `CODE:ISSUER`) | `XLM` |
| `WEBHOOK_SECRET` | HMAC-SHA256 signing key (`>= 32` chars) | **Required** |
| `ADMIN_PROVISIONING_SECRET` | `X-Admin-Secret` for merchant/key routes | Optional (disables admin if unset) |
| `CORS_ALLOWED_ORIGINS` | Allowed browser origins | **Required** on `public` |
| `METRICS_TOKEN` | Bearer token for `GET /metrics` | Optional (disables `/metrics` if unset) |

---

## API, Webhooks & Dashboard

- **API Contract:** Canonical endpoints live under `/v1` (with deprecated unprefixed aliases carrying RFC 8594 `Deprecation`/`Link` headers). See [`openapi.yaml`](openapi.yaml) for the complete request/response schema.
  - **Merchant & keys:** `POST /v1/merchants`, `POST|GET /v1/merchants/:id/keys`, `DELETE /v1/merchants/:id/keys/:key_id`
  - **Payments:** `POST /v1/payments`, `GET /v1/payments`, `GET /v1/payments/:id`
  - **Webhooks:** `GET /v1/payments/:id/webhooks`, `POST /v1/payments/:id/webhooks/:delivery_id/redeliver`, `GET /v1/payments/webhooks`, `POST /v1/payments/webhooks/redeliver`
  - **Operations:** `GET /health`, `GET /ready`, `GET /metrics`, `GET /dashboard`, `GET /dashboard/admin`
- **Webhooks:** Events (`payment.completed`, `payment.underpaid`, `payment.overpaid`, `payment.expired`), payload detail modes, and signature verification (`X-StellarGate-Signature`, `X-StellarGate-Timestamp`, `X-StellarGate-Event`) are documented in [`WEBHOOK_REFERENCE.md`](WEBHOOK_REFERENCE.md).
- **Dashboard:** Open `http://localhost:3000/dashboard` with a merchant API key (or `/dashboard/admin` with `ADMIN_PROVISIONING_SECRET`) for live filtering, SEP-7 QR payment invoices, CSV export, and webhook redelivery.

---

## Operations & Development

| Guide | Covers |
|---|---|
| [`DEPLOYMENT.md`](DEPLOYMENT.md) | Production Docker + Caddy setup, Oracle Cloud bootstrap (`deploy/setup-oracle.sh`), backups, and single-instance SQLite constraints |
| [`MIGRATIONS.md`](MIGRATIONS.md) | Idempotent `db::migrate` schema evolution in `src/db.rs` and `tests/schema_snapshot.sql` verification |
| [`SECURITY.md`](SECURITY.md) | Threat model, SSRF protection, secret redaction, audit log schema, and private vulnerability reporting |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Coding conventions, regression test policy, and dashboard dev workflow |
| [`CHANGELOG.md`](CHANGELOG.md) | Release history |

```bash
cargo test                                 # Unit + integration tests (in-memory SQLite + wiremock)
cargo fmt --all -- --check                 # Formatting check
cargo clippy --all-targets -- -D warnings  # Lint check
node scripts/check-dashboard-contrast.mjs  # WCAG 2.1 AA dashboard palette audit
```

---

## Origin & License

OrbitGate is a personalized fork of [StellarGate](https://github.com/StellarGateLabs/StellarGate) maintained by [@Topmatrixmor2014](https://github.com/Topmatrixmor2014), preserving all original git commits and contributor history.

Released under the [MIT License](LICENSE).
