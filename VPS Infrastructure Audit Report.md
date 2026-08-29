# VPS Infrastructure Audit Report

**Audit type:** Read-only production audit  
**Observed host:** `srv1873734` (`DEPLOYMENT_HOST_REDACTED`)  
**Observation window:** 2026-08-26 UTC, with host-local timestamps in UTC  
**Scope:** Host OS, network/security posture, AlphaTrade (`/opt/ckc`), and narrow co-host identity check. The co-hosted L4L project was not entered, restarted, or inspected beyond container identity/status.

## 1. Executive Summary

The VPS is operational and the AlphaTrade public surfaces were healthy during the audit. The host has four vCPUs, 15 GiB RAM, 193 GiB root storage at 53% use, active Fail2ban, active unattended upgrades, AppArmor loaded, and a healthy Cloudflare tunnel.

The security posture is not acceptable for an internet-facing production host without remediation planning. Effective SSH configuration permits root login, password authentication, X11 forwarding, and unrestricted TCP forwarding. UFW is inactive and the host INPUT policy is ACCEPT. Docker publishes the co-hosted L4L ingress directly on public IPv4/IPv6 addresses; this is an intentional co-host boundary but increases blast radius. The AlphaTrade app's documented `0.0.0.0:8000` risk was not visible in the current listener output, but should remain an explicit release/firewall gate.

The most urgent reliability issue is backup execution: both AlphaTrade SharePoint media backup services repeatedly fail with `203/EXEC`, and `/opt/ckc/backups` contains no observed backup files. Same-host deployment archives exist, but they are not database, object-storage, or secret recovery.

## 2. Server Overview

| Item            | Observed value                                                          |
| --------------- | ----------------------------------------------------------------------- |
| OS / kernel     | Ubuntu 24.04.4 LTS; Linux 6.8.0-138-generic                             |
| Virtualization  | KVM on QEMU; x86_64                                                     |
| CPU             | 4 vCPUs, AMD EPYC 9355P                                                 |
| Memory / swap   | 15 GiB RAM; 4 GiB swap, 500 MiB used                                    |
| Root filesystem | ext4, 193 GiB total, 102 GiB used, 92 GiB free (53%)                    |
| Inodes          | 10% used on root filesystem                                             |
| Uptime          | 3 days 6 hours at collection; last boot 2026-08-23 15:18 UTC            |
| Network         | Public IPv4 and IPv6 assigned to `eth0`; Docker bridge networks present |
| Load            | 0.35 / 0.35 / 0.35 on 4 vCPUs                                           |
| Time sync       | UTC; NTP synchronized                                                   |

## 3. Audit Scorecard

| Area                 | Status    | Evidence                                                                              |
| -------------------- | --------- | ------------------------------------------------------------------------------------- |
| OS health            | PASS      | Current boot stable; no reboot-required marker; AppArmor loaded                       |
| CPU / memory         | PASS      | Low load; 10 GiB available memory; moderate swap use                                  |
| Disk capacity        | PASS      | Root at 53%; inodes at 10%                                                            |
| SSH hardening        | FAIL      | Root and password login enabled; forwarding/X11 enabled                               |
| Host firewall        | FAIL      | UFW inactive; IPv4 INPUT and OUTPUT policies ACCEPT                                   |
| Brute-force controls | WARN      | Fail2ban active with 1 SSH jail, 11 historical bans                                   |
| Service state        | FAIL      | Two media backup units failed repeatedly                                              |
| AlphaTrade runtime   | PASS      | App/auth/db/RustFS/Loki/Vector healthy; worker running without synthetic health label |
| Public availability  | PASS/WARN | Buyer/admin/super-admin/API/JWKS HTTP 200; CDN root returns expected 403              |
| Backups              | FAIL      | No `/opt/ckc/backups` files observed; media backup execution broken                   |
| Patch state          | WARN      | 27 packages simulated as upgrade candidates, including Docker components and OpenSSL  |
| Logging              | WARN      | Journal integrity mostly passes but reports unused journal data; 87.8 MiB retained    |

## 4. Critical Findings

### F-001 — Production backup jobs cannot execute (FAIL / P0)

Both `alphatrade-media-backup.service` and `alphatrade-media-reconcile.service` are failed with exit status `203/EXEC`. Their configured executable is `/opt/ckc/scripts/backup-rustfs-to-sharepoint.sh`. The timer repeatedly retried the recent backup throughout the prior day. No files were observed under `/opt/ckc/backups`.

**Impact:** Product media and private feedback artifacts may not have an off-host copy; database backup evidence is also absent from the approved local staging directory. Deployment archives under `/opt/ckc/deploy-backups` only protect application source and cannot restore database rows, RustFS objects, certificates, or secrets.

**Recommended remediation:** Verify the deployed script path, executable bit, interpreter, root-only backup configuration, and destination connectivity; then run one controlled backup and independently verify object counts/checksums and a database restore. Do not blindly restart the timers before correcting the `203/EXEC` cause.

### F-002 — Host ingress policy is permissive (FAIL / P0)

UFW is inactive. The IPv4 netfilter INPUT policy is ACCEPT, and the IPv6 INPUT policy is also ACCEPT. Docker's forwarding chains provide container isolation rules, but they are not a replacement for an explicit host ingress policy.

**Impact:** Any host or Docker-published listener reachable on the public interfaces can be exposed unless separately blocked by the VPS provider firewall. Provider-level firewall state was not available from this host audit.

**Recommended remediation:** Establish the provider firewall baseline and implement a reviewed host firewall policy allowing only approved SSH access and required ingress. Validate Docker-published ports and IPv6 behavior before enabling enforcement; preserve the active SSH session and have an out-of-band recovery path.

## 5. Security Findings

### SSH

Effective `sshd -T` values:

- `PermitRootLogin yes`
- `PasswordAuthentication yes`
- `PubkeyAuthentication yes`
- `MaxAuthTries 6`
- `LoginGraceTime 120`
- `X11Forwarding yes`
- `AllowTcpForwarding yes`
- `GatewayPorts no`
- `PermitEmptyPasswords no`
- `KbdInteractiveAuthentication no`
- Listening on port 22 on IPv4 and IPv6

There were 118 failed-login records in the last seven days from `lastb` output. Fail2ban recorded 73 failed SSH matches and 11 total bans, with no IP currently banned. This confirms active internet scanning; it does not prove compromise.

### Privilege and hardening

`/root/.ssh/authorized_keys` is mode `0600`, owned by root. No non-root interactive users were returned by the inspected UID range. AppArmor is loaded with 23 profiles enforcing and the Docker default profile enforcing. Kernel hardening values include ASLR enabled, restricted kernel pointers/dmesg, protected hardlinks/symlinks, and IPv4 forwarding enabled for Docker. IPv6 forwarding is disabled.

### Network exposure

Observed public listeners include TCP/UDP 80 and 443 owned by `l4l-caddy-1`, and SSH on 22. AlphaTrade observability and origin ports were loopback-only: 127.0.0.1:3001, 3100, 8081, and 8443. AlphaTrade database/auth/RustFS/worker ports were not host-published. Separate localhost ports 18080/18081 belong to the `alphae2d` stack.

The L4L identity/status check showed its containers running for approximately three days; no L4L internals were inspected. The public 80/443 ownership must remain coordinated with any AlphaTrade certificate profile or firewall changes.

## 6. Resource and Performance Analysis

Current load is low relative to four vCPUs. The process sample showed Docker/containerd as the principal long-running infrastructure processes; transient systemd helper processes appeared at the top of the instantaneous CPU sample and are not evidence of sustained pressure. Memory has 10 GiB available and swap use is approximately 500 MiB, so no current memory emergency was demonstrated.

Root storage is healthy by capacity thresholds at 53%, but `/var` is the largest top-level directory at approximately 71 GiB and `/opt` is approximately 26 GiB. Docker reports 102 images, 38 containers, 21 volumes, and 468 build-cache records; build cache is approximately 19.23 GiB, with 8.596 GiB marked reclaimable. Cleanup requires workload/volume ownership review and must not use global pruning on this shared host.

PostgreSQL runtime settings observed through the AlphaTrade container include PostgreSQL 18.4, 512 MiB shared buffers, 100 max connections, `fsync=on`, `full_page_writes=on`, `synchronous_commit=on`, `track_io_timing=on`, `pg_stat_statements` loaded, and autovacuum enabled. The AlphaTrade database had 14 backends at collection. No query or lock analysis was performed beyond the read-only runtime counters.

## 7. Application Infrastructure and Health

AlphaTrade containers were running: app healthy, auth healthy, database healthy, RustFS healthy, Loki healthy, Vector healthy, and the worker running. One-shot migration/init containers exited with code 0 as expected. The worker has no Docker healthcheck by design and was not assigned a synthetic health status.

The deployed release marker is SHA `8f65144900e6204dced0cb792261eaa5e4514e81`; the public origin readiness response reported database and auth-service checks as OK and the same release. The production environment validator completed without exposing secret values.

Public checks during the audit:

- API health, liveness, readiness, and JWKS: HTTP 200
- Buyer, Admin, and Super Admin roots: HTTP 200
- CDN root: HTTP 403, consistent with a protected object-storage root rather than an availability failure

## 8. Reliability and Reboot Resilience

The host booted successfully three days before collection. Docker, containerd, SSH, cloudflared, Fail2ban, journald, rsyslog, and unattended upgrades were active. `systemd-analyze` showed a normal dependency chain with Docker taking approximately 9.5 seconds after containerd.

The failed media services are the only failed systemd units observed. Storage-health and storage-maintenance timers completed successfully. The media backup timer and full reconciliation timer are scheduled, but their current execution failure makes the schedule operationally ineffective.

## 9. Logging and Observability

Journald verification passed for most journal files but reported unused data in one journal region. Journals occupy 87.8 MiB. Rsyslog and journald are active. The recent high-priority error sample was dominated by repeated media backup failures and SSH connection resets/failed handshakes; no kernel panic or OOM event was observed in the sampled logs.

Cloudflared is active with zero recorded restarts, and the AlphaTrade observability containers are healthy. This host-level result does not independently validate long-term remote log retention or off-host alert delivery.

## 10. Backup and Disaster Recovery

Observed same-host deployment archives were present under `/opt/ckc/deploy-backups`, including recent pre-release archives. These are source rollback artifacts only. No approved database dump files were observed under `/opt/ckc/backups`. The documented Neon backup cron entry exists at 02:30 daily, but its last successful artifact was not established during this read-only pass.

The SharePoint media backup and reconciliation units are both broken at process execution. This is a recovery-readiness failure, not merely a cosmetic failed-unit warning. A restore drill remains outstanding.

## 11. Recommended Improvements

### P0 — Immediate

1. Repair and verify both media backup executables and establish a fresh, independently verifiable off-host media copy.
2. Establish current database backup success and perform a restore test into an isolated target.
3. Review provider and host firewall policy; block unapproved public listeners while preserving SSH access.
4. Disable root/password SSH login through a reviewed, tested access migration with out-of-band recovery.

### P1 — High priority

1. Restrict SSH forwarding and X11 forwarding unless an explicitly documented operational need exists.
2. Confirm IPv4 and IPv6 exposure from an external vantage point and reconcile Docker-published ports with the approved ingress model.
3. Apply the pending security/package updates in a maintenance window, beginning with OpenSSL and Docker components, followed by reboot assessment.
4. Investigate why `/var` and Docker build cache occupy the observed storage, using scoped ownership evidence.

### P2 — Medium priority

1. Add a monitored backup freshness/restore-success signal, not only timer execution status.
2. Record and alert on failed systemd units and repeated `203/EXEC` failures.
3. Confirm journal retention, off-host log retention, and alert delivery with a test event.

## 12. Remediation Commands (not executed)

The following are intentionally examples only; none were executed during this audit:

```bash
systemctl cat alphatrade-media-backup.service
namei -l /opt/ckc/scripts/backup-rustfs-to-sharepoint.sh
test -x /opt/ckc/scripts/backup-rustfs-to-sharepoint.sh
systemctl reset-failed alphatrade-media-backup.service alphatrade-media-reconcile.service
```

Firewall and SSH changes require a reviewed change plan, provider-console recovery path, active-session protection, and validation from a second connection. Package upgrades, restarts, firewall changes, and backup execution were outside this read-only audit.

## 13. Final Assessment

**Overall classification: FAIL — operationally available but security- and recovery-hardening incomplete.**

The AlphaTrade application was healthy at the time of observation, but the host's effective SSH and firewall posture creates unnecessary exposure, and backup execution is currently failing. Remediation should begin with backup recovery evidence and access/firewall hardening, followed by a controlled package maintenance window and an external exposure verification.
