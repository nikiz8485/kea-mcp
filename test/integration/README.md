# Kea integration tests

These scripts run real Kea DHCPv4 servers in Docker, generate real leases over
Docker bridge networks, and verify the Kea management API. They require Docker
with Compose v2 and Python 3 (standard library only).

## Images and topology

| Service | Image | Kea API | Subnet | Pool | Reservation |
| --- | --- | --- | --- | --- | --- |
| `kea3` | `docker.cloudsmith.io/isc/docker/kea-dhcp4:3.0.5` | Direct HTTP control socket on port 8004 | `192.0.2.0/24` | `192.0.2.100 - 192.0.2.200` | `192.0.2.50` |
| `kea2` | `jonasal/kea-dhcp4:2.6.3-alpine` | UNIX control socket shared with `kea2-ca` | `198.51.100.0/24` | `198.51.100.100 - 198.51.100.200` | `198.51.100.50` |
| `kea2-ca` | `jonasal/kea-ctrl-agent:2.6.3-alpine` | Control Agent on port 8000, service `dhcp4` | - | - | - |

Why not official ISC images for both versions: the official
`docker.cloudsmith.io/isc/docker/kea-dhcp4` images install only
`isc-kea-dhcp4` and `isc-kea-hooks`; they do not contain `kea-ctrl-agent`.
Kea 3.0 uses direct HTTP control sockets, so the official image works as is.
Kea 2.6 needs the Control Agent, so the `kea2` services use the maintained
Jonas Alfredsson images, which provide both `kea-dhcp4` and `kea-ctrl-agent`
for Kea 2.6.3.

Kea 3.0 loads `lease_cmds`, `host_cmds`, and `stat_cmds` from
`/usr/lib/kea/hooks/`. Kea 2.6 loads `lease_cmds` and `stat_cmds` from
`/usr/local/lib/kea/hooks/`. `host_cmds` is not part of the open-source Kea
2.6 hooks package, so `reservation-get` and `reservation-get-page` return
result 2 (unsupported) on the Kea 2.6 server. The fixture files record this.

Both servers use:

- Basic HTTP authentication, user `kea`, password from `KEA_PASSWORD`
  (default `kea-integration-pass`). The password is rendered into runtime
  configs by `up.sh`, which are never committed. The rendered config files are
  mounted read-write so `config-write` can persist configuration changes and
  rollback during the end-to-end test.
- `memfile` lease storage with persistence enabled.
- Raw DHCP sockets (Kea's default), so clients without an address get replies.
- Options 3 (router) and 6 (DNS) for the test subnet.

The `client` service uses Alpine `udhcpc` on all non-loopback interfaces.
`up.sh` starts 5 replicas (`--scale client=5`); each replica is attached to
both bridge networks, which produces at least 5 leases per Kea server.
`up.sh` renders the runtime configs from `config/` with the password and
writes them to `runtime/config/` (ignored by git).

## Usage

Run from the repository root:

```bash
npm run build
./test/integration/up.sh
./test/integration/capture-fixtures.sh
./test/integration/down.sh
```

`up.sh` runs `test/integration/mcp-e2e.mjs` automatically when
`dist/index.js` exists (set `KEA_E2E_SKIP=1` to skip it). The script starts the
MCP server over stdio with a temporary config pointing at the Compose servers
and checks `kea_servers`, `kea_status`, `kea_lease_find`, `kea_subnets`
utilization, `kea_find_free_ip`, reservation dry run/apply/update/delete,
config plan rejection of an invalid change, and plan/apply/rollback for a global
lifetime change, a lifetime change of subnet 1 only and a new subnet. Every
`kea_config_apply` result must report `verify.hashMatches: true`. Set `KEA3_URL`
or `KEA2_URL` to an empty string to skip that server. It prints a
readable transcript and accepts `--transcript <path>` to save it with the
password redacted:

```bash
node test/integration/mcp-e2e.mjs --transcript docs/e2e-transcript.md
```

`capture-fixtures.sh` without arguments writes raw API responses to
`test/fixtures/kea/3.0/` and `test/fixtures/kea/2.6/`:

- `version-get.json`
- `list-commands.json`
- `status-get.json`
- `config-get.json`
- `lease4-get-all.json`
- `lease4-get.json`
- `lease4-get-by-hw-address.json`
- `lease4-get-page.json`
- `stat-lease4-get.json`
- `statistic-get-all.json`
- `reservation-get.json`
- `reservation-get-page.json`
- `config-test.json` (valid config from `config-get`)
- `config-test-invalid.json` (invalid config, expects result 1)

The Kea 2 responses are the Control Agent array form. Secret values (keys
containing `password`, `secret`, `token`, or `key`) are replaced with
`REDACTED`.

`capture-fixtures.sh --verify` does not modify repository files. It captures
all commands into a temporary directory, checks JSON parsing, redaction, and
the expected results for `config-test`, and validates fixture files under
`test/fixtures/kea/` when they exist (they are not committed). The CI workflow
runs the capture without `--verify` and uploads `test/fixtures/kea` and the
end-to-end transcript as the `kea-integration-output` artifact.

Note: `docs/e2e-transcript.md` in this checkout was generated over stdio
against local mock Kea endpoints because Docker was unavailable in that
environment. Run the commands above with Docker to regenerate it from real Kea
containers.

## Environment variables

- `KEA_PASSWORD`: basic auth password (default `kea-integration-pass`)
- `KEA_USER`: basic auth user (default `kea`)
- `KEA3_API_PORT`: host port for Kea 3 direct API (default `8004`)
- `KEA2_API_PORT`: host port for Kea 2 Control Agent (default `8000`)
- `COMPOSE_PROJECT_NAME`: Compose project name (default `kea-mcp-integration`)
