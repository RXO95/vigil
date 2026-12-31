#!/usr/bin/env bash
# Builds the whole platform on this machine. Safe to run again.
#   TUNNEL_TOKEN=... ./scripts/bootstrap.sh     (leave the token out to stay local)
set -euo pipefail
cd "$(dirname "$0")/.."

for tool in docker k3d kubectl helm openssl; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. See docs/SETUP.md" >&2; exit 1; }
done

k3d cluster list vigil >/dev/null 2>&1 || k3d cluster create vigil --agents 0 --k3s-arg '--disable=traefik@server:0' --wait
k() { kubectl --context k3d-vigil "$@"; }

for ns in argocd monitoring cloudflared; do k create namespace "$ns" --dry-run=client -o yaml | k apply -f -; done

if ! k -n monitoring get secret grafana-admin >/dev/null 2>&1; then
  k -n monitoring create secret generic grafana-admin \
    --from-literal=admin-user=admin --from-literal=admin-password="$(openssl rand -hex 16)"
fi
if [[ -n "${TUNNEL_TOKEN:-}" ]]; then
  k -n cloudflared create secret generic tunnel --from-literal=token="$TUNNEL_TOKEN" --dry-run=client -o yaml | k apply -f -
else
  echo "TUNNEL_TOKEN is not set: the page will not be public, and the cloudflared app will show as unhealthy."
fi

helm upgrade --install argocd argo-cd --repo https://argoproj.github.io/argo-helm --version 10.21.2 \
  --kube-context k3d-vigil --namespace argocd --set dex.enabled=false --set notifications.enabled=false --wait --timeout 10m
k apply -f gitops/root.yaml
echo "Argo CD is installing the rest. Watch it with: kubectl --context k3d-vigil -n argocd get applications -w"
