#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

read_env_var() {
  local key="$1"
  local val="${!key:-}"
  if [ -z "$val" ] && [ -f .env ]; then
    local raw
    raw="$(grep -E "^${key}=" .env | head -n 1 || true)"
    if [ -n "$raw" ]; then
      val="${raw#${key}=}"
      val="${val%\"}"
      val="${val#\"}"
      val="${val%\'}"
      val="${val#\'}"
    fi
  fi
  printf '%s' "$val"
}

CLIENT_ID="$(read_env_var VITE_GOOGLE_CLIENT_ID)"
CLIENT_SECRET="$(read_env_var GOOGLE_CLIENT_SECRET)"
COOKIE_SECRET="$(read_env_var COOKIE_SECRET)"
GEMINI_API_KEY="$(read_env_var GEMINI_API_KEY)"
GEMINI_MODEL="$(read_env_var GEMINI_MODEL)"

if [ -z "$CLIENT_ID" ]; then
  echo "Error: VITE_GOOGLE_CLIENT_ID is missing in .env"
  exit 1
fi

if [ -z "$CLIENT_SECRET" ]; then
  echo "Error: GOOGLE_CLIENT_SECRET is missing in .env"
  echo "Add GOOGLE_CLIENT_SECRET=GOCSPX-... from Google Cloud Console -> Credentials to .env, then re-run this script."
  exit 1
fi

if [ -z "$COOKIE_SECRET" ]; then
  EXISTING_B64="$(kubectl --context kind-ledgerdrive -n ledgerdrive get secret ledgerdrive-oauth -o jsonpath='{.data.COOKIE_SECRET}' 2>/dev/null || true)"
  if [ -n "$EXISTING_B64" ]; then
    COOKIE_SECRET="$(printf '%s' "$EXISTING_B64" | base64 -d)"
  else
    COOKIE_SECRET="$(openssl rand -hex 32)"
  fi
fi

if [ -z "$GEMINI_API_KEY" ]; then
  EXISTING_GEMINI_B64="$(kubectl --context kind-ledgerdrive -n ledgerdrive get secret ledgerdrive-oauth -o jsonpath='{.data.GEMINI_API_KEY}' 2>/dev/null || true)"
  if [ -n "$EXISTING_GEMINI_B64" ]; then
    GEMINI_API_KEY="$(printf '%s' "$EXISTING_GEMINI_B64" | base64 -d)"
  fi
fi

if [ -z "$GEMINI_MODEL" ]; then
  EXISTING_MODEL_B64="$(kubectl --context kind-ledgerdrive -n ledgerdrive get secret ledgerdrive-oauth -o jsonpath='{.data.GEMINI_MODEL}' 2>/dev/null || true)"
  if [ -n "$EXISTING_MODEL_B64" ]; then
    GEMINI_MODEL="$(printf '%s' "$EXISTING_MODEL_B64" | base64 -d)"
  fi
fi

SECRET_ARGS=(
  --from-literal=GOOGLE_CLIENT_ID="$CLIENT_ID"
  --from-literal=GOOGLE_CLIENT_SECRET="$CLIENT_SECRET"
  --from-literal=COOKIE_SECRET="$COOKIE_SECRET"
)

if [ -n "$GEMINI_API_KEY" ]; then
  SECRET_ARGS+=(--from-literal=GEMINI_API_KEY="$GEMINI_API_KEY")
fi
if [ -n "$GEMINI_MODEL" ]; then
  SECRET_ARGS+=(--from-literal=GEMINI_MODEL="$GEMINI_MODEL")
fi

kubectl --context kind-ledgerdrive -n ledgerdrive create secret generic ledgerdrive-oauth \
  "${SECRET_ARGS[@]}" \
  --dry-run=client -o yaml | kubectl --context kind-ledgerdrive apply -f -

echo "Restarting ledgerdrive deployment to pick up OAuth secret..."
kubectl --context kind-ledgerdrive -n ledgerdrive rollout restart deployment/ledgerdrive
kubectl --context kind-ledgerdrive -n ledgerdrive rollout status deployment/ledgerdrive --timeout=120s

echo "Done! Offline Google Drive refresh is configured on http://localhost:8080"
