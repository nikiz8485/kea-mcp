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
| `kea_servers` | List configured servers with reachability and, per service, the Kea version and detected hooks (`lease_cmds`, `host_cmds`, `stat_cmds`, `ha`). |
| `kea_status` | Run `status-get` and return daemon status, uptime and lease counts. |
| `kea_config_get` | Run `config-get` with secrets redacted; optional dotted `path` such as `Dhcp4.subnet4`. |
| `kea_lease_find` | Find a lease by `ip`, `mac`, `hostname`, `clientId` or `duid`; returns normalized leases (ip, mac, hostname, subnet, state, valid lifetime, expiry). |
| `kea_leases_list` | List leases of one subnet, paged via `lease4-get-page` / `lease6-get-page`, with optional state filter and `limit` (default 100, max 1000). |
| `kea_subnets` | List subnets and pools from `config-get` with utilization (total, assigned, declined, free, percent) from `stat-lease4-get` / `stat-lease6-get` or `statistic-get-all`. |
| `kea_find_free_ip` | Return the next free IPv4 addresses in a subnet (pool addresses minus leases minus reservations). |
| `kea_diagnose_client` | Heuristic check why a MAC may not get a lease: reservation, reservation conflicts, pool exhaustion, declined addresses, client-class, subnet selection. |
| `kea_reservations_list` | List host reservations of one subnet: all pages of `reservation-get-page` when `host_cmds` is loaded (plus config-file reservations the listing lacks), otherwise from `config-get`. |
| `kea_reservation_get` | Look up a reservation by ip, mac, hostname or duid, optionally in one subnet. |
| `kea_config_plan` | Plan a change with JSON Patch (RFC 6902) or high-level ops (`add_subnet`, `edit_pool`, `set_option`, `set_lifetime`); runs `config-test`, shows a diff and risks, returns a `planId` bound to the current config hash. Subnets inside `shared-networks` are included. |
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
- **Reservation apply path:** `reservation-add/update/del` are used only when
  `host_cmds` is loaded and the configuration has a hosts database
  (`hosts-database` or a non-empty `hosts-databases`), and, for update and
  delete, the reservation is not defined in the configuration file. Otherwise
  the modified configuration is validated with `config-test`, applied with
  `config-set` and persisted with `config-write`. Without a hosts database Kea
  rejects `reservation-add` and `reservation-del`. Reservations written to the
  configuration never contain `subnet-id`. A non-zero result of a `host_cmds`
  command is reported as an error. Conflict checks see database and
  configuration-file reservations.
- **Plan binding:** `kea_config_plan` runs the Kea `config-test`. Invalid
  configurations are rejected. The `planId` is bound to the SHA-256 hash of the
  current configuration; `kea_config_apply` refuses when the configuration
  changed since planning.
- **Risk notes:** pool shrink below active leases, subnet id changes, removing
  subnets with leases and overlapping subnets are reported during planning.
- **Backups:** before every `config-set`, the current configuration is saved to
  `<backupDir>/<server>/<time>.json`. Apply and rollback also save a safety
  backup of the running configuration.
- **Verification + auto-rollback:** `config-set` returns a hash of the
  configuration Kea now runs (Kea 2.4 and newer). After `config-set`, the server
  checks `status-get` and compares that hash with the one from the following
  `config-get` (`verify.method: "kea-hash"`). Kea fills in defaults, so the
  running configuration is not compared with the proposed document. For Kea
  versions that report no hash, the check is `status-get`, a readable
  `config-get` and a running configuration that differs from the previous one
  (`verify.method: "changed"`). On failure it automatically restores the
  previous configuration, verifies the restore the same way and reports the
  result (`rolledBack` is true only when the restore succeeded). Persisting with
  `config-write` is on by default (`persist: true`).
- **Lifetimes:** Kea copies the inherited `valid-lifetime` into every subnet.
  `set_lifetime` without `subnetId` also updates subnets whose value equals the
  old global value, and `kea_config_plan` lists subnets that keep their own
  value in `risks`. With `subnetId` only that subnet changes; equal
  `min-valid-lifetime` and `max-valid-lifetime` follow the new value, otherwise
  only a violated bound is widened.
- **Audit log:** when configured, every tool call appends a JSONL entry with
  timestamp, tool, server, service, redacted arguments, OK/error, and applied
  writes additionally record `before`, `after` and `result`.
- **Secret redaction:** `kea_config_get` redacts values for keys containing
  `password`, `secret`, `key` or `token`, including inside `user-context`.
  Passwords from the environment are never logged.

## Example output

Excerpts from [`docs/e2e-transcript.md`](docs/e2e-transcript.md), recorded in
GitHub Actions against real Kea 3.0.5 and 2.6.3 servers in Docker. The server
returns compact JSON; it is indented here.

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
      "pools": [
        "192.0.2.100-192.0.2.200"
      ],
      "reservations": 1,
      "utilization": {
        "total": 101,
        "assigned": 5,
        "declined": 0,
        "free": 96,
        "percent": 5
      }
    }
  ]
}
```

Invalid change rejected by Kea's `config-test`:

```text
> kea_config_plan {"server":"kea3","service":"dhcp4","patch":[{"op":"add","path":"/Dhcp4/definitely-invalid-parameter","value":true}]}
Error: config-test rejected the change: unsupported global configuration parameter: definitely-invalid-parameter (<string>:1:3503)
```

Plan and apply a new subnet:

```text
> kea_config_plan {"server":"kea3","service":"dhcp4","ops":[{"type":"add_subnet","id":2,"subnet":"203.0.113.0/24","pools":["203.0.113.10 - 203.0.113.20"],"options":{"routers":"203.0.113.1"}}]}
{
  "server": "kea3",
  "service": "dhcp4",
  "planId": "a248e487bbbb5047bb588897",
  "baseHash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "diff": [
    "+ /Dhcp4/subnet4/1: {\"id\":2,\"subnet\":\"203.0.113.0/24\",\"pools\":[{\"pool\":\"203.0.113.10 - 203.0.113.20\"}],\"option-data\":[{\"name\":\"routers\",\"data\":\"203.0.113.1\"}]}"
  ],
  "risks": [],
  "expiresAt": "2026-12-23T07:59:46.244Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea3","service":"dhcp4","planId":"a248e487bbbb5047bb588897","persist":true}
{
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "planId": "a248e487bbbb5047bb588897",
  "backupId": "2026-12-23T07-29-46-248Z-edbc3f.json",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "verify": {
    "statusOk": true,
    "hashMatches": true,
    "method": "kea-hash"
  },
  "persisted": {
    "requested": true,
    "ok": true,
    "result": 0
  },
  "afterHash": "e5396479cb5e3b597553a1ca2b01c8bfc0c01ea5073384867a662fec86bf565e"
}
```

`kea_config_rollback` with that `backupId` removes the subnet again.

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
run/confirm tokens, expiry and state changes, host_cmds and config paths, shared
networks, hash verification, JSON
Patch edge cases, config plan/config-test rejection, stale plans, apply with
auto-rollback, backups and rollback. An MCP client test lists tools and calls
tools over an in-memory transport.

Docker integration tests with real Kea 2.6 and 3.0 live in
`test/integration/` (Compose, lease generation, fixture capture, and the MCP
end-to-end script) and run in GitHub Actions.

## Limits

- Unit tests are offline against a mock Kea server. Behaviour
  against real Kea (3.0.5 and 2.6.3, DHCPv4) is checked by the Docker
  integration tests in CI.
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
- `kea_config_apply` verifies with the hash that Kea returns from `config-set`.
  Kea versions older than 2.4 report no hash; there the check only confirms that
  `status-get` works, `config-get` is readable and the running configuration
  changed, which is weaker than a hash comparison.
- Configuration changes (including the config path for reservations) send the
  whole `config-get` document back through `config-set` and `config-write`, so
  the file on disk afterwards contains the expanded configuration including
  Kea's defaults.
- The host-database path (`reservation-add/update/del` against a hosts
  database) has only been tested against the mock; the integration servers have
  no hosts database, so reservation writes there use the configuration path.
- `config-write` writes the configuration on the Kea host. Without
  `configFile`, Kea uses its startup configuration file; that file must be
  writable by the Kea process. Pass `configFile` to choose another path.
- Plans and confirm tokens are held in memory in the MCP server process.
  Restarting the server invalidates pending plans; confirm tokens expire after
  10 minutes.
- `kea_config_get` redacts by key name; secrets stored under other key names
  are not detected. Backup files contain the full configuration, including
  secrets, and are written with mode `0600`.
- Capability detection infers hooks from `list-commands` (`lease4-*`/`lease6-*`,
  `reservation*`, `stat-*`, `ha-*`).
- Only `dhcp4` and `dhcp6` are selectable as tool `service`; the client
  supports `d2` and `ca` as well.

## License

MIT
