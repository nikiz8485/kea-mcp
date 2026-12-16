# kea-mcp

MCP server for [ISC Kea](https://www.isc.org/kea/) DHCP. It lets AI assistants
look up leases, manage host reservations and change the Kea configuration safely:
`config-test`, readable diffs, risk notes, confirm tokens, backups, rollback, and
read-only by default.

## Why

Before this project there was no MCP server for ISC Kea on GitHub, npm or PyPI;
only HTTP API clients and management UIs existed. `kea-mcp` exposes the Kea
management API to MCP clients such as Claude Code and Claude Desktop over stdio.

## Status

v0.1.0. Unit tests run offline against a stateful mock Kea server. Docker
integration tests with real Kea 2.6 and Kea 3.0 are in `test/integration/` and
run in GitHub Actions; see [Limits](#limits) for what has not been verified yet.

## Requirements

- Node.js >= 20
- A reachable Kea control socket:
  - Kea 3.x: HTTP(S) or UNIX control socket per daemon (`dhcp4`, `dhcp6`)
  - Kea 2.x: Control Agent (`controlAgent`), commands are routed with `service`

## Install and run

```bash
npx kea-mcp --help
```

`npx kea-mcp` works after the npm release. Until then, run from source:

```bash
npm install
npm run build
node dist/index.js --help
```

Use it from an MCP client over stdio.

### Claude Code

```bash
claude mcp add kea -- npx kea-mcp
```

Set the `KEA_*` environment variables for the server (or use `KEA_MCP_CONFIG`).
For the source checkout, use `claude mcp add kea -- node dist/index.js` and
provide the same environment variables.

### Claude Desktop

```json
{
  "mcpServers": {
    "kea": {
      "command": "npx",
      "args": ["-y", "kea-mcp"],
      "env": {
        "KEA_URL": "http://10.0.0.2:8000",
        "KEA_DHCP4_URL": "http://10.0.0.2:8004",
        "KEA_USER": "kea",
        "KEA_PASSWORD": "change-me"
      }
    }
  }
}
```

Use `KEA_URL` for a Kea 2.x Control Agent, and `KEA_DHCP4_URL` for a Kea 3.x
direct HTTP control socket. A UNIX socket works as
`unix:///run/kea/kea4-ctrl-socket`.

## Configuration

### JSON config file

Set `KEA_MCP_CONFIG=/path/config.json`. Several servers can be defined; tools
pick one with the optional `server` argument (default: `main`, or the first
configured server).

```json
{
  "servers": {
    "main": {
      "dhcp4": "http://10.0.0.2:8004",
      "dhcp6": "http://10.0.0.2:8006",
      "controlAgent": "http://10.0.0.2:8000",
      "auth": { "user": "kea", "passwordEnv": "KEA_PASSWORD" },
      "tls": { "ca": "/etc/kea/ca.pem", "insecure": false }
    }
  },
  "allowWrites": false,
  "auditLog": "./kea-mcp-audit.jsonl",
  "backupDir": "./kea-mcp-backups"
}
```

- Endpoint formats: `http://host:port`, `https://host:port`,
  `unix:///run/kea/kea4-ctrl-socket`.
- If a daemon endpoint (`dhcp4`, `dhcp6`, `d2`) is set, the client talks to it
  directly (Kea 3.x). If only `controlAgent` is set for that daemon, the client
  sends `{"command", "service": ["dhcp4"], "arguments"}` and unwraps the
  array response (Kea 2.x).
- `auth.password` is accepted in the file, but `auth.passwordEnv` is
  recommended: the password stays in the environment and is never logged.
- `tls.ca` is the path to a PEM CA file for HTTPS; `tls.insecure: true`
  disables certificate verification (not recommended).
- `allowWrites` defaults to `false`. Write tools are not even listed unless it
  is `true`.
- `auditLog` is an append-only JSONL file.
- `backupDir` is the base directory for configuration backups. Default:
  `./kea-mcp-backups`. Each server gets `<backupDir>/<server>/<time>.json`.
- The config is validated with zod. Errors name the config file and the failing
  field.

### Environment variables (short form)

| Variable | Meaning |
| --- | --- |
| `KEA_MCP_CONFIG` | Path to the JSON config file. Takes precedence over short form. |
| `KEA_URL` | Control Agent URL (Kea 2.x) |
| `KEA_DHCP4_URL` | Direct DHCPv4 control socket URL (Kea 3.x) |
| `KEA_DHCP6_URL` | Direct DHCPv6 control socket URL (Kea 3.x) |
| `KEA_USER` | Basic auth user |
| `KEA_PASSWORD` | Basic auth password |
| `KEA_ALLOW_WRITES` | `1` enables write tools (default: read-only) |
| `KEA_AUDIT_LOG` | Path to the JSONL audit log |
| `KEA_BACKUP_DIR` | Base directory for configuration backups |

The short form defines one server named `main`. `KEA_ALLOW_WRITES`,
`KEA_AUDIT_LOG` and `KEA_BACKUP_DIR` also override the values from the JSON
config file.

## Tools

Every tool accepts optional `server` and `service` (`dhcp4` default, or
`dhcp6`). Output is compact JSON to save tokens.

### Read-only tools

| Tool | Description |
| --- | --- |
| `kea_servers` | List configured servers with reachability, Kea version, capabilities and hook detection (`lease_cmds`, `host_cmds`, `stat_cmds`, `ha`). |
| `kea_status` | Run `status-get` and return daemon status, uptime and lease counts. |
| `kea_config_get` | Run `config-get` with secrets redacted; optional dotted `path` such as `Dhcp4.subnet4`. |
| `kea_lease_find` | Find a lease by `ip`, `mac`, `hostname`, `clientId` or `duid`; returns normalized leases (ip, mac, hostname, subnet, state, valid lifetime, expiry). |
| `kea_leases_list` | List leases of one subnet, paged via `lease4-get-page` / `lease6-get-page`, with optional state filter and `limit` (default 100, max 1000). |
| `kea_subnets` | List subnets and pools from `config-get` with utilization (total, assigned, declined, free, percent) from `stat-lease4-get` / `stat-lease6-get` or `statistic-get-all`. |
| `kea_find_free_ip` | Return the next free IPv4 addresses in a subnet (pool addresses minus leases minus reservations). |
| `kea_diagnose_client` | Heuristic check why a MAC may not get a lease: reservation, reservation conflicts, pool exhaustion, declined addresses, client-class, subnet selection. |
| `kea_reservations_list` | List host reservations of one subnet, paged with `reservation-get-page` or read from `config-get` without `host_cmds`. |
| `kea_reservation_get` | Look up a reservation by ip, mac, hostname or duid, optionally in one subnet. |
| `kea_config_plan` | Plan a change with JSON Patch (RFC 6902) or high-level ops (`add_subnet`, `edit_pool`, `set_option`, `set_lifetime`); runs `config-test`, shows a diff and risks, returns a `planId` bound to the current config hash. |
| `kea_config_backups` | List configuration backups saved before apply/rollback. |

### Write tools (only when `allowWrites` is true)

| Tool | Description |
| --- | --- |
| `kea_reservation_add` | Plan or apply a new host reservation (dry run by default, conflicts checked, confirm token). |
| `kea_reservation_update` | Plan or apply an update to an existing reservation (identified by ip, mac, hostname or duid). |
| `kea_reservation_delete` | Plan or apply deletion of a reservation. |
| `kea_config_apply` | Apply a plan from `kea_config_plan` with backup, verification and automatic rollback on failed verification. |
| `kea_config_rollback` | Restore a configuration backup by id with config-test, verification and optional persist. |

## Safety model

- **Read-only default:** write tools are registered only when
  `allowWrites: true` or `KEA_ALLOW_WRITES=1`.
- **Dry run + confirm token:** every reservation write is a dry run by default.
  It returns planned changes, conflicts, the exact Kea command and a
  `confirmToken`. The token is an HMAC over the normalized arguments and the
  current reservation/lease state, expires after 10 minutes, and is rejected if
  the state changed or the arguments differ. Conflicts (IP outside subnet, IP
  leased to another client, duplicate IP/MAC/hostname/duid reservation) block
  the apply.
- **Reservation apply path:** with `host_cmds` loaded it uses
  `reservation-add/update/del`; without it, it validates the modified
  configuration with `config-test`, applies it with `config-set` and persists
  with `config-write`.
- **Plan binding:** `kea_config_plan` runs the Kea `config-test`. Invalid
  configurations are rejected. The `planId` is bound to the SHA-256 hash of the
  current configuration; `kea_config_apply` refuses when the configuration
  changed since planning.
- **Risk notes:** pool shrink below active leases, subnet id changes, removing
  subnets with leases and overlapping subnets are reported during planning.
- **Backups:** before every `config-set`, the current configuration is saved to
  `<backupDir>/<server>/<time>.json`. Apply and rollback also save a safety
  backup of the running configuration.
- **Verification + auto-rollback:** after `config-set`, the server checks
  `status-get` and compares the `config-get` hash with the expected hash. On
  failure it automatically restores the previous configuration and reports the
  result. Persisting with `config-write` is on by default (`persist: true`).
- **Audit log:** when configured, every tool call appends a JSONL entry with
  timestamp, tool, server, service, redacted arguments, OK/error, and applied
  writes additionally record `before`, `after` and `result`.
- **Secret redaction:** `kea_config_get` redacts values for keys containing
  `password`, `secret`, `key` or `token`, including inside `user-context`.
  Passwords from the environment are never logged.

## Example output

The following is an excerpt from [`docs/e2e-transcript.md`](docs/e2e-transcript.md).
That transcript was recorded over stdio with `dist/index.js` and
`test/integration/mcp-e2e.mjs` against the local mock Kea endpoints (Docker was
not available in the recording environment). A run against real Kea containers
uses the same script through `test/integration/up.sh`.

`kea_subnets`:

```json
{
  "server": "kea3",
  "service": "dhcp4",
  "statsSource": "stat_cmds",
  "subnets": [
    {
      "id": 1,
      "subnet": "192.0.2.0/24",
      "pools": ["192.0.2.100 - 192.0.2.120"],
      "reservations": 1,
      "utilization": {
        "total": 21,
        "assigned": 2,
        "declined": 1,
        "free": 18,
        "percent": 14.3
      }
    }
  ]
}
```

Invalid change rejected by `config-test`:

```text
> kea_config_plan {"server":"kea3","service":"dhcp4","patch":[{"op":"add","path":"/Dhcp4/definitely-invalid-parameter","value":true}]}
Error: config-test rejected the change: Dhcp4: unknown parameter definitely-invalid-parameter
```

Valid plan, apply and rollback:

```json
{
  "server": "kea3",
  "service": "dhcp4",
  "planId": "8fa96c20de8ad3e1acabe662",
  "baseHash": "02b261a263194cfd95b1dec22cc84dece6213a66f4e58f9ac1babc2d725afd31",
  "configTest": { "ok": true, "result": 0, "text": "Configuration seems sane." },
  "diff": ["~ /Dhcp4/valid-lifetime: 1800 -> 2400"],
  "risks": [],
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}
```

```json
{
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "planId": "8fa96c20de8ad3e1acabe662",
  "backupId": "2026-12-16T14-29-10-406Z-bbd5c8.json",
  "verify": { "statusOk": true, "hashMatches": true },
  "persisted": { "requested": true, "ok": true, "result": 0 },
  "afterHash": "e030a11851c5f3766cc6495e589202c69c6e7a213a6ab4b9b522ce61500431a5"
}
```

After `kea_config_rollback` with that backup id, `kea_config_get` with
`path: "Dhcp4.valid-lifetime"` returns `1800` again.

## Result codes and errors

- `0` ok, `1` error, `2` unsupported (`command not supported: is the hook
  library (lease_cmds/host_cmds/stat_cmds) loaded?`, with a `hooks-libraries`
  snippet and the hook name), `3` empty (returned as a normal result), `4`
  conflict.
- Missing hooks give a clear message naming the hook library and the
  `hooks-libraries` snippet; tools do not crash.
- `KeaConnectionError`: network errors, timeout (10 s), HTTP errors, TLS and
  authentication failures.
- `KeaCommandError`: Kea returned an error result; carries `service`,
  `command`, `result` and `text`.

## Tests

```bash
npm test
```

Unit tests run offline with `node --test` (< 30 s) against a stateful mock Kea
server: direct and Control Agent mode, result codes, auth, timeout, UNIX socket,
redaction, config validation, audit log, lease tools, subnet utilization and
fallbacks, free IP calculation, client diagnosis, reservation conflicts, dry
run/confirm tokens, expiry and state changes, host_cmds and config paths, JSON
Patch edge cases, config plan/config-test rejection, stale plans, apply with
auto-rollback, backups and rollback. An MCP client test lists tools and calls
tools over an in-memory transport.

Docker integration tests with real Kea 2.6 and 3.0 live in
`test/integration/` (Compose, lease generation, fixture capture, and the MCP
end-to-end script) and run in GitHub Actions.

## Limits

- Unit tests are offline against a mock Kea server. Real Kea integration is
  defined in `test/integration/` and runs in CI with Docker; it could not be run
  in the environment that produced `docs/e2e-transcript.md`.
- DHCPv4 is the primary tested path. DHCPv6 lease lookup, listing and subnet
  tools use the corresponding `lease6-*` commands and `stat-lease6-get`, but
  have not been tested against a real Kea DHCPv6 server. `kea_find_free_ip`
  supports IPv4 only, and the reservation IPv6 outside-subnet conflict check is
  skipped when the subnet is IPv6.
- `kea_diagnose_client` is a heuristic based on configuration, reservations,
  leases and statistics; it does not read Kea logs, relay captures or firewall
  state.
- HA is only detected from `list-commands`; there are no HA status or control
  tools.
- Integration tests use the memfile lease backend only; database backends
  (MySQL, PostgreSQL, Cassandra, memfile with LFC) were not tested.
- No live TLS test: CA and insecure options are implemented and unit-tested
  only indirectly through config validation.
- `kea_config_apply` verifies the running configuration by comparing the
  `config-get` hash with the applied document. If a Kea version normalizes or
  adds fields on `config-set`, the verification can report a mismatch and
  trigger the automatic rollback.
- `config-write` writes the configuration on the Kea host. Without
  `configFile`, Kea uses its startup configuration file; that file must be
  writable by the Kea process. Pass `configFile` to choose another path.
- Plans and confirm tokens are held in memory in the MCP server process.
  Restarting the server invalidates pending plans; confirm tokens expire after
  10 minutes.
- `kea_config_get` redacts by key name; secrets stored under other key names
  are not detected. Backup files contain the full configuration, including
  secrets, and are written with mode `0600`.
- Capability detection infers hooks from `list-commands` (`lease*`,
  `reservation*`, `statistic*`/`stat-*`, `ha-*`).
- Only `dhcp4` and `dhcp6` are selectable as tool `service`; the client
  supports `d2` and `ca` as well.

## License

MIT
