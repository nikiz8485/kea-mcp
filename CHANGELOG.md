# Changelog

## 0.1.1 - 2026-12-30

- Docs: run from source. The package is not on npm, so the previous `npx kea-mcp` setup did not work.

## 0.1.0 - 2026-12-23

Initial release.

- MCP server for ISC Kea DHCP over stdio (`kea-mcp`), Node >= 20, ESM.
- Kea client for direct HTTP(S)/UNIX control sockets (Kea 3.x) and the
  Control Agent with `service` routing (Kea 2.x), basic auth, TLS CA/insecure,
  10 s timeout, typed errors and result-code handling.
- Capability detection (`version-get`, `list-commands`) with cache.
- Read-only tools: `kea_servers`, `kea_status`, `kea_config_get` (secret
  redaction, dotted path selection).
- Lease and subnet tools: `kea_lease_find` (IPv4/IPv6 normalized leases),
  `kea_leases_list` (paged, state filter, limit), `kea_subnets` (pools and
  utilization from `stat-lease4-get`/`stat-lease6-get` with
  `statistic-get-all` and lease fallback), `kea_find_free_ip`,
  `kea_diagnose_client` (heuristic).
- Clear hook guidance (`lease_cmds`, `host_cmds`, `stat_cmds`) with
  `hooks-libraries` snippet when a command returns result 2.
- Host reservation tools: `kea_reservations_list`, `kea_reservation_get`, and
  write tools `kea_reservation_add`, `kea_reservation_update`,
  `kea_reservation_delete`. Writes are gated by `allowWrites` /
  `KEA_ALLOW_WRITES=1`, default to a dry run with conflict checks and an HMAC
  confirm token bound to normalized arguments and current state (10 minute
  expiry). They use `reservation-add/update/del` only when `host_cmds` is
  loaded, a hosts database is configured and, for update/delete, the entry is
  not in the configuration file; otherwise they use the configuration flow
  (`config-test` -> `config-set` -> `config-write`) without writing `subnet-id`
  into the configuration. Reservations are read with all pages of
  `reservation-get-page`.
- Safe configuration changes: `kea_config_plan` (RFC 6902 JSON Patch and
  high-level ops `add_subnet`, `edit_pool`, `set_option`, `set_lifetime`,
  readable diff, `config-test` rejection of invalid changes, risk notes,
  `planId` bound to the current configuration hash), `kea_config_apply`
  (stale plan refusal, backup, `config-set`, `status-get` + comparison of the
  `config-set` hash with the `config-get` hash (fallback for Kea without
  hashes), automatic rollback on failed verification, optional
  `config-write`), `kea_config_backups`, `kea_config_rollback` (by backup id).
  Subnets inside `shared-networks` are supported; `set_lifetime` keeps
  `min-valid-lifetime`/`max-valid-lifetime` consistent.
- JSON config file (`KEA_MCP_CONFIG`) and short-form environment variables,
  including `backupDir` / `KEA_BACKUP_DIR`.
- Append-only JSONL audit log with redacted arguments; applied writes also
  record before, after and result.
- Offline unit tests with a stateful mock Kea server and MCP client tests.
- Docker integration environment for real Kea 3.0 (direct HTTP socket) and
  Kea 2.6 (Control Agent) with generated leases, fixture capture/verify scripts,
  and `test/integration/mcp-e2e.mjs` stdio end-to-end test wired into
  `test/integration/up.sh` and the GitHub Actions integration workflow.
- Documentation: README with configuration, tools, safety model, example
  output and limits; `docs/e2e-transcript.md`; `SECURITY.md`.
