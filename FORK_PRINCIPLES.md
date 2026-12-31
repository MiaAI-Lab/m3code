# M3 Code Fork Principles

M3 Code is an independent, privacy-first, local-first fork of `pingdotgg/t3code`.
Every upstream sync and PR must preserve these non-negotiable principles:

## 1. Zero telemetry, analytics, or identity collection
- Never reintroduce PostHog, Sentry, Axiom, OpenTelemetry/OTLP (`@opentelemetry/*`, `@effect/opentelemetry`), Clerk (`@clerk/*`), `ingest.t3.codes`, install IDs, `distinct_id`, or client fingerprinting.
- Keep upstream agent-feedback reporting removed.
- Empty compile-time stubs (zero SDK dependencies, no runtime toggle) are acceptable only where needed to preserve wire compatibility with the official T3 Code mobile app (such as the inert `observability` config shape).

## 2. Fork-owned release and install URLs
- Never download binaries or install scripts from `pingdotgg/t3code` or `t3.codes/install.*`.
- `CLI_RELEASE_REPOSITORY` in `packages/shared/src/cliRelease.ts`, `scripts/install.sh`, `scripts/install.ps1`, and all CLI/SSH/web install commands must point to `MiaAI-Lab/m3code`.

## 3. Local-first defaults and fork features
- Preserve local-only text generation defaults and local-first provider ordering.
- Preserve all fork-only features listed in `scripts/fork-protected.txt`, including the local `InferenceGateway`, OMP and NoName providers, encrypted remote control (E2EE & private-transports-only), and the grouped sidebar / Tech Moca appearance.
- Keep the WebSocket/config wire protocol additive-only so the official T3 Code iOS app keeps working against M3 Code servers.

## 4. Safe upstream syncing
- Upstream syncs must land through a Pull Request (`sync/upstream` → `main`), never by pushing directly to `main`.
- Any upstream changes under `.github/workflows/**` must be explicitly flagged and reviewed before merging so upstream workflows never run under fork secrets.
- Intentionally skipped upstream commits are recorded in `scripts/upstream-skips.txt`.
- Database migrations added by the fork stay separated/renumbered cleanly without breaking existing `statev2.sqlite` databases.
