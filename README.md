# Vigil

A status page for my live sites, on a platform that undoes its own bad releases.

Vigil watches [inrcade.in](https://inrcade.in) from a Kubernetes cluster on a free Oracle Cloud server. Every release goes to one pod in four first. Prometheus measures that pod for about two minutes, and if it returns errors or gets slow, the cluster puts the old version back without anyone touching it.

> **Status:** the platform is built and tested in CI. The public page at `status.inrcade.in` is not live yet.

CI proves the rollback on every change: it starts a real cluster, ships a good release that must be promoted, then a broken one that must be rolled back. See [`scripts/test-canary.sh`](scripts/test-canary.sh).

It also checks that INRcade's prices are still being updated, store by store. That matters because the site can load perfectly while its data goes stale: one bad game title once stopped every GOG price update for 59 days, and nothing looked wrong from outside.

## How it works

```mermaid
flowchart LR
  dev[git push] --> ci[GitHub Actions<br/>test, scan, sign]
  ci -->|image| ghcr[(GHCR)]
  ci -->|commits new tag| git[(Git)]
  subgraph oracle[Oracle Cloud: Kubernetes, built with Terraform]
    argo[Argo CD] --> roll[Argo Rollouts]
    roll -->|25% first| pods[Vigil pods]
    prom[Prometheus] -->|scrapes| pods
    prom -->|error rate, latency| roll
    tunnel[Cloudflare Tunnel] --> pods
  end
  git --> argo
  ghcr --> pods
  visitor[Visitor] --> tunnel
  pods -->|checks| sites[inrcade.in]
  subgraph aws[AWS, built with Terraform]
    lambda[Lambda, every 5 min] --> alarm[CloudWatch alarm] --> email[Email]
  end
  lambda -->|checks| tunnel
  lambda -->|checks| sites
```

| Folder | Contents |
|---|---|
| [`app/`](app) | The status service. Node.js with no third-party packages |
| [`deploy/vigil/`](deploy/vigil) | Kubernetes manifests, canary rule, alerts and dashboard |
| [`gitops/`](gitops) | What Argo CD installs, including monitoring and the tunnel |
| [`infra/oracle/`](infra/oracle) | Terraform for the server and its network |
| [`infra/aws/`](infra/aws) | Terraform for the outside watchdog |
| [`scripts/`](scripts) | Server setup, health check and the canary test |

To run it yourself, follow [docs/SETUP.md](docs/SETUP.md).

## Design decisions

**k3s on one free server, not managed Kubernetes.** Amazon's EKS charges by the hour even when idle, which is hard to justify for a status page. k3s is certified Kubernetes in a single program, and it fits Oracle's Always Free Arm server.

**The watchdog runs on a different cloud.** A server can't report its own failure, so a small AWS Lambda checks it from outside.

**No open web ports.** The server dials out to Cloudflare and visitors arrive through that tunnel. SSH is the only way in, from one address.

**The server script is tested, not just written.** CI runs the same file Oracle runs on first boot, on the same processor type, then installs the whole platform with it.

**The canary is judged on its own pods only.** Averaged over all four pods, a canary failing 15% of the time would look like about 4% and pass a 5% limit. Prometheus labels each pod with its version, and the rule reads only the new one.

**No data means no promotion.** If Prometheus is down or no requests arrive, the release fails.

**Synthetic traffic.** A small site may get no visitors in the two minutes that matter, so a small generator sends five requests a second. Request graphs are therefore mostly synthetic.

**Freshness is read from the prices, not the site's own timestamp.** INRcade's `updatedAt` marks when the update job ran, and it moves even if every store fails. Vigil finds the newest confirmed price for each store instead. Each store has its own limit, because each updates at a different pace.

**Readiness ignores the watched sites.** If INRcade goes down, Vigil must stay up to say so.

**Vigil's pods can't reach private addresses.** That includes the cloud's metadata service, a common target for stealing credentials. A network policy blocks them, and metrics use a separate port the tunnel can't reach.

## Known limits

- One machine means one point of failure. Four pods protect against a bad release, not a dead server.
- Alerts inside the cluster show in Prometheus but aren't sent anywhere yet. Only the AWS watchdog sends email.
- Images are signed, but the cluster doesn't yet refuse unsigned ones.
- After a rollback, Git still names the bad version. The fix is `git revert`.
