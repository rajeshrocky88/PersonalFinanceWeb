#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

CLIENT_ID="${VITE_GOOGLE_CLIENT_ID:-}"
if [ -z "$CLIENT_ID" ] && [ -f .env ]; then
  RAW_LINE="$(grep -E '^VITE_GOOGLE_CLIENT_ID=' .env | head -n 1 || true)"
  if [ -n "$RAW_LINE" ]; then
    CLIENT_ID="${RAW_LINE#VITE_GOOGLE_CLIENT_ID=}"
    CLIENT_ID="${CLIENT_ID%\"}"
    CLIENT_ID="${CLIENT_ID#\"}"
    CLIENT_ID="${CLIENT_ID%\'}"
    CLIENT_ID="${CLIENT_ID#\'}"
  fi
fi

if ! kind get clusters 2>/dev/null | grep -qx "ledgerdrive"; then
  echo "Creating kind cluster 'ledgerdrive'..."
  kind create cluster --name ledgerdrive --config k8s/kind-config.yaml
fi

IMAGE_TAG="ghcr.io/rajeshrocky88/personalfinanceweb:local-$(date +%Y%m%d%H%M%S)"

echo "Building Docker image ${IMAGE_TAG}..."
docker build --build-arg "VITE_GOOGLE_CLIENT_ID=${CLIENT_ID}" -t "${IMAGE_TAG}" .

echo "Loading image into kind cluster 'ledgerdrive'..."
kind load docker-image "${IMAGE_TAG}" --name ledgerdrive

echo "Applying Kubernetes manifests..."
kubectl --context kind-ledgerdrive apply -k k8s/

echo "Updating deployment image to ${IMAGE_TAG}..."
kubectl --context kind-ledgerdrive -n ledgerdrive set image deployment/ledgerdrive "ledgerdrive=${IMAGE_TAG}"

echo "Waiting for rollout..."
kubectl --context kind-ledgerdrive -n ledgerdrive rollout status deployment/ledgerdrive --timeout=120s

echo "Cleaning up older local images..."
while IFS= read -r old_img; do
  if [ -n "$old_img" ] && [ "$old_img" != "$IMAGE_TAG" ]; then
    docker rmi "$old_img" >/dev/null 2>&1 || true
  fi
done < <(docker images --format '{{.Repository}}:{{.Tag}}' 'ghcr.io/rajeshrocky88/personalfinanceweb' | grep ':local-' || true)
docker exec ledgerdrive-control-plane crictl rmi --prune >/dev/null 2>&1 || true

echo "Deployed! Access LedgerDrive at http://localhost:8080"
