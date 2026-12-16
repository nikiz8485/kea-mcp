# End-to-end MCP transcript

> Note: Docker is not available in the environment where this file was generated.
> This transcript comes from a real MCP stdio session with `dist/index.js`
> (`test/integration/mcp-e2e.mjs`), but the Kea endpoints were local mock Kea
> servers on ports 8004 and 8000, not real Kea containers. Run
> `./test/integration/up.sh` with Docker (see `test/integration/README.md`) to
> generate a transcript against real Kea 3.0 and 2.6.

kea-mcp end-to-end test against http://127.0.0.1:8004 (kea3) and http://127.0.0.1:8000 (kea2)

===== server kea3 (Kea 3.x direct HTTP control socket) =====

> kea_servers {"server":"kea3"}
{
  "servers": [
    {
      "name": "kea3",
      "reachable": true,
      "version": "3.0.5",
      "capabilities": {
        "version": "3.0.5",
        "commands": [
          "config-get",
          "config-set",
          "config-test",
          "config-write",
          "status-get",
          "version-get",
          "list-commands",
          "lease4-get",
          "lease4-get-all",
          "lease4-get-page",
          "lease4-get-by-hw-address",
          "lease4-get-by-hostname",
          "lease4-get-by-client-id",
          "lease6-get",
          "lease6-get-page",
          "lease6-get-by-duid",
          "lease6-get-by-hostname",
          "reservation-get",
          "reservation-get-page",
          "reservation-add",
          "reservation-update",
          "reservation-del",
          "stat-lease4-get",
          "statistic-get-all"
        ],
        "hooks": {
          "lease_cmds": true,
          "host_cmds": true,
          "stat_cmds": true,
          "ha": false
        }
      },
      "services": {
        "dhcp4": {
          "reachable": true,
          "version": "3.0.5",
          "capabilities": {
            "version": "3.0.5",
            "commands": [
              "config-get",
              "config-set",
              "config-test",
              "config-write",
              "status-get",
              "version-get",
              "list-commands",
              "lease4-get",
              "lease4-get-all",
              "lease4-get-page",
              "lease4-get-by-hw-address",
              "lease4-get-by-hostname",
              "lease4-get-by-client-id",
              "lease6-get",
              "lease6-get-page",
              "lease6-get-by-duid",
              "lease6-get-by-hostname",
              "reservation-get",
              "reservation-get-page",
              "reservation-add",
              "reservation-update",
              "reservation-del",
              "stat-lease4-get",
              "statistic-get-all"
            ],
            "hooks": {
              "lease_cmds": true,
              "host_cmds": true,
              "stat_cmds": true,
              "ha": false
            }
          }
        }
      }
    }
  ]
}

> kea_status {"server":"kea3","service":"dhcp4"}
{
  "server": "kea3",
  "service": "dhcp4",
  "result": 0,
  "arguments": {
    "machine": "kea-mock",
    "uptime": 100
  }
}

> kea_subnets {"server":"kea3","service":"dhcp4"}
{
  "server": "kea3",
  "service": "dhcp4",
  "statsSource": "stat_cmds",
  "subnets": [
    {
      "id": 1,
      "subnet": "192.0.2.0/24",
      "pools": [
        "192.0.2.100 - 192.0.2.120"
      ],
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

> kea_leases_list {"server":"kea3","service":"dhcp4","subnetId":1,"limit":5}
{
  "server": "kea3",
  "service": "dhcp4",
  "subnetId": 1,
  "state": "any",
  "matched": 3,
  "returned": 3,
  "leases": [
    {
      "ip": "192.0.2.101",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:43:20.000Z",
      "mac": "02:00:00:00:00:01",
      "clientId": "01:02:00:00:00:00:00:01",
      "hostname": "client-1",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1700000000
    },
    {
      "ip": "192.0.2.102",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:45:00.000Z",
      "mac": "02:00:00:00:00:02",
      "hostname": "client-2",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1700000100
    },
    {
      "ip": "192.0.2.103",
      "subnetId": 1,
      "state": "declined",
      "stateCode": 1,
      "expiresAt": "2023-11-14T22:46:40.000Z",
      "mac": "02:00:00:00:00:03",
      "hostname": "client-3",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1700000200
    }
  ]
}

> kea_lease_find {"server":"kea3","service":"dhcp4","ip":"192.0.2.101"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "ip": "192.0.2.101"
  },
  "count": 1,
  "leases": [
    {
      "ip": "192.0.2.101",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:43:20.000Z",
      "mac": "02:00:00:00:00:01",
      "clientId": "01:02:00:00:00:00:00:01",
      "hostname": "client-1",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1700000000
    }
  ]
}

> kea_find_free_ip {"server":"kea3","service":"dhcp4","subnetId":1,"limit":3}
{
  "server": "kea3",
  "service": "dhcp4",
  "subnetId": 1,
  "subnet": "192.0.2.0/24",
  "pools": [
    "192.0.2.100 - 192.0.2.120"
  ],
  "usedLeases": 3,
  "usedReservations": 1,
  "free": [
    "192.0.2.100",
    "192.0.2.104",
    "192.0.2.105"
  ]
}

> kea_reservation_add {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.100","mac":"02:00:00:00:aa:01","hostname":"mcp-e2e-kea3"}
{
  "dryRun": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_add",
  "action": "add",
  "subnetId": 1,
  "path": "host_cmds",
  "planned": {
    "reservation": {
      "subnet-id": 1,
      "ip-address": "192.0.2.100",
      "hw-address": "02:00:00:00:aa:01",
      "hostname": "mcp-e2e-kea3"
    }
  },
  "conflicts": [],
  "commands": [
    {
      "command": "reservation-add",
      "arguments": {
        "reservation": {
          "subnet-id": 1,
          "ip-address": "192.0.2.100",
          "hw-address": "02:00:00:00:aa:01",
          "hostname": "mcp-e2e-kea3"
        }
      }
    }
  ],
  "confirmToken": "eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2FkZCIsInNlcnZlciI6ImtlYTMiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJhZGQiLCJhcmdzSGFzaCI6ImFlMmU4NjAxNTE3YmIyZTY4ZDhhODA3ODUzMjk5NTNlYWIxZGM3NjQyMjIwY2ZlOWFiMTQ4Mzg1NzJjMmNhNjMiLCJzdGF0ZUhhc2giOiIxZDk3NWNlNTljNzdhNDRlZWIxYjQ0YjdkMmNiZmI5ZWJkMjBhNWM3OWVlYmZlNzkxYzI4OGEzNDBlMTVmMjVmIiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNjQ3fQ.772411367a73859cb4218b71a4bdeb486e9f5620b22b4ac4d526821666286fdb",
  "expiresAt": "2026-12-16T14:39:40.647Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_add {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.100","mac":"02:00:00:00:aa:01","hostname":"mcp-e2e-kea3","dryRun":false,"confirmToken":"eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2FkZCIsInNlcnZlciI6ImtlYTMiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJhZGQiLCJhcmdzSGFzaCI6ImFlMmU4NjAxNTE3YmIyZTY4ZDhhODA3ODUzMjk5NTNlYWIxZGM3NjQyMjIwY2ZlOWFiMTQ4Mzg1NzJjMmNhNjMiLCJzdGF0ZUhhc2giOiIxZDk3NWNlNTljNzdhNDRlZWIxYjQ0YjdkMmNiZmI5ZWJkMjBhNWM3OWVlYmZlNzkxYzI4OGEzNDBlMTVmMjVmIiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNjQ3fQ.772411367a73859cb4218b71a4bdeb486e9f5620b22b4ac4d526821666286fdb"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_add",
  "action": "add",
  "subnetId": 1,
  "path": "host_cmds",
  "before": null,
  "after": {
    "ip": "192.0.2.100",
    "mac": "02:00:00:00:aa:01",
    "hostname": "mcp-e2e-kea3",
    "subnetId": 1
  },
  "result": {
    "command": "reservation-add",
    "result": 0,
    "text": "IPv4 reservation added"
  }
}

> kea_reservation_get {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.100"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "192.0.2.100"
  },
  "count": 1,
  "reservations": [
    {
      "subnetId": 1,
      "ip": "192.0.2.100",
      "mac": "02:00:00:00:aa:01",
      "hostname": "mcp-e2e-kea3"
    }
  ]
}

> kea_reservation_delete {"server":"kea3","service":"dhcp4","subnetId":1,"identify":{"ip":"192.0.2.100"}}
{
  "dryRun": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_delete",
  "action": "delete",
  "subnetId": 1,
  "path": "host_cmds",
  "planned": {
    "identify": {
      "ip-address": "192.0.2.100"
    }
  },
  "conflicts": [],
  "commands": [
    {
      "command": "reservation-del",
      "arguments": {
        "subnet-id": 1,
        "ip-address": "192.0.2.100"
      }
    }
  ],
  "confirmToken": "eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2RlbGV0ZSIsInNlcnZlciI6ImtlYTMiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJkZWxldGUiLCJhcmdzSGFzaCI6ImQ2YWE2ZWU5MDdiYzFkMDYyMzI0MDE3ZmYwODczMGUyZjhhMDRhY2ZmZGVkMmZiZGQ1ZTBiM2RjNmNkMTRhZjQiLCJzdGF0ZUhhc2giOiI2MjM0ZGNmN2ViMWI3YWQ2MTgzNjA3NjBkMTU2NGZmNDU2ZTc2NWZjYTlhMjI4ZjdmZjI5NGJlOTA3NzhhOTQ3IiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNjg0fQ.a936fe5eb08b52c8fdefacecf151ffa15ba8a981a0dccf8e65c63e0be76a8ec6",
  "expiresAt": "2026-12-16T14:39:40.684Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_delete {"server":"kea3","service":"dhcp4","subnetId":1,"identify":{"ip":"192.0.2.100"},"dryRun":false,"confirmToken":"eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2RlbGV0ZSIsInNlcnZlciI6ImtlYTMiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJkZWxldGUiLCJhcmdzSGFzaCI6ImQ2YWE2ZWU5MDdiYzFkMDYyMzI0MDE3ZmYwODczMGUyZjhhMDRhY2ZmZGVkMmZiZGQ1ZTBiM2RjNmNkMTRhZjQiLCJzdGF0ZUhhc2giOiI2MjM0ZGNmN2ViMWI3YWQ2MTgzNjA3NjBkMTU2NGZmNDU2ZTc2NWZjYTlhMjI4ZjdmZjI5NGJlOTA3NzhhOTQ3IiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNjg0fQ.a936fe5eb08b52c8fdefacecf151ffa15ba8a981a0dccf8e65c63e0be76a8ec6"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_delete",
  "action": "delete",
  "subnetId": 1,
  "path": "host_cmds",
  "before": {
    "ip": "192.0.2.100",
    "mac": "02:00:00:00:aa:01",
    "hostname": "mcp-e2e-kea3",
    "subnetId": 1
  },
  "after": {
    "ip-address": "192.0.2.100"
  },
  "result": {
    "command": "reservation-del",
    "result": 0,
    "text": "IPv4 reservation deleted"
  }
}

> kea_reservation_get {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.100"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "192.0.2.100"
  },
  "count": 0,
  "reservations": []
}

> kea_config_plan {"server":"kea3","service":"dhcp4","patch":[{"op":"add","path":"/Dhcp4/definitely-invalid-parameter","value":true}]}
Error: config-test rejected the change: Dhcp4: unknown parameter definitely-invalid-parameter

> kea_config_plan {"server":"kea3","service":"dhcp4","ops":[{"type":"set_lifetime","lifetime":2400}]}
{
  "server": "kea3",
  "service": "dhcp4",
  "planId": "d0e5d1c2184231444bc3aa28",
  "baseHash": "02b261a263194cfd95b1dec22cc84dece6213a66f4e58f9ac1babc2d725afd31",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane."
  },
  "diff": [
    "~ /Dhcp4/valid-lifetime: 1800 -> 2400"
  ],
  "risks": [],
  "expiresAt": "2026-12-16T14:59:40.706Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea3","service":"dhcp4","planId":"d0e5d1c2184231444bc3aa28","persist":true}
{
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "planId": "d0e5d1c2184231444bc3aa28",
  "backupId": "2026-12-16T14-29-40-709Z-1c62cb.json",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane."
  },
  "verify": {
    "statusOk": true,
    "hashMatches": true
  },
  "persisted": {
    "requested": true,
    "ok": true,
    "result": 0
  },
  "afterHash": "e030a11851c5f3766cc6495e589202c69c6e7a213a6ab4b9b522ce61500431a5"
}

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
2400

> kea_config_rollback {"server":"kea3","service":"dhcp4","backupId":"2026-12-16T14-29-40-709Z-1c62cb.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-16T14-29-40-709Z-1c62cb.json",
  "server": "kea3",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-16T14-29-40-719Z-c37754.json",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane."
  },
  "verify": {
    "statusOk": true,
    "hashMatches": true
  },
  "persisted": {
    "requested": true,
    "ok": true,
    "result": 0
  },
  "afterHash": "02b261a263194cfd95b1dec22cc84dece6213a66f4e58f9ac1babc2d725afd31"
}

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
1800

> kea_config_backups {"server":"kea3"}
{
  "server": "kea3",
  "backups": [
    {
      "id": "2026-12-16T14-29-40-719Z-c37754.json",
      "createdAt": "2026-12-16T14:29:40.719Z",
      "service": "dhcp4",
      "hash": "e030a11851c5f3766cc6495e589202c69c6e7a213a6ab4b9b522ce61500431a5"
    },
    {
      "id": "2026-12-16T14-29-40-709Z-1c62cb.json",
      "createdAt": "2026-12-16T14:29:40.709Z",
      "service": "dhcp4",
      "hash": "02b261a263194cfd95b1dec22cc84dece6213a66f4e58f9ac1babc2d725afd31"
    }
  ]
}

===== server kea2 (Kea 2.x Control Agent) =====

> kea_servers {"server":"kea2"}
{
  "servers": [
    {
      "name": "kea2",
      "reachable": true,
      "version": "2.6.3",
      "capabilities": {
        "version": "2.6.3",
        "commands": [
          "config-get",
          "config-set",
          "config-test",
          "config-write",
          "status-get",
          "version-get",
          "list-commands",
          "lease4-get",
          "lease4-get-all",
          "lease4-get-page",
          "lease4-get-by-hw-address",
          "lease4-get-by-hostname",
          "lease4-get-by-client-id",
          "lease6-get",
          "lease6-get-page",
          "lease6-get-by-duid",
          "lease6-get-by-hostname",
          "stat-lease4-get",
          "statistic-get-all"
        ],
        "hooks": {
          "lease_cmds": true,
          "host_cmds": false,
          "stat_cmds": true,
          "ha": false
        }
      },
      "services": {
        "ca": {
          "reachable": true,
          "version": "2.6.3",
          "capabilities": {
            "version": "2.6.3",
            "commands": [
              "config-get",
              "config-set",
              "config-test",
              "config-write",
              "status-get",
              "version-get",
              "list-commands",
              "lease4-get",
              "lease4-get-all",
              "lease4-get-page",
              "lease4-get-by-hw-address",
              "lease4-get-by-hostname",
              "lease4-get-by-client-id",
              "lease6-get",
              "lease6-get-page",
              "lease6-get-by-duid",
              "lease6-get-by-hostname",
              "stat-lease4-get",
              "statistic-get-all"
            ],
            "hooks": {
              "lease_cmds": true,
              "host_cmds": false,
              "stat_cmds": true,
              "ha": false
            }
          }
        }
      }
    }
  ]
}

> kea_status {"server":"kea2","service":"dhcp4"}
{
  "server": "kea2",
  "service": "dhcp4",
  "result": 0,
  "arguments": {
    "machine": "kea-mock",
    "uptime": 100
  }
}

> kea_subnets {"server":"kea2","service":"dhcp4"}
{
  "server": "kea2",
  "service": "dhcp4",
  "statsSource": "stat_cmds",
  "subnets": [
    {
      "id": 1,
      "subnet": "198.51.100.0/24",
      "pools": [
        "198.51.100.100 - 198.51.100.120"
      ],
      "reservations": 1,
      "utilization": {
        "total": 21,
        "assigned": 3,
        "declined": 0,
        "free": 18,
        "percent": 14.3
      }
    }
  ]
}

> kea_leases_list {"server":"kea2","service":"dhcp4","subnetId":1,"limit":5}
{
  "server": "kea2",
  "service": "dhcp4",
  "subnetId": 1,
  "state": "any",
  "matched": 3,
  "returned": 3,
  "leases": [
    {
      "ip": "198.51.100.101",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:43:20.000Z",
      "mac": "02:00:00:00:00:20",
      "hostname": "client-kea2-1",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1700000000
    },
    {
      "ip": "198.51.100.102",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:45:00.000Z",
      "mac": "02:00:00:00:00:21",
      "hostname": "client-kea2-2",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1700000100
    },
    {
      "ip": "198.51.100.103",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:46:40.000Z",
      "mac": "02:00:00:00:00:22",
      "hostname": "client-kea2-3",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1700000200
    }
  ]
}

> kea_lease_find {"server":"kea2","service":"dhcp4","ip":"198.51.100.101"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "ip": "198.51.100.101"
  },
  "count": 1,
  "leases": [
    {
      "ip": "198.51.100.101",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2023-11-14T22:43:20.000Z",
      "mac": "02:00:00:00:00:20",
      "hostname": "client-kea2-1",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1700000000
    }
  ]
}

> kea_find_free_ip {"server":"kea2","service":"dhcp4","subnetId":1,"limit":3}
{
  "server": "kea2",
  "service": "dhcp4",
  "subnetId": 1,
  "subnet": "198.51.100.0/24",
  "pools": [
    "198.51.100.100 - 198.51.100.120"
  ],
  "usedLeases": 3,
  "usedReservations": 1,
  "free": [
    "198.51.100.100",
    "198.51.100.104",
    "198.51.100.105"
  ]
}

> kea_reservation_add {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.100","mac":"02:00:00:00:aa:02","hostname":"mcp-e2e-kea2"}
{
  "dryRun": true,
  "server": "kea2",
  "service": "dhcp4",
  "tool": "kea_reservation_add",
  "action": "add",
  "subnetId": 1,
  "path": "config",
  "planned": {
    "reservation": {
      "subnet-id": 1,
      "ip-address": "198.51.100.100",
      "hw-address": "02:00:00:00:aa:02",
      "hostname": "mcp-e2e-kea2"
    }
  },
  "conflicts": [],
  "commands": [
    {
      "command": "config-test",
      "arguments": "<configuration with add reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-set",
      "arguments": "<configuration with add reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-write",
      "arguments": {}
    }
  ],
  "confirmToken": "eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2FkZCIsInNlcnZlciI6ImtlYTIiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJhZGQiLCJhcmdzSGFzaCI6IjhkNmM5MWFmZTBhNTE2NDY3NmVjODc0ZDhmNjE4YTFlZGZlOWJjNWM2NWNjMjE4NmM3OWJmZGMyMDA5NjYwY2IiLCJzdGF0ZUhhc2giOiJkYTVlZDkxMjlmZjdlNTg3YzNhYzllNjFjM2VlMzUyOWYxOTE0ZmMxOGJmZTY4Mzc3YWMyYzY1ZTU5Njg0YjlmIiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNzY0fQ.1f4e88d870169a2b4f4655079a34dc52ce1cde7f4978a91810b8e1bd61aa1943",
  "expiresAt": "2026-12-16T14:39:40.764Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_add {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.100","mac":"02:00:00:00:aa:02","hostname":"mcp-e2e-kea2","dryRun":false,"confirmToken":"eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2FkZCIsInNlcnZlciI6ImtlYTIiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJhZGQiLCJhcmdzSGFzaCI6IjhkNmM5MWFmZTBhNTE2NDY3NmVjODc0ZDhmNjE4YTFlZGZlOWJjNWM2NWNjMjE4NmM3OWJmZGMyMDA5NjYwY2IiLCJzdGF0ZUhhc2giOiJkYTVlZDkxMjlmZjdlNTg3YzNhYzllNjFjM2VlMzUyOWYxOTE0ZmMxOGJmZTY4Mzc3YWMyYzY1ZTU5Njg0YjlmIiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNzY0fQ.1f4e88d870169a2b4f4655079a34dc52ce1cde7f4978a91810b8e1bd61aa1943"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "tool": "kea_reservation_add",
  "action": "add",
  "subnetId": 1,
  "path": "config",
  "before": null,
  "after": {
    "ip": "198.51.100.100",
    "mac": "02:00:00:00:aa:02",
    "hostname": "mcp-e2e-kea2",
    "subnetId": 1
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-16T14-29-40-772Z-42feda.json",
    "verify": {
      "applied": true,
      "configTest": {
        "ok": true,
        "result": 0,
        "text": "Configuration seems sane."
      },
      "verify": {
        "statusOk": true,
        "hashMatches": true
      },
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-16T14-29-40-772Z-42feda.json"
}

> kea_reservation_get {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.100"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "198.51.100.100"
  },
  "count": 1,
  "reservations": [
    {
      "subnetId": 1,
      "ip": "198.51.100.100",
      "mac": "02:00:00:00:aa:02",
      "hostname": "mcp-e2e-kea2"
    }
  ]
}

> kea_reservation_delete {"server":"kea2","service":"dhcp4","subnetId":1,"identify":{"ip":"198.51.100.100"}}
{
  "dryRun": true,
  "server": "kea2",
  "service": "dhcp4",
  "tool": "kea_reservation_delete",
  "action": "delete",
  "subnetId": 1,
  "path": "config",
  "planned": {
    "identify": {
      "ip-address": "198.51.100.100"
    }
  },
  "conflicts": [],
  "commands": [
    {
      "command": "config-test",
      "arguments": "<configuration with delete reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-set",
      "arguments": "<configuration with delete reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-write",
      "arguments": {}
    }
  ],
  "confirmToken": "eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2RlbGV0ZSIsInNlcnZlciI6ImtlYTIiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJkZWxldGUiLCJhcmdzSGFzaCI6IjlhYTIyNjBlMGVjMmJiNDc1YmQzZTBjZTc0MDQ2ODcyZGE2MTViMGI2MjczMjQxNjM0OWNkYzU4ZWYzNjhmZTgiLCJzdGF0ZUhhc2giOiI5NGI5ZWRjYzc0ODgyODgyN2Y4OTM3Mjc3MWJmMjhkZWNiYmI2ZDQwMTM4MmI2OWIyNGY3M2MyZjU1ZGYzOTFiIiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNzg3fQ.616486867005d311f83cbc4da3365b1d9b6dd45e8db0c0ebebe58862bb8f9077",
  "expiresAt": "2026-12-16T14:39:40.787Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_delete {"server":"kea2","service":"dhcp4","subnetId":1,"identify":{"ip":"198.51.100.100"},"dryRun":false,"confirmToken":"eyJ0b29sIjoia2VhX3Jlc2VydmF0aW9uX2RlbGV0ZSIsInNlcnZlciI6ImtlYTIiLCJzZXJ2aWNlIjoiZGhjcDQiLCJhY3Rpb24iOiJkZWxldGUiLCJhcmdzSGFzaCI6IjlhYTIyNjBlMGVjMmJiNDc1YmQzZTBjZTc0MDQ2ODcyZGE2MTViMGI2MjczMjQxNjM0OWNkYzU4ZWYzNjhmZTgiLCJzdGF0ZUhhc2giOiI5NGI5ZWRjYzc0ODgyODgyN2Y4OTM3Mjc3MWJmMjhkZWNiYmI2ZDQwMTM4MmI2OWIyNGY3M2MyZjU1ZGYzOTFiIiwiZXhwaXJlc0F0IjoxNzk3NDMxOTgwNzg3fQ.616486867005d311f83cbc4da3365b1d9b6dd45e8db0c0ebebe58862bb8f9077"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "tool": "kea_reservation_delete",
  "action": "delete",
  "subnetId": 1,
  "path": "config",
  "before": {
    "ip": "198.51.100.100",
    "mac": "02:00:00:00:aa:02",
    "hostname": "mcp-e2e-kea2",
    "subnetId": 1
  },
  "after": {
    "ip-address": "198.51.100.100"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-16T14-29-40-794Z-0ad948.json",
    "verify": {
      "applied": true,
      "configTest": {
        "ok": true,
        "result": 0,
        "text": "Configuration seems sane."
      },
      "verify": {
        "statusOk": true,
        "hashMatches": true
      },
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-16T14-29-40-794Z-0ad948.json"
}

> kea_reservation_get {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.100"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "198.51.100.100"
  },
  "count": 0,
  "reservations": []
}

> kea_config_plan {"server":"kea2","service":"dhcp4","patch":[{"op":"add","path":"/Dhcp4/definitely-invalid-parameter","value":true}]}
Error: config-test rejected the change: Dhcp4: unknown parameter definitely-invalid-parameter

> kea_config_plan {"server":"kea2","service":"dhcp4","ops":[{"type":"set_lifetime","lifetime":2400}]}
{
  "server": "kea2",
  "service": "dhcp4",
  "planId": "83556a749211a2709795b6dd",
  "baseHash": "8b2d44edbdf4442e125c8f3892eebea35e7f203545feb598373a2ea3bbc08319",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane."
  },
  "diff": [
    "~ /Dhcp4/valid-lifetime: 1800 -> 2400"
  ],
  "risks": [],
  "expiresAt": "2026-12-16T14:59:40.812Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea2","service":"dhcp4","planId":"83556a749211a2709795b6dd","persist":true}
{
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "planId": "83556a749211a2709795b6dd",
  "backupId": "2026-12-16T14-29-40-814Z-875b19.json",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane."
  },
  "verify": {
    "statusOk": true,
    "hashMatches": true
  },
  "persisted": {
    "requested": true,
    "ok": true,
    "result": 0
  },
  "afterHash": "b8036db5e8f088822a393502632a22a1b59a1ad9886cb0292d2dfdac71af04f7"
}

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
2400

> kea_config_rollback {"server":"kea2","service":"dhcp4","backupId":"2026-12-16T14-29-40-814Z-875b19.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-16T14-29-40-814Z-875b19.json",
  "server": "kea2",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-16T14-29-40-825Z-a2e685.json",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane."
  },
  "verify": {
    "statusOk": true,
    "hashMatches": true
  },
  "persisted": {
    "requested": true,
    "ok": true,
    "result": 0
  },
  "afterHash": "8b2d44edbdf4442e125c8f3892eebea35e7f203545feb598373a2ea3bbc08319"
}

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
1800

> kea_config_backups {"server":"kea2"}
{
  "server": "kea2",
  "backups": [
    {
      "id": "2026-12-16T14-29-40-825Z-a2e685.json",
      "createdAt": "2026-12-16T14:29:40.825Z",
      "service": "dhcp4",
      "hash": "b8036db5e8f088822a393502632a22a1b59a1ad9886cb0292d2dfdac71af04f7"
    },
    {
      "id": "2026-12-16T14-29-40-814Z-875b19.json",
      "createdAt": "2026-12-16T14:29:40.814Z",
      "service": "dhcp4",
      "hash": "8b2d44edbdf4442e125c8f3892eebea35e7f203545feb598373a2ea3bbc08319"
    },
    {
      "id": "2026-12-16T14-29-40-794Z-0ad948.json",
      "createdAt": "2026-12-16T14:29:40.794Z",
      "service": "dhcp4",
      "hash": "aa716dfd3dee033ecb308e2f4d7ff899c7ef1d047508f19ed20a4ec2cb1ba59a"
    },
    {
      "id": "2026-12-16T14-29-40-772Z-42feda.json",
      "createdAt": "2026-12-16T14:29:40.772Z",
      "service": "dhcp4",
      "hash": "8b2d44edbdf4442e125c8f3892eebea35e7f203545feb598373a2ea3bbc08319"
    }
  ]
}

audit log entries: 46

All end-to-end checks passed for kea3 and kea2.
