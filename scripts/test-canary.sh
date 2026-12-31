#!/usr/bin/env bash
# Proves the main claim: a good release is promoted, a bad one is undone.
# It edits the live Rollout, so it runs only on a throwaway kind cluster.
set -euo pipefail

context=$(kubectl config current-context)
[[ $context == kind-* ]] || { echo "Refusing to run on '$context': this test needs a kind cluster" >&2; exit 1; }

k() { kubectl -n vigil "$@"; }
field() { k get rollout vigil -o jsonpath="{.status.$1}"; }
# grep, not a fixed index, so the test survives a reordered env list.
fault_index() { k get rollout vigil -o jsonpath='{range .spec.template.spec.containers[0].env[*]}{.name}{"\n"}{end}' | grep -n '^FAULT_RATE$' | cut -d: -f1; }

release() { # release <name> <fault rate>
  local i=$(( $(fault_index) - 1 ))
  k patch rollout vigil --type json -p "[
    {\"op\":\"add\",\"path\":\"/spec/template/metadata/annotations\",\"value\":{\"release\":\"$1\"}},
    {\"op\":\"replace\",\"path\":\"/spec/template/spec/containers/0/env/$i/value\",\"value\":\"$2\"}]" >/dev/null
}

wait_for() { # wait_for <phase> <seconds>
  local end=$((SECONDS + $2))
  while (( SECONDS < end )); do
    [[ $(field phase) == "$1" ]] && return 0
    sleep 3
  done
  echo "Timed out waiting for $1. Current state:" >&2
  k get rollout,analysisrun,pods >&2
  k get analysisrun -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.status.phase}{" "}{.status.message}{"\n"}{end}' >&2
  exit 1
}

wait_for_new_version() { # the controller needs a moment to notice the change
  local end=$((SECONDS + 60))
  while [[ $(field currentPodHash) == "$1" ]]; do
    (( SECONDS < end )) || { echo "The controller never picked up the release" >&2; exit 1; }
    sleep 1
  done
}

wait_for Healthy 180
first=$(field stableRS)

echo "1. Releasing a good version"
release good 0
wait_for_new_version "$first"
wait_for Healthy 360
good=$(field stableRS)
[[ $good != "$first" ]] || { echo "FAIL: the good version was not promoted" >&2; exit 1; }
echo "   promoted: $first -> $good"

echo "2. Releasing a version where half of all requests fail"
started=$SECONDS
release bad 0.5
wait_for_new_version "$good"
wait_for Degraded 360
[[ $(field abort) == true ]] || { echo "FAIL: the release was not aborted" >&2; exit 1; }
[[ $(field stableRS) == "$good" ]] || { echo "FAIL: the bad version became stable" >&2; exit 1; }
echo "   rolled back in $((SECONDS - started)) seconds, still serving $good"
k get analysisrun -o custom-columns=RUN:.metadata.name,RESULT:.status.phase,REASON:.status.message
echo "PASS"
