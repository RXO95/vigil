#!/usr/bin/env bash
# Installs the platform on a k3s cluster. Safe to run again.
#   ./scripts/bootstrap.sh            on the server
#   ./scripts/bootstrap.sh --local    on a laptop, in Docker
# Set TUNNEL_TOKEN to make the page public.
set -euo pipefail
cd "$(dirname "$0")/.."

need() { for tool in "$@"; do command -v "$tool" >/dev/null || { echo "Missing $tool. See docs/SETUP.md" >&2; exit 1; }; done; }

need kubectl openssl
if [[ ${1:-} == --local ]]; then
  need docker k3d
  k3d cluster list vigil >/dev/null 2>&1 || k3d cluster create vigil --k3s-arg '--disable=traefik@server:0' --wait
  context=k3d-vigil
else
  context=$(kubectl config current-context)
fi
k() { kubectl --context "$context" "$@"; }

k get crd helmcharts.helm.cattle.io >/dev/null 2>&1 || { echo "'$context' is not a k3s cluster, so nothing was changed" >&2; exit 1; }

for ns in argocd monitoring cloudflared; do k create namespace "$ns" --dry-run=client -o yaml | k apply -f -; done

if ! k -n monitoring get secret grafana-admin >/dev/null 2>&1; then
  k -n monitoring create secret generic grafana-admin \
    --from-literal=admin-user=admin --from-literal=admin-password="$(openssl rand -hex 16)"
fi
if [[ -n ${TUNNEL_TOKEN:-} ]]; then
  # Through a pipe, so the token never appears in the process list.
  printf %s "$TUNNEL_TOKEN" | k -n cloudflared create secret generic tunnel --from-file=token=/dev/stdin --dry-run=client -o yaml | k apply -f -
elif ! k -n cloudflared get secret tunnel >/dev/null 2>&1; then
  echo "TUNNEL_TOKEN is not set: the page will not be public yet, and cloudflared will show as unhealthy."
fi

k apply -f gitops/argocd.yaml
echo "Installing Argo CD"
tries=0
until k get crd applications.argoproj.io >/dev/null 2>&1 && k -n argocd wait deploy --all --for=condition=Available --timeout=10s >/dev/null 2>&1; do
  (( ++tries < 60 )) || { echo "Argo CD did not start. Look at: kubectl -n kube-system logs job/helm-install-argocd" >&2; exit 1; }
  sleep 5
done
k apply -f gitops/root.yaml
echo "Argo CD is installing the rest. Check it with: ./scripts/check.sh"
