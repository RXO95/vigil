#!/usr/bin/env bash
# Turns a new Ubuntu server into a one-node Kubernetes cluster. Oracle Cloud
# runs it as root on first boot, and CI runs the same file. Safe to run again.
set -euo pipefail

version=v1.37.4+k3s1
login=${SUDO_USER:-ubuntu}

# Oracle's Ubuntu images reject all traffic except SSH, which also blocks pods
# from reaching each other. Oracle's own firewall (infra/oracle) still guards
# the server. Only these two rules go: the others protect the boot disk.
for chain in INPUT FORWARD; do
  while iptables -C "$chain" -j REJECT --reject-with icmp-host-prohibited 2>/dev/null; do
    iptables -D "$chain" -j REJECT --reject-with icmp-host-prohibited
  done
done
if [[ -f /etc/iptables/rules.v4 ]]; then
  sed -i '/-j REJECT --reject-with icmp-host-prohibited/d' /etc/iptables/rules.v4
fi

mkdir -p /etc/rancher/k3s
cat > /etc/rancher/k3s/config.yaml <<EOF
secrets-encryption: true
# Visitors come through the Cloudflare Tunnel, so nothing needs to listen on
# the server's own address.
disable: [traefik, servicelb]
# Lets the login user run kubectl without sudo.
write-kubeconfig-mode: "0640"
write-kubeconfig-group: "$(id -gn "$login")"
EOF

# The installer comes from the same pinned release and verifies the download.
curl -fsSL --retry 5 --retry-all-errors "https://raw.githubusercontent.com/k3s-io/k3s/${version/+/%2B}/install.sh" -o /tmp/k3s-install.sh
INSTALL_K3S_VERSION=$version sh /tmp/k3s-install.sh
rm /tmp/k3s-install.sh

# The service reports started before the cluster can be used.
tries=0
until k3s kubectl wait node --all --for=condition=Ready --timeout=5s && k3s kubectl get crd helmcharts.helm.cattle.io; do
  (( ++tries < 60 )) || { echo "k3s did not become ready. Look at: journalctl -u k3s" >&2; exit 1; }
  sleep 2
done

home=$(getent passwd "$login" | cut -d: -f6)
# So any kubectl finds the cluster, not only the one that comes with k3s.
if [[ ! -e $home/.kube/config ]]; then
  sudo -u "$login" mkdir -p "$home/.kube"
  sudo -u "$login" ln -s /etc/rancher/k3s/k3s.yaml "$home/.kube/config"
fi
if [[ ! -d $home/vigil ]]; then
  sudo -u "$login" git clone -q https://github.com/RXO95/vigil "$home/vigil"
fi
echo "Server ready"
