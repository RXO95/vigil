# Setup

Stage 1 gives you a working cluster. Stages 2 and 3 put it on the internet and watch it from AWS. Do them in order.

## Before you start

- A Mac with 16 GB of memory and 40 GB of free disk
- This repository on GitHub as `RXO95/vigil`, **public**, with the `release` workflow finished once
- The image made public too: GitHub profile → Packages → vigil → Package settings → Change visibility

Install the tools:

```bash
brew install colima docker k3d kubectl helm
```

Start the Linux machine that containers run in, and have it start at login:

```bash
colima start --cpu 4 --memory 8 --disk 40
```

```bash
brew services start colima
```

## 1. The cluster

```bash
./scripts/bootstrap.sh
```

This takes several minutes. It is done when every app except `cloudflared` is `Synced` and `Healthy`:

```bash
kubectl -n argocd get applications
```

Open the page at http://localhost:8080:

```bash
kubectl -n vigil port-forward svc/vigil 8080:80
```

Open Grafana at http://localhost:3000, user `admin`, dashboard "Vigil":

```bash
kubectl -n monitoring port-forward svc/kps-grafana 3000:80
```

Print its password:

```bash
kubectl -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d
```

## 2. The public address

1. In the Cloudflare dashboard, create a tunnel named `vigil` and copy its token. Skip the install command it shows.
2. Add a public hostname to the tunnel: `status.inrcade.in`, type HTTP, URL `vigil.vigil.svc:80`.
3. Run the setup again with the token:

```bash
read -rs TUNNEL_TOKEN && export TUNNEL_TOKEN && ./scripts/bootstrap.sh
```

Paste the token and press Return. It stays off the screen and out of your shell history.

## 3. The AWS watchdog

Do this only after `status.inrcade.in` works, or it will alert straight away. It is sized to stay within AWS's free allowances and sets a $1 budget alert. Check the current [free tier terms](https://aws.amazon.com/free/) for your account.

```bash
brew install awscli hashicorp/tap/terraform
```

Sign in to AWS with `aws configure sso` or `aws configure`, not as the root user. Copy `infra/aws/example.tfvars` to `infra/aws/terraform.tfvars` and put your email in it. Then, from `infra/aws`:

```bash
terraform init
```

```bash
terraform apply
```

Click the link in the email AWS sends, or no alerts will arrive. To remove everything, run `terraform destroy`.

## The demo

1. Open the Vigil dashboard in Grafana.
2. In `deploy/vigil/rollout.yaml`, set `FAULT_RATE` to `"0.5"`, commit and push to `main`.
3. Within about three minutes Argo CD picks it up. One new pod appears and its error rate climbs to about 50%.
4. About a minute and a half later the new pod is removed. The page never went fully down.
5. Run `git revert HEAD` and push, so Git matches the cluster again.

Record this. It is the best 60 seconds of the project.
