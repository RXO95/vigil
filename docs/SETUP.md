# Setup

Stage 1 builds the server, stage 2 puts the page on the internet, and stage 3 watches it from AWS. Do them in order.

## 1. The server, on Oracle Cloud

Everything here fits Oracle's [Always Free allowance](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm). A free account can't be charged unless you upgrade it.

**Create the account.** Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). Choose the home region carefully: free servers work only there, and you can't change it later.

**On your own computer,** make an SSH key. Set a passphrase when it asks:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/vigil
```

Print the public half, which is safe to share:

```bash
cat ~/.ssh/vigil.pub
```

Print your internet address:

```bash
curl -4 https://checkip.amazonaws.com
```

**In the Oracle console,** open Cloud Shell (the terminal icon at the top right). It has Terraform and is already signed in as you, so there are no keys to create.

```bash
git clone https://github.com/RXO95/vigil && cd vigil/infra/oracle
```

```bash
cp example.tfvars terraform.tfvars && nano terraform.tfvars
```

Fill in your public key and address, then save with Ctrl+O, Return, Ctrl+X.

```bash
export TF_VAR_tenancy_ocid=$OCI_TENANCY TF_VAR_region=$OCI_REGION
```

```bash
terraform init && terraform apply
```

Read the plan and type `yes`. It creates 6 things and prints an `ssh` command.

If you see **out of host capacity**, Oracle has no free servers right now. Run `terraform apply -var availability_domain=2`, or 3, or try again later. What was already created is kept.

**On your own computer,** run the `ssh` command it printed. On the server, wait for the first boot to finish. It should end with `status: done`:

```bash
cloud-init status --wait
```

```bash
cd ~/vigil && ./scripts/bootstrap.sh
```

```bash
./scripts/check.sh
```

This takes several minutes and ends with `PASS`.

## 2. The public address

1. In the Cloudflare dashboard, create a tunnel named `vigil` and copy its token. Skip the install command it shows.
2. Add a public hostname to the tunnel: `status.inrcade.in`, type HTTP, URL `vigil.vigil.svc:80`.
3. On the server, run this, paste the token and press Return. It stays off the screen and out of the shell history:

```bash
read -rs TUNNEL_TOKEN && export TUNNEL_TOKEN && ./scripts/bootstrap.sh
```

```bash
./scripts/check.sh
```

`cloudflared` should now be healthy too, and https://status.inrcade.in should open.

## 3. The AWS watchdog

Do this only after `status.inrcade.in` works, or it will alert straight away. It is sized to stay within AWS's free allowances and sets a $1 budget alert. Check the current [free tier terms](https://aws.amazon.com/free/) for your account.

```bash
brew install awscli hashicorp/tap/terraform
```

Sign in to AWS with `aws configure sso` or `aws configure`, not as the root user. Copy `infra/aws/example.tfvars` to `infra/aws/terraform.tfvars` and put your email in it. Then, from `infra/aws`:

```bash
terraform init && terraform apply
```

Click the link in the email AWS sends, or no alerts will arrive.

## Everyday use

**Grafana.** On your own computer, with the server's address in place of `SERVER`, run this and open http://localhost:3000. The user is `admin` and the dashboard is "Vigil".

```bash
ssh -i ~/.ssh/vigil -L 3000:localhost:3000 ubuntu@SERVER kubectl -n monitoring port-forward svc/kps-grafana 3000:80
```

Print the password, on the server:

```bash
kubectl -n monitoring get secret grafana-admin -o jsonpath='{.data.admin-password}' | base64 -d; echo
```

**SSH stopped working?** Your internet address probably changed. In Cloud Shell, update `my_ip` in `terraform.tfvars`, repeat the `export` line, and run `terraform apply`.

**Keep `terraform.tfstate`.** It lives in Cloud Shell, and Terraform needs it to change or remove the server. Oracle deletes Cloud Shell files after a long period without use, so download a copy.

**Remove everything** with `terraform destroy` in Cloud Shell. This deletes the server and its data for good.

## The demo

1. Open the Vigil dashboard in Grafana.
2. In `deploy/vigil/rollout.yaml`, set `FAULT_RATE` to `"0.5"`, commit and push to `main`.
3. Within about three minutes Argo CD picks it up. One new pod appears and its error rate climbs to about 50%.
4. About a minute and a half later the new pod is removed. The page never went fully down.
5. Run `git revert HEAD` and push, so Git matches the cluster again.

Record this. It is the best 60 seconds of the project.

## Running it on a Mac instead

This needs 16 GB of memory and 40 GB of free disk.

```bash
brew install colima docker k3d kubectl && colima start --cpu 4 --memory 8 --disk 40
```

```bash
./scripts/bootstrap.sh --local && ./scripts/check.sh
```
