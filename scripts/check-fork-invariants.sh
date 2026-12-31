#!/usr/bin/env bash
# Checks that what this fork added is still there and what it removed has not come back.
# Run after merging upstream. Edit the lists below when the fork changes.
set -u
cd "$(git rev-parse --show-toplevel)"
bad=0

# Fork-only paths that must keep existing.
required=(
  FORK_PRINCIPLES.md
  MIA_CHANGELOG.md
  packages/provider-omp
  packages/provider-noname
  apps/server/src/inference
  apps/server/src/inference/InferenceGateway.ts
  scripts/upstream-skips.txt
)
for p in "${required[@]}"; do
  if [ -z "$(git ls-files -- "$p")" ]; then echo "Missing fork path: $p"; bad=1; fi
done

# Telemetry removed by this fork must not return.
pkgs='@clerk/|@sentry/|posthog|@opentelemetry/|@effect/opentelemetry'
hits=$(git ls-files -- 'package.json' '**/package.json' 'pnpm-workspace.yaml' ':!:.repos/**' | xargs grep -nE "\"?($pkgs)" 2>/dev/null)
if [ -n "$hits" ]; then echo "Telemetry dependencies present:"; echo "$hits"; bad=1; fi
files=$(git ls-files -- 'packages/shared/src/observability.ts' 'packages/shared/src/otelEnvironment.ts' 'packages/shared/src/telemetryId.ts')
if [ -n "$files" ]; then echo "Telemetry modules present:"; echo "$files"; bad=1; fi

# Telemetry ingest endpoints must not return in runtime code.
ingest_hits=$(git ls-files -- 'apps/server/**' 'apps/web/**' 'apps/desktop/**' 'apps/mobile/**' 'packages/**' | xargs grep -nE 'ingest\.t3\.codes' 2>/dev/null)
if [ -n "$ingest_hits" ]; then echo "Upstream telemetry endpoint present:"; echo "$ingest_hits"; bad=1; fi

# Runtime downloads must not come from upstream's releases: they share version numbers with this
# fork, so `t3 service install` / `t3 update` would silently install upstream T3 Code.
if ! grep -qE '^const CLI_RELEASE_REPOSITORY = "MiaAI-Lab/m3code";' packages/shared/src/cliRelease.ts; then
  echo "packages/shared/src/cliRelease.ts: CLI_RELEASE_REPOSITORY must be MiaAI-Lab/m3code"; bad=1
fi

# Install scripts and runtime install hints must point at this fork, not upstream t3.codes.
if ! grep -qE '^repo="MiaAI-Lab/m3code"$' scripts/install.sh; then
  echo "scripts/install.sh: repo must be MiaAI-Lab/m3code"; bad=1
fi
if ! grep -qE '^\$repo = "MiaAI-Lab/m3code"$' scripts/install.ps1; then
  echo "scripts/install.ps1: \$repo must be MiaAI-Lab/m3code"; bad=1
fi
install_hits=$(git ls-files -- 'apps/server/**' 'apps/web/**' 'apps/desktop/**' 'apps/mobile/**' 'packages/**' 'scripts/install.sh' 'scripts/install.ps1' | xargs grep -nE 't3\.codes/install\.(sh|ps1)' 2>/dev/null)
if [ -n "$install_hits" ]; then echo "Upstream install script URL present:"; echo "$install_hits"; bad=1; fi

exit $bad
