# VPS Infrastructure Report

**Host:** `DEPLOYMENT_HOST_REDACTED` (Hostinger VPS)
**IPv6:** `2a02:4780:63:295e::1/48`
**Report Date:** 2026-08-05
**Uptime:** 3 days, 15 hours (since 2026-08-02 05:37)

---

## Server Hardware

| Resource | Specification |
|----------|--------------|
| **CPU** | AMD EPYC 9355P 32-Core (QEMU virtualized) — 4 vCPUs @ 2.0 GHz |
| **RAM** | 16 GB + 4 GB swap (`/swapfile`, persisted in fstab) |
| **Disk** | 193 GB SSD (`/dev/sda1`) — 50 GB used, 143 GB free (26%) |
| **Swap** | 4 GB (`/swapfile`) — added 2026-08-05 |
| **Architecture** | x86_64, KVM hypervisor |
| **Cache** | L1d 256 KiB, L1i 256 KiB, L2 2 MiB, L3 64 MiB |

## Operating System

| Detail | Value |
|--------|-------|
| **OS** | Ubuntu 24.04.4 LTS (Noble Numbat) |
| **Kernel** | 6.8.0-134-generic (PREEMPT_DYNAMIC) |
| **Hostname** | srv1873734 |
| **Auto-updates** | Enabled (unattended-upgrades active) |

## Networking

| Interface | Type | Address |
|-----------|------|---------|
| `eth0` | Primary | `DEPLOYMENT_HOST_REDACTED/24` + IPv6 `2a02:4780:63:295e::1/48` |
| `docker0` | Docker bridge | `172.17.0.1/16` (DOWN — unused) |
| `br-9979edb271d3` | Docker network (l4l_app) | `172.19.0.1/16` |
| `br-54f580a58e28` | Docker network (l4l_edge) | `172.20.0.1/16` |

### Open Ports (External)

| Port | Protocol | Service |
|------|----------|---------|
| 22 | TCP | SSH (OpenSSH) |
| 80 | TCP | HTTP (Caddy via Docker) |
| 443 | TCP/UDP | HTTPS + HTTP/3 QUIC (Caddy via Docker) |

### Firewall

- **UFW:** Inactive (no firewall rules active)
- **iptables:** Default Docker rules only

---

## Docker Environment

| Component | Version |
|-----------|---------|
| Docker | 29.7.1 |
| Docker Compose | v5.3.1 |
| containerd | Running |

### Docker Disk Usage

| Type | Total | Reclaimable |
|------|-------|-------------|
| Images | 5.7 GB | ~0.5 GB |
| Build Cache | 644 MB | 35 MB |
| Volumes | 93 MB | ~10 MB |
| Containers | 22 MB | — |

> 15.89 GB of build cache reclaimed on 2026-08-05 via `docker builder prune -f`.

---

## Running Projects

### 1. L4L Qatar (E-commerce Platform)

**Compose project:** `l4l`
**Location:** `/opt/l4l/releases/4d3de31/`
**Deploy config:** `deploy/hostinger/compose.production.yml`

#### Services

| Container | Image | Status | Memory | CPU |
|-----------|-------|--------|--------|-----|
| `l4l-caddy-1` | caddy:2-alpine | Up 2 days | 13.8 MB | 0.00% |
| `l4l-storefront-1` | l4l-storefront:4d3de31 | Up 2 days (healthy) | 738.6 MB | 0.00% |
| `l4l-medusa-1` | l4l-medusa:4d3de31 | Up 2 days (healthy) | 402.5 MB | 0.03% |
| `l4l-postgres-1` | postgres:16-bookworm | Up 3 days (healthy) | 75.5 MB | 0.00% |
| `l4l-redis-1` | redis:7-alpine | Up 3 days (healthy) | 3.9 MB | 0.40% |
| `l4l-meilisearch-1` | meilisearch:v1.15.2 | Up 3 days (healthy) | 79.7 MB | 0.09% |

**Total running memory:** ~1.3 GB

#### Domains (via Caddy reverse proxy)

| Domain | Backend | Purpose |
|--------|---------|---------|
| `l4lqatar.com` | storefront:8000 | Next.js storefront frontend |
| `api.l4lqatar.com` | medusa:9000 | Medusa.js e-commerce API |
| `admin.l4lqatar.com` | medusa:9000 | Medusa admin dashboard |
| `search.l4lqatar.com` | meilisearch:7700 | Meilisearch search engine |

#### Caddy Configuration

- Automatic TLS via Let's Encrypt (ACME email: `admin@l4lqatar.com`)
- Zstd + Gzip encoding on all domains
- Security headers on admin domain (X-Content-Type-Options, Referrer-Policy)

#### PostgreSQL Configuration

- `max_connections = 200`
- `shared_buffers = 512 MB`
- Database: internal only (not exposed to host)

#### Docker Networks

- `l4l_app` — internal service communication
- `l4l_edge` — Caddy external-facing network

#### Volumes

- `l4l_postgres_data` — database storage
- `l4l_redis_data` — cache/queue persistence
- `l4l_meilisearch_data` — search index
- `l4l_postgres_backups` — local backup staging
- `l4l_caddy_data` — TLS certificates
- `l4l_caddy_config` — Caddy runtime config

#### Backups

- S3-compatible backup service configured (profile: `tools`, not running by default)
- Local backup staging at `/opt/backups/gcp`
- Backup retention: 7 days (configurable)

---

### 2. Openship (REMOVED 2026-08-05)

Fully deleted from the server:
- Container `openship-edge` removed
- Images `ghcr.io/oblien/openship-edge`, `openship-api`, `openship-dashboard` removed (~3.5 GB freed)
- Volumes `openship_postgres_data` (66 MB) and `openship_redis_data` (804 KB) removed
- Project directory `/opt/openship` (227 MB) removed

---

## Security Assessment

### Critical Issues

| Issue | Severity | Detail |
|-------|----------|--------|
| **Root SSH with password** | HIGH | `PermitRootLogin yes` with password authentication enabled. 2,090 failed SSH attempts in 3 days. |
| **No firewall** | HIGH | UFW is inactive. Ports 22, 80, 443 are open to the internet with no rate limiting or IP restrictions. |
| ~~**No swap**~~ | ~~MEDIUM~~ | **FIXED 2026-08-05** — 4 GB swap file added and persisted. |

### Moderate Issues

| Issue | Severity | Detail |
|-------|----------|--------|
| **SSH on default port** | MEDIUM | Port 22 is the default, targeted by automated scanners (2,090 attempts in 3 days). Mitigated by fail2ban (installed 2026-08-05). |
| ~~**Docker build cache**~~ | ~~LOW~~ | **FIXED 2026-08-05** — 15.89 GB reclaimed via `docker builder prune -f`. |
| **IPv6 reverse proxy filtering** | LOW | `rp_filter = 2` (loose mode) — acceptable for asymmetric routing but less strict. |

### Positive Findings

| Control | Status |
|---------|--------|
| ASLR | Enabled (`kernel.randomize_va_space = 2`) |
| SYN cookies | Enabled (`net.ipv4.tcp_syncookies = 1`) |
| Unattended security updates | Active |
| fail2ban (sshd jail) | Active — installed 2026-08-05, bans after 5 failures for 1 hour |
| All Docker services healthy | Yes |
| Container logging | Configured (20 MB rotation, 5 files) |

---

## Recommendations

### Immediate

1. **Disable root password SSH** — switch to key-based authentication only:
   ```
   PasswordAuthentication no
   PermitRootLogin prohibit-password
   ```

2. **Enable UFW firewall:**
   ```bash
   ufw default deny incoming
   ufw allow 22/tcp
   ufw allow 80/tcp
   ufw allow 443/tcp
   ufw enable
   ```

3. ~~**Install fail2ban**~~ **DONE (2026-08-05)** — installed with sshd jail: ban after 5 failures within 10 min, 1 hour ban, systemd backend.

### Short-term

4. ~~**Add swap space**~~ **DONE (2026-08-05)** — 4 GB `/swapfile` active and persisted in `/etc/fstab`:
   ```bash
   fallocate -l 4G /swapfile
   chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
   ```

5. ~~**Prune Docker build cache**~~ **DONE (2026-08-05)** — 15.89 GB reclaimed:
   ```bash
   docker builder prune -f
   ```

6. **Change SSH port** or restrict SSH access to specific IPs if possible.

### Long-term

7. **Set up monitoring** (Uptime Kuma, Netdata, or similar) for proactive alerting.
8. **Automate database backups** — the backup service exists but runs only as a `tools` profile (not scheduled).
9. ~~**Consider removing Openship**~~ **DONE (2026-08-05)** — all containers, images, volumes, and files removed (~3.8 GB freed).

---

## Resource Summary

```
┌─────────────────────────────────────────────────────────┐
│  Hostinger VPS — DEPLOYMENT_HOST_REDACTED                          │
│  Ubuntu 24.04 / KVM / AMD EPYC 9355P (4 vCPU)         │
│                                                         │
│  ┌─── Docker ──────────────────────────────────────┐   │
│  │                                                  │   │
│  │  Caddy (:80/:443) ──┬── storefront:8000         │   │
│  │   (TLS + proxy)     ├── medusa:9000             │   │
│  │                     ├── meilisearch:7700         │   │
│  │                     └── (admin:9000)             │   │
│  │                                                  │   │
│  │  postgres:16 ─── internal :5432                  │   │
│  │  redis:7     ─── internal :6379                  │   │
│  │                                                  │   │
│  └──────────────────────────────────────────────────┘   │
│                                                         │
│  RAM: 2.1 / 16 GB    Disk: 50 / 193 GB                 │
│  CPU: ~0.5% avg      Uptime: 3d 15h                    │
└─────────────────────────────────────────────────────────┘
```
