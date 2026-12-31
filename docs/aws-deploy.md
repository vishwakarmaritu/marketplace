# AWS Deployment Guide (EC2 + Docker Compose + Caddy + Auto-Redeploy)

This deploys **BAZAAR** with automatic HTTPS, native WebSocket proxying (`/api/ws/notifications`), private internal DB/API networking, and **automatic redeploy on every push to `main`** via GitHub Actions → Amazon ECR → AWS SSM (no SSH keys or open port 22 needed).

> **Estimated cost:** ~\$10–20/month on `t3.small` (or lower on free-tier eligible `t3.micro` with 2 GB swap).

---

## 0. Domain (Required for Secure Auth Cookies)

Because `APP_ENV=production` enforces `COOKIE_SECURE=true`, browsers will **not** send login cookies over plain `http://<IP>`. Point a domain or free subdomain (e.g. from [duckdns.org](https://www.duckdns.org/), Cloudflare, or Route 53) to your EC2 Elastic IP later in Step 3.

---

## 1. Create Two Amazon ECR Repositories

In **AWS Console → Elastic Container Registry → Repositories → Create repository** (in your chosen region, e.g. `us-east-1`):

1. `bazaar-backend` (Private, default settings)
2. `bazaar-frontend` (Private, default settings)

Note your AWS Account ID (`123456789012`) and region (`us-east-1`).

---

## 2. Create the EC2 IAM Role & Launch EC2

### 2a. IAM Role for EC2 (`bazaar-ec2-role`)
**IAM → Roles → Create role → AWS service → EC2**, attach:
- `AmazonSSMManagedInstanceCore`
- `AmazonEC2ContainerRegistryReadOnly`

### 2b. Launch Instance
- **AMI:** Ubuntu Server 24.04 LTS (`x86_64` → matches `linux/amd64` default in CI)
- **Instance type:** `t3.small` recommended (2 vCPU, 2 GB RAM). If using `t3.micro` (1 GB RAM), add 2 GB swap in Step 3.
- **Storage:** 20 GB gp3
- **IAM instance profile:** `bazaar-ec2-role`
- **Security group inbound rules:**
  - `HTTP` (TCP `80`) from `0.0.0.0/0`
  - `HTTPS` (TCP `443`) from `0.0.0.0/0`
  - `UDP` `443` from `0.0.0.0/0` (optional, HTTP/3)
  - *(No need to open port `22`, `3000`, `5432`, or `8080`!)*
- Allocate an **Elastic IP** and associate it with this instance, then point your domain's `A` record to that IP.

---

## 3. Bootstrap the EC2 Host (One Time)

Open **EC2 → Select instance → Connect → Session Manager** (or EC2 Instance Connect) and run:

```bash
# Optional if using t3.micro (1 GB RAM): add 2 GB swap
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Install Docker Engine + Compose v2 + AWS CLI v2
sudo apt-get update
sudo apt-get install -y ca-certificates curl unzip
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o /tmp/awscliv2.zip
unzip -q /tmp/awscliv2.zip -d /tmp && sudo /tmp/aws/install && rm -rf /tmp/aws /tmp/awscliv2.zip

# Create app directory and .env (replace placeholders with real values!)
sudo mkdir -p /opt/bazaar/deploy
sudo tee /opt/bazaar/.env > /dev/null <<'EOF'
BACKEND_IMAGE=<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com/bazaar-backend:latest
FRONTEND_IMAGE=<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com/bazaar-frontend:latest

SITE_ADDRESS=<YOUR_DOMAIN>
FRONTEND_ORIGIN=https://<YOUR_DOMAIN>

POSTGRES_USER=postgres
POSTGRES_PASSWORD=<STRONG_DB_PASSWORD>
POSTGRES_DB=marketplace
DATABASE_URL=postgres://postgres:<STRONG_DB_PASSWORD>@postgres:5432/marketplace?sslmode=disable
REQUIRE_DB_SSL=false

JWT_SECRET=<OUTPUT_OF_openssl_rand_-hex_32>
APP_ENV=production
COOKIE_SECURE=true
TRUSTED_PROXY_HEADER=X-Forwarded-For
TRUSTED_PROXIES=127.0.0.1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16

AI_PROVIDER=auto
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini
OPENAI_BASE_URL=https://api.openai.com/v1
EOF
sudo chmod 600 /opt/bazaar/.env
```

*(Tip: generate strong passwords/secrets with `openssl rand -hex 24` and `openssl rand -hex 32`. Avoid `@`, `:`, `/`, `#`, or `?` in `POSTGRES_PASSWORD` since it goes inside `DATABASE_URL`.)*

---

## 4. Configure GitHub Actions OIDC Role (No Static AWS Keys)

1. In **IAM → Identity providers → Add provider**:
   - **Type:** OpenID Connect
   - **Provider URL:** `https://token.actions.githubusercontent.com`
   - **Audience:** `sts.amazonaws.com`
2. In **IAM → Roles → Create role → Custom trust policy**:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": {
           "Federated": "arn:aws:iam::<ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
         },
         "Action": "sts:AssumeRoleWithWebIdentity",
         "Condition": {
           "StringEquals": {
             "token.actions.githubusercontent.com:aud": "sts.amazonaws.com"
           },
           "StringLike": {
             "token.actions.githubusercontent.com:sub": "repo:vishwakarmaritu/marketplace:*"
           }
         }
       }
     ]
   }
   ```
   *(Tighten `:sub` to `repo:vishwakarmaritu/marketplace:environment:production` since the `deploy` job uses `environment: production`!)*
3. Attach an inline permissions policy to that role (`bazaar-github-deploy-policy`):
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": "ecr:GetAuthorizationToken",
         "Resource": "*"
       },
       {
         "Effect": "Allow",
         "Action": [
           "ecr:BatchCheckLayerAvailability",
           "ecr:CompleteLayerUpload",
           "ecr:InitiateLayerUpload",
           "ecr:PutImage",
           "ecr:UploadLayerPart"
         ],
         "Resource": [
           "arn:aws:ecr:<REGION>:<ACCOUNT_ID>:repository/bazaar-backend",
           "arn:aws:ecr:<REGION>:<ACCOUNT_ID>:repository/bazaar-frontend"
         ]
       },
       {
         "Effect": "Allow",
         "Action": "ssm:SendCommand",
         "Resource": [
           "arn:aws:ec2:<REGION>:<ACCOUNT_ID>:instance/<INSTANCE_ID>",
           "arn:aws:ssm:<REGION>::document/AWS-RunShellScript"
         ]
       },
       {
         "Effect": "Allow",
         "Action": "ssm:GetCommandInvocation",
         "Resource": "*"
       }
     ]
   }
   ```

---

## 5. Set GitHub Secrets & Variables

In **GitHub repo → Settings → Secrets and variables → Actions**:

**Secrets:**
- `AWS_ROLE_ARN` = ARN of `bazaar-github-deploy-role`
- `EC2_INSTANCE_ID` = `i-0123456789abcdef0`

**Variables:**
- `AWS_REGION` = e.g. `us-east-1`
- `AWS_DEPLOY_ENABLED` = `true`
- *(Optional)* `ECR_BACKEND_REPO` (defaults to `bazaar-backend`), `ECR_FRONTEND_REPO` (defaults to `bazaar-frontend`), `DOCKER_PLATFORM` (defaults to `linux/amd64`; set `linux/arm64` if using a Graviton `t4g` instance).

---

## 6. First Deploy, Seed Accounts & Verify

1. Push your commit to `main` (or trigger **Actions → CI → Run workflow**).
2. Watch all jobs pass: `backend` → `frontend` → `docker` → **`deploy`**.
   * From now on, every push to `main` automatically rebuilds, pushes to ECR, rolls out on EC2, and checks `/api/readyz`.
3. Provision admin, operations, and demo catalog via **SSM Session Manager**:
   ```bash
   cd /opt/bazaar
   docker compose --env-file .env -f docker-compose.prod.yml exec -e SEED_PASSWORD="YourStrongPassword123!" backend /app/seed -role admin -name "Site Admin" -email "admin@yourdomain.com"
   docker compose --env-file .env -f docker-compose.prod.yml exec -e SEED_PASSWORD="YourStrongPassword123!" backend /app/seed -role operations -name "Ops Lead" -email "ops@yourdomain.com"
   docker compose --env-file .env -f docker-compose.prod.yml exec -e SEED_PASSWORD="YourStrongPassword123!" backend /app/seed-demo
   ```
4. Verify in your browser:
   - `https://<YOUR_DOMAIN>` loads the catalog with a valid TLS lock
   - `https://<YOUR_DOMAIN>/api/readyz` returns `{"database":"up","status":"ready"}`
   - Sign in → open Notification Bell → confirms **`Live`** WebSocket connection

---

## Optional: Switching to AWS RDS PostgreSQL Later

1. Create an **RDS PostgreSQL 16** instance in the same VPC (allow TCP `5432` from the EC2 security group only).
2. In `/opt/bazaar/.env`, set:
   ```env
   DATABASE_URL=postgres://<USER>:<PASS>@<RDS_ENDPOINT>:5432/marketplace?sslmode=require
   REQUIRE_DB_SSL=true
   ```
3. Remove the `postgres` service and `backend.depends_on.postgres` block from `docker-compose.prod.yml`, then push to `main`.

## Backups & Rollback

- **Nightly DB backup** (add to EC2 `crontab -e`):
  ```cron
  0 3 * * * cd /opt/bazaar && docker compose --env-file .env -f docker-compose.prod.yml exec -T postgres pg_dump -U postgres marketplace | gzip > /opt/bazaar/backup-$(date +\%F).sql.gz && find /opt/bazaar -name 'backup-*.sql.gz' -mtime +7 -delete
  ```
- **Manual rollback** (every image is tagged with the git commit SHA):
  Edit `BACKEND_IMAGE` / `FRONTEND_IMAGE` in `/opt/bazaar/.env` to the previous SHA and run:
  ```bash
  cd /opt/bazaar && docker compose --env-file .env -f docker-compose.prod.yml up -d
  ```
