# VPS Provisioning & Hardening Guide (`VPS_DEPLOYMENT_GUIDE.md`)

**Scope:** Preparing a clean Ubuntu LTS Linux VPS for running Smart Fleet Platform (`docker-compose.prod.yml`) securely, either under Coolify ([COOLIFY_SETUP.md](./COOLIFY_SETUP.md)) or standalone Docker Compose + TLS reverse proxy.

---

## 1. Minimum & Recommended VPS Sizing

| Resource | Staging / Pilot Minimum | Production Recommended | Notes |
|---|---|---|---|
| **OS** | Ubuntu 22.04 LTS / 24.04 LTS (64-bit x86_64/arm64) | Ubuntu 24.04 LTS (64-bit) | Kernel >= 5.15 with cgroups v2 |
| **CPU** | 2 vCPU | 4 vCPU | Handles Next.js standalone, NestJS, PostGIS spatial queries, BullMQ worker, and Docker image builds |
| **RAM** | 4 GB (+ 2 GB swap) | 8 GB (+ 2–4 GB swap) | Docker multi-stage `next build` & `tsc` peak during deployments; Postgres shared buffers + PostGIS |
| **Storage (NVMe SSD)** | 40 GB | 80–160 GB+ | Holds OS, Docker images/BuildKit layers, `postgres_data` (incl. `gps_positions`), `redis_data`, `uploads_data`, and local `/var/backups/smart-fleet` |

---

## 2. Initial OS & Non-Root Operational Setup

Run initial setup as `root` once, then administer the VPS as a dedicated sudo user (e.g., `deploy`):

```bash
apt-get update && apt-get upgrade -y
apt-get install -y ca-certificates curl gnupg git ufw fail2ban chrony rclone openssl jq

# Create non-root operational user
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh
cp /root/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh
chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys
```

### SSH Hardening (`/etc/ssh/sshd_config`)
- Set `PermitRootLogin no` (or `prohibit-password` if Coolify requires root SSH key auth during automated provisioning — check Coolify server onboarding docs).
- Set `PasswordAuthentication no`.
- Reload SSH (`systemctl reload ssh`) only **after** verifying key-based login as `deploy` in a second terminal.

---

## 3. Time Sync, Swap & Kernel Tuning

Accurate UTC clock sync is mandatory for GPS coordinate `maxClockSkewSeconds` (`+120s`), freshness thresholds (`60s` / `300s`), and payment webhook timestamp anti-replay (`[-300s, +120s]`):

```bash
systemctl enable --now chrony
timedatectl status
```

Configure swap and Redis/kernel settings:

```bash
# 2 GB swapfile (if not already provisioned)
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab

# Prevent Redis BGSAVE / AOF fork warnings and raise inotify/file descriptors
cat <<'EOF' > /etc/sysctl.d/99-smart-fleet.conf
vm.overcommit_memory = 1
vm.swappiness = 10
fs.inotify.max_user_watches = 524288
net.core.somaxconn = 1024
EOF
sysctl --system
```

---

## 4. Docker Engine & Docker Compose v2 Installation

Install official Docker CE + Compose plugin (`docker compose version` >= v2.20):

```bash
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  tee /etc/apt/sources.list.d/docker.list > /dev/null

apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
usermod -aG docker deploy
systemctl enable --now docker
```

Configure `/etc/docker/daemon.json` log rotation so container stdout/stderr logs never fill the VPS root disk:

```json
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "25m",
    "max-file": "5"
  }
}
```
Reload Docker (`systemctl restart docker`).

---

## 5. Firewall & Port Exposure Rules (PostgreSQL & Redis Strictly Private)

`docker-compose.prod.yml` intentionally defines **zero** `ports:` on `postgres` (`5432`), `redis` (`6379`), and `worker` (`4001`), attaching them strictly to the internal bridge network `fleet_internal`.

Reinforce this at the host firewall layer with UFW:

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp comment 'SSH'
ufw allow 80/tcp comment 'HTTP / ACME challenge / redirect to HTTPS'
ufw allow 443/tcp comment 'HTTPS TLS'
# Optional ONLY if administering Coolify UI on port 8000 without domain proxy (restrict by IP if used):
# ufw allow from <ADMIN_STATIC_IP> to any port 8000 proto tcp

# Explicitly verify Postgres (5432) and Redis (6379) are NEVER allowed from public internet
ufw deny 5432/tcp
ufw deny 6379/tcp
ufw --force enable
ufw status verbose
```

> [!WARNING]
> **Docker & UFW Note:** When any container publishes `ports: "80:80"` directly via Docker (`iptables`), Docker bypasses standard `ufw` `INPUT` rules for published ports. Because `postgres` and `redis` in `docker-compose.prod.yml` omit `ports:` entirely, they are unreachable from outside the Docker host. Never add public `ports: "5432:5432"` or `"6379:6379"` to `docker-compose.prod.yml`.

---

## 6. Reverse Proxy & TLS Termination Topology

Choose one of two supported production edge topologies:

### Option A: Coolify Built-in Reverse Proxy (Traefik / Caddy — Recommended)
- Coolify terminates HTTPS (`443`) with Let's Encrypt certificates and forwards directly over Docker networking to:
  - `/api/` -> `api:4000`
  - `/socket.io/` -> `api:4000` (WebSocket upgrade enabled)
  - `/` -> `web:3000`
- Do **not** enable the `standalone-proxy` profile (`nginx`) in Coolify so host port `80` stays free for Coolify's edge proxy. See [COOLIFY_SETUP.md](./COOLIFY_SETUP.md).

### Option B: Standalone `nginx` (`infra/nginx/default.conf`) Behind Upstream TLS
- When running `docker-compose.prod.yml` manually without Coolify proxy, enable `--profile standalone-proxy` so `nginx:1.27-alpine` listens on port `80`, enforcing:
  - Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`)
  - `server_tokens off;`
  - `client_max_body_size 10m;`
  - `/nginx-health` -> `200 ok`
  - `/api/` -> `http://api:4000` (`60s` timeouts)
  - `/socket.io/` -> `http://api:4000` (`Upgrade`/`Connection "upgrade"`, `86400s` read/send timeouts)
  - `/` -> `http://web:3000`
- Terminate HTTPS (`443`) upstream (e.g., host-level Caddy/Nginx TLS or Cloudflare Full Strict origin cert) forwarding `X-Forwarded-Proto: https` to `127.0.0.1:80` (if host TLS proxy is on the same VPS, change `nginx` port binding in an override to `127.0.0.1:8080:80` so plain HTTP port `80` isn't bypassing TLS).

---

## 7. Host Storage Directories & Permissions

Prepare dedicated directories outside any ephemeral Git checkout:

```bash
mkdir -p /etc/smart-fleet /var/backups/smart-fleet
chown root:deploy /etc/smart-fleet /var/backups/smart-fleet
chmod 750 /etc/smart-fleet /var/backups/smart-fleet
```
Store the production environment file at `/etc/smart-fleet/.env.production` with `chmod 600` (never inside the repository working tree).
