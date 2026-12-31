#!/usr/bin/env bash
# Waits for the platform to be healthy, then checks what a visitor and an
# on-call engineer rely on. Changes nothing.
set -euo pipefail

apps=(argo-rollouts monitoring vigil)
kubectl -n cloudflared get secret tunnel >/dev/null 2>&1 && apps+=(cloudflared)

state() { kubectl -n argocd get application "$1" -o jsonpath='{.status.sync.status} {.status.health.status}' 2>/dev/null || echo missing; }

end=$((SECONDS + 900))
for app in "${apps[@]}"; do
  until [[ $(state "$app") == "Synced Healthy" ]]; do
    if (( SECONDS >= end )); then
      echo "FAIL: $app is '$(state "$app")'" >&2
      kubectl -n argocd get applications >&2
      kubectl -n argocd get application "$app" -o jsonpath='{range .status.resources[*]}{.kind}/{.name} {.status} {.health.status}{"\n"}{end}{.status.conditions}{"\n"}{.status.operationState.message}{"\n"}' 2>/dev/null >&2 || true
      kubectl get pods -A >&2
      exit 1
    fi
    sleep 5
  done
  echo "ok   $app is synced and healthy"
done

service() { kubectl get --raw "/api/v1/namespaces/$1/services/$2/proxy$3"; }

service vigil vigil:80 /api/status | python3 -c '
import json, sys
s = json.load(sys.stdin)
print("ok   page answers: release", s["version"] + ", overall", s["status"])
for site in s["sites"]: print("       ", site["name"], site["status"], site.get("detail", ""))
for p in s["prices"]: print("       ", p["store"], "late" if p["late"] else "fresh")'

# Prometheus only evaluates rules every 30 seconds, so give it a few turns.
for attempt in {1..24}; do
  if service monitoring kps-prometheus:9090 '/api/v1/rules?type=alert' | python3 -c '
import json, sys
rules = [r for g in json.load(sys.stdin)["data"]["groups"] if g["name"] == "vigil" for r in g["rules"]]
if not rules or any(r["health"] != "ok" for r in rules):
    sys.exit(1)
for r in rules: print("ok   alert", r["name"], "is", r["state"])'; then break; fi
  (( attempt < 24 )) || { echo "FAIL: the Vigil alerts are missing or broken in Prometheus" >&2; exit 1; }
  sleep 5
done

if command -v free >/dev/null; then free -m | awk '/^Mem/ { print "ok   memory in use: " $3 " of " $2 " MB" }'; fi
echo "PASS"
