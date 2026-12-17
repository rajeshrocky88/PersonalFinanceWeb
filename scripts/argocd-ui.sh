#!/usr/bin/env bash
set -euo pipefail

PASSWORD="$(kubectl --context kind-ledgerdrive -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d)"

echo "Argo CD UI: https://localhost:8443"
echo "Username:   admin"
echo "Password:   ${PASSWORD}"
echo ""
echo "Starting port-forward (Ctrl+C to stop)..."
kubectl --context kind-ledgerdrive -n argocd port-forward svc/argocd-server 8443:443
