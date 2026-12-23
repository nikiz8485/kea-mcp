# End-to-end MCP transcript

Recorded in GitHub Actions by `test/integration/mcp-e2e.mjs` over stdio with
`dist/index.js` against real Kea servers in Docker: Kea 3.0.5 (direct HTTP
control socket) and Kea 2.6.3 (Control Agent). The leases come from DHCP clients
on the Docker networks. Confirm tokens are shortened to `<token>`.

```text
kea-mcp end-to-end test against http://127.0.0.1:8004 (kea3) and http://127.0.0.1:8000 (kea2)

===== server kea3 (Kea 3.x direct HTTP control socket) =====

> kea_servers {"server":"kea3"}
{
  "servers": [
    {
      "name": "kea3",
      "reachable": true,
      "version": "3.0.5",
      "services": {
        "dhcp4": {
          "reachable": true,
          "version": "3.0.5",
          "hooks": {
            "lease_cmds": true,
            "host_cmds": true,
            "stat_cmds": true,
            "ha": false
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
    "dhcp-state": {
      "disabled-by-db-connection": [],
      "disabled-by-local-command": [],
      "disabled-by-remote-command": [],
      "disabled-by-user": false,
      "globally-disabled": false
    },
    "multi-threading-enabled": true,
    "packet-queue-size": 64,
    "packet-queue-statistics": [
      0.632121,
      0.0951626,
      0.00995017
    ],
    "pid": 1,
    "reload": 1,
    "sockets": {
      "status": "ready"
    },
    "thread-pool-size": 2,
    "uptime": 1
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

> kea_leases_list {"server":"kea3","service":"dhcp4","subnetId":1,"limit":5}
{
  "server": "kea3",
  "service": "dhcp4",
  "subnetId": 1,
  "state": "any",
  "matched": 5,
  "returned": 5,
  "leases": [
    {
      "ip": "192.0.2.100",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "9a:b4:ce:c0:0a:80",
      "clientId": "01:9a:b4:ce:c0:0a:80",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "192.0.2.101",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "72:31:4e:83:5d:b2",
      "clientId": "01:72:31:4e:83:5d:b2",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "192.0.2.102",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "7a:fb:33:83:72:05",
      "clientId": "01:7a:fb:33:83:72:05",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "192.0.2.103",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:45.000Z",
      "mac": "ce:4e:dc:3e:9f:60",
      "clientId": "01:ce:4e:dc:3e:9f:60",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1798010985
    },
    {
      "ip": "192.0.2.104",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:45.000Z",
      "mac": "7a:d3:8e:4f:76:46",
      "clientId": "01:7a:d3:8e:4f:76:46",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1798010985
    }
  ]
}

> kea_lease_find {"server":"kea3","service":"dhcp4","ip":"192.0.2.100"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "ip": "192.0.2.100"
  },
  "count": 1,
  "leases": [
    {
      "ip": "192.0.2.100",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "9a:b4:ce:c0:0a:80",
      "clientId": "01:9a:b4:ce:c0:0a:80",
      "prefix": "192.0.2.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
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
    "192.0.2.100-192.0.2.200"
  ],
  "usedLeases": 5,
  "usedReservations": 1,
  "free": [
    "192.0.2.105",
    "192.0.2.106",
    "192.0.2.107"
  ]
}

> kea_reservation_add {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.105","mac":"02:00:00:00:aa:01","hostname":"mcp-e2e-kea3"}
{
  "dryRun": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_add",
  "action": "add",
  "subnetId": 1,
  "path": "config",
  "planned": {
    "reservation": {
      "ip-address": "192.0.2.105",
      "hw-address": "02:00:00:00:aa:01",
      "hostname": "mcp-e2e-kea3"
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
  "confirmToken": "<token>",
  "expiresAt": "2026-12-23T07:39:45.994Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_add {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.105","mac":"02:00:00:00:aa:01","hostname":"mcp-e2e-kea3","dryRun":false,"confirmToken":"<token>"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_add",
  "action": "add",
  "subnetId": 1,
  "path": "config",
  "before": null,
  "after": {
    "ip": "192.0.2.105",
    "mac": "02:00:00:00:aa:01",
    "hostname": "mcp-e2e-kea3"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-23T07-29-46-007Z-5feade.json",
    "verify": {
      "applied": true,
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
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-23T07-29-46-007Z-5feade.json"
}

> kea_reservation_get {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.105"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "192.0.2.105"
  },
  "count": 1,
  "reservations": [
    {
      "subnetId": 1,
      "ip": "192.0.2.105",
      "mac": "02:00:00:00:aa:01",
      "hostname": "mcp-e2e-kea3"
    }
  ]
}

> kea_reservation_update {"server":"kea3","service":"dhcp4","subnetId":1,"identify":{"ip":"192.0.2.105"},"changes":{"hostname":"mcp-e2e-kea3-updated"}}
{
  "dryRun": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_update",
  "action": "update",
  "subnetId": 1,
  "path": "config",
  "planned": {
    "reservation": {
      "boot-file-name": "",
      "client-classes": [],
      "hostname": "mcp-e2e-kea3-updated",
      "hw-address": "02:00:00:00:aa:01",
      "ip-address": "192.0.2.105",
      "next-server": "0.0.0.0",
      "option-data": [],
      "server-hostname": ""
    },
    "existing": {
      "ip": "192.0.2.105",
      "mac": "02:00:00:00:aa:01",
      "hostname": "mcp-e2e-kea3"
    }
  },
  "conflicts": [],
  "commands": [
    {
      "command": "config-test",
      "arguments": "<configuration with update reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-set",
      "arguments": "<configuration with update reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-write",
      "arguments": {}
    }
  ],
  "confirmToken": "<token>",
  "expiresAt": "2026-12-23T07:39:46.042Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_update {"server":"kea3","service":"dhcp4","subnetId":1,"identify":{"ip":"192.0.2.105"},"changes":{"hostname":"mcp-e2e-kea3-updated"},"dryRun":false,"confirmToken":"<token>"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_update",
  "action": "update",
  "subnetId": 1,
  "path": "config",
  "before": {
    "ip": "192.0.2.105",
    "mac": "02:00:00:00:aa:01",
    "hostname": "mcp-e2e-kea3"
  },
  "after": {
    "ip": "192.0.2.105",
    "mac": "02:00:00:00:aa:01",
    "hostname": "mcp-e2e-kea3-updated"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-23T07-29-46-054Z-09e8df.json",
    "verify": {
      "applied": true,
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
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-23T07-29-46-054Z-09e8df.json"
}

> kea_reservation_get {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.105"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "192.0.2.105"
  },
  "count": 1,
  "reservations": [
    {
      "subnetId": 1,
      "ip": "192.0.2.105",
      "mac": "02:00:00:00:aa:01",
      "hostname": "mcp-e2e-kea3-updated"
    }
  ]
}

> kea_reservation_delete {"server":"kea3","service":"dhcp4","subnetId":1,"identify":{"ip":"192.0.2.105"}}
{
  "dryRun": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_delete",
  "action": "delete",
  "subnetId": 1,
  "path": "config",
  "planned": {
    "identify": {
      "ip-address": "192.0.2.105"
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
  "confirmToken": "<token>",
  "expiresAt": "2026-12-23T07:39:46.078Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_delete {"server":"kea3","service":"dhcp4","subnetId":1,"identify":{"ip":"192.0.2.105"},"dryRun":false,"confirmToken":"<token>"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "tool": "kea_reservation_delete",
  "action": "delete",
  "subnetId": 1,
  "path": "config",
  "before": {
    "ip": "192.0.2.105",
    "mac": "02:00:00:00:aa:01",
    "hostname": "mcp-e2e-kea3-updated"
  },
  "after": {
    "ip-address": "192.0.2.105"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-23T07-29-46-088Z-133c8d.json",
    "verify": {
      "applied": true,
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
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-23T07-29-46-088Z-133c8d.json"
}

> kea_reservation_get {"server":"kea3","service":"dhcp4","subnetId":1,"ip":"192.0.2.105"}
{
  "server": "kea3",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "192.0.2.105"
  },
  "count": 0,
  "reservations": []
}

> kea_config_plan {"server":"kea3","service":"dhcp4","patch":[{"op":"add","path":"/Dhcp4/definitely-invalid-parameter","value":true}]}
Error: config-test rejected the change: unsupported global configuration parameter: definitely-invalid-parameter (<string>:1:3503)

> kea_config_plan {"server":"kea3","service":"dhcp4","ops":[{"type":"set_lifetime","lifetime":2400}]}
{
  "server": "kea3",
  "service": "dhcp4",
  "planId": "4040b9851275728a08217f11",
  "baseHash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "diff": [
    "~ /Dhcp4/subnet4/0/max-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/min-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/valid-lifetime: 1800 -> 2400"
  ],
  "risks": [],
  "expiresAt": "2026-12-23T07:59:46.127Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea3","service":"dhcp4","planId":"4040b9851275728a08217f11","persist":true}
{
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "planId": "4040b9851275728a08217f11",
  "backupId": "2026-12-23T07-29-46-130Z-cfb6a0.json",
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
  "afterHash": "02c521dc4fdbf0ee951c878f24883d95f3d1cb8174d2602e404926878326aa90"
}

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
2400

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.subnet4.0.valid-lifetime"}
2400

> kea_config_rollback {"server":"kea3","service":"dhcp4","backupId":"2026-12-23T07-29-46-130Z-cfb6a0.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-23T07-29-46-130Z-cfb6a0.json",
  "server": "kea3",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-23T07-29-46-154Z-304d80.json",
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
  "afterHash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
}

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
1800

> kea_config_plan {"server":"kea3","service":"dhcp4","ops":[{"type":"set_lifetime","subnetId":1,"lifetime":2400}]}
{
  "server": "kea3",
  "service": "dhcp4",
  "planId": "63e5055f14f3267bf5267920",
  "baseHash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "diff": [
    "~ /Dhcp4/subnet4/0/max-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/min-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/valid-lifetime: 1800 -> 2400"
  ],
  "risks": [],
  "expiresAt": "2026-12-23T07:59:46.178Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea3","service":"dhcp4","planId":"63e5055f14f3267bf5267920","persist":true}
{
  "applied": true,
  "server": "kea3",
  "service": "dhcp4",
  "planId": "63e5055f14f3267bf5267920",
  "backupId": "2026-12-23T07-29-46-180Z-3993b8.json",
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
  "afterHash": "af53f93dee2baa2a5f8be82c94097e43aba7a838f16c5354bf56a8fb04f1db2e"
}

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
1800

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.subnet4.0.valid-lifetime"}
2400

> kea_config_rollback {"server":"kea3","service":"dhcp4","backupId":"2026-12-23T07-29-46-180Z-3993b8.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-23T07-29-46-180Z-3993b8.json",
  "server": "kea3",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-23T07-29-46-206Z-3e050e.json",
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
  "afterHash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
}

> kea_config_get {"server":"kea3","service":"dhcp4","path":"Dhcp4.subnet4.0.valid-lifetime"}
1800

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
    },
    {
      "id": 2,
      "subnet": "203.0.113.0/24",
      "pools": [
        "203.0.113.10-203.0.113.20"
      ],
      "reservations": 0,
      "utilization": {
        "total": 11,
        "assigned": 0,
        "declined": 0,
        "free": 11,
        "percent": 0
      }
    }
  ]
}

> kea_config_rollback {"server":"kea3","service":"dhcp4","backupId":"2026-12-23T07-29-46-248Z-edbc3f.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-23T07-29-46-248Z-edbc3f.json",
  "server": "kea3",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-23T07-29-46-276Z-3c49f7.json",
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
  "afterHash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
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

> kea_config_backups {"server":"kea3"}
{
  "server": "kea3",
  "backups": [
    {
      "id": "2026-12-23T07-29-46-276Z-3c49f7.json",
      "createdAt": "2026-12-23T07:29:46.276Z",
      "service": "dhcp4",
      "hash": "e5396479cb5e3b597553a1ca2b01c8bfc0c01ea5073384867a662fec86bf565e"
    },
    {
      "id": "2026-12-23T07-29-46-248Z-edbc3f.json",
      "createdAt": "2026-12-23T07:29:46.248Z",
      "service": "dhcp4",
      "hash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
    },
    {
      "id": "2026-12-23T07-29-46-206Z-3e050e.json",
      "createdAt": "2026-12-23T07:29:46.206Z",
      "service": "dhcp4",
      "hash": "af53f93dee2baa2a5f8be82c94097e43aba7a838f16c5354bf56a8fb04f1db2e"
    },
    {
      "id": "2026-12-23T07-29-46-180Z-3993b8.json",
      "createdAt": "2026-12-23T07:29:46.180Z",
      "service": "dhcp4",
      "hash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
    },
    {
      "id": "2026-12-23T07-29-46-154Z-304d80.json",
      "createdAt": "2026-12-23T07:29:46.154Z",
      "service": "dhcp4",
      "hash": "02c521dc4fdbf0ee951c878f24883d95f3d1cb8174d2602e404926878326aa90"
    },
    {
      "id": "2026-12-23T07-29-46-130Z-cfb6a0.json",
      "createdAt": "2026-12-23T07:29:46.130Z",
      "service": "dhcp4",
      "hash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
    },
    {
      "id": "2026-12-23T07-29-46-088Z-133c8d.json",
      "createdAt": "2026-12-23T07:29:46.088Z",
      "service": "dhcp4",
      "hash": "1e923cb1a8291aa00a3091507e7cd89e5859803ffb88a3778db14fee677316aa"
    },
    {
      "id": "2026-12-23T07-29-46-054Z-09e8df.json",
      "createdAt": "2026-12-23T07:29:46.054Z",
      "service": "dhcp4",
      "hash": "44cd3e5edf329d6e8a4a93c25f0f31c31886b32657a35d8db03875e31596ee7a"
    },
    {
      "id": "2026-12-23T07-29-46-007Z-5feade.json",
      "createdAt": "2026-12-23T07:29:46.007Z",
      "service": "dhcp4",
      "hash": "9f68254e1deb4a8c8d7d7c660446ca8427563233bba55aa11c3e5582d2c68268"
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
      "services": {
        "ca": {
          "reachable": true,
          "version": "2.6.3",
          "hooks": {
            "lease_cmds": false,
            "host_cmds": false,
            "stat_cmds": false,
            "ha": false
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
    "dhcp-state": {
      "disabled-by-db-connection": [],
      "disabled-by-local-command": [],
      "disabled-by-remote-command": [],
      "disabled-by-user": false,
      "globally-disabled": false
    },
    "multi-threading-enabled": true,
    "packet-queue-size": 64,
    "packet-queue-statistics": [
      0.632121,
      0.0951626,
      0.00995017
    ],
    "pid": 1,
    "reload": 2,
    "sockets": {
      "status": "ready"
    },
    "thread-pool-size": 2,
    "uptime": 2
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
        "198.51.100.100-198.51.100.200"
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

> kea_leases_list {"server":"kea2","service":"dhcp4","subnetId":1,"limit":5}
{
  "server": "kea2",
  "service": "dhcp4",
  "subnetId": 1,
  "state": "any",
  "matched": 5,
  "returned": 5,
  "leases": [
    {
      "ip": "198.51.100.100",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "ae:ae:e0:8b:36:59",
      "clientId": "01:ae:ae:e0:8b:36:59",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "198.51.100.101",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "66:0a:bf:b8:45:d4",
      "clientId": "01:66:0a:bf:b8:45:d4",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "198.51.100.102",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "4a:29:dd:2e:5d:09",
      "clientId": "01:4a:29:dd:2e:5d:09",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "198.51.100.103",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "da:13:ba:19:c5:a2",
      "clientId": "01:da:13:ba:19:c5:a2",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
    },
    {
      "ip": "198.51.100.104",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:45.000Z",
      "mac": "06:0b:76:97:3f:ea",
      "clientId": "01:06:0b:76:97:3f:ea",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1798010985
    }
  ]
}

> kea_lease_find {"server":"kea2","service":"dhcp4","ip":"198.51.100.100"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "ip": "198.51.100.100"
  },
  "count": 1,
  "leases": [
    {
      "ip": "198.51.100.100",
      "subnetId": 1,
      "state": "default",
      "stateCode": 0,
      "expiresAt": "2026-12-23T07:59:44.000Z",
      "mac": "ae:ae:e0:8b:36:59",
      "clientId": "01:ae:ae:e0:8b:36:59",
      "prefix": "198.51.100.0/24",
      "validLifetime": 1800,
      "cltt": 1798010984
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
    "198.51.100.100-198.51.100.200"
  ],
  "usedLeases": 5,
  "usedReservations": 1,
  "free": [
    "198.51.100.105",
    "198.51.100.106",
    "198.51.100.107"
  ]
}

> kea_reservation_add {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.105","mac":"02:00:00:00:aa:02","hostname":"mcp-e2e-kea2"}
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
      "ip-address": "198.51.100.105",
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
  "confirmToken": "<token>",
  "expiresAt": "2026-12-23T07:39:46.346Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_add {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.105","mac":"02:00:00:00:aa:02","hostname":"mcp-e2e-kea2","dryRun":false,"confirmToken":"<token>"}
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
    "ip": "198.51.100.105",
    "mac": "02:00:00:00:aa:02",
    "hostname": "mcp-e2e-kea2"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-23T07-29-46-360Z-bbf21f.json",
    "verify": {
      "applied": true,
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
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-23T07-29-46-360Z-bbf21f.json"
}

> kea_reservation_get {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.105"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "198.51.100.105"
  },
  "count": 1,
  "reservations": [
    {
      "subnetId": 1,
      "ip": "198.51.100.105",
      "mac": "02:00:00:00:aa:02",
      "hostname": "mcp-e2e-kea2"
    }
  ]
}

> kea_reservation_update {"server":"kea2","service":"dhcp4","subnetId":1,"identify":{"ip":"198.51.100.105"},"changes":{"hostname":"mcp-e2e-kea2-updated"}}
{
  "dryRun": true,
  "server": "kea2",
  "service": "dhcp4",
  "tool": "kea_reservation_update",
  "action": "update",
  "subnetId": 1,
  "path": "config",
  "planned": {
    "reservation": {
      "boot-file-name": "",
      "client-classes": [],
      "hostname": "mcp-e2e-kea2-updated",
      "hw-address": "02:00:00:00:aa:02",
      "ip-address": "198.51.100.105",
      "next-server": "0.0.0.0",
      "option-data": [],
      "server-hostname": ""
    },
    "existing": {
      "ip": "198.51.100.105",
      "mac": "02:00:00:00:aa:02",
      "hostname": "mcp-e2e-kea2"
    }
  },
  "conflicts": [],
  "commands": [
    {
      "command": "config-test",
      "arguments": "<configuration with update reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-set",
      "arguments": "<configuration with update reservation at Dhcp4.subnet4[id=1].reservations>"
    },
    {
      "command": "config-write",
      "arguments": {}
    }
  ],
  "confirmToken": "<token>",
  "expiresAt": "2026-12-23T07:39:46.398Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_update {"server":"kea2","service":"dhcp4","subnetId":1,"identify":{"ip":"198.51.100.105"},"changes":{"hostname":"mcp-e2e-kea2-updated"},"dryRun":false,"confirmToken":"<token>"}
{
  "dryRun": false,
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "tool": "kea_reservation_update",
  "action": "update",
  "subnetId": 1,
  "path": "config",
  "before": {
    "ip": "198.51.100.105",
    "mac": "02:00:00:00:aa:02",
    "hostname": "mcp-e2e-kea2"
  },
  "after": {
    "ip": "198.51.100.105",
    "mac": "02:00:00:00:aa:02",
    "hostname": "mcp-e2e-kea2-updated"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-23T07-29-46-417Z-4d4065.json",
    "verify": {
      "applied": true,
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
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-23T07-29-46-417Z-4d4065.json"
}

> kea_reservation_get {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.105"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "198.51.100.105"
  },
  "count": 1,
  "reservations": [
    {
      "subnetId": 1,
      "ip": "198.51.100.105",
      "mac": "02:00:00:00:aa:02",
      "hostname": "mcp-e2e-kea2-updated"
    }
  ]
}

> kea_reservation_delete {"server":"kea2","service":"dhcp4","subnetId":1,"identify":{"ip":"198.51.100.105"}}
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
      "ip-address": "198.51.100.105"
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
  "confirmToken": "<token>",
  "expiresAt": "2026-12-23T07:39:46.446Z",
  "note": "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed."
}

> kea_reservation_delete {"server":"kea2","service":"dhcp4","subnetId":1,"identify":{"ip":"198.51.100.105"},"dryRun":false,"confirmToken":"<token>"}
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
    "ip": "198.51.100.105",
    "mac": "02:00:00:00:aa:02",
    "hostname": "mcp-e2e-kea2-updated"
  },
  "after": {
    "ip-address": "198.51.100.105"
  },
  "result": {
    "command": "config-set",
    "result": 0,
    "backupId": "2026-12-23T07-29-46-456Z-e2b605.json",
    "verify": {
      "applied": true,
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
      "persist": {
        "requested": true,
        "ok": true,
        "result": 0
      }
    }
  },
  "backupId": "2026-12-23T07-29-46-456Z-e2b605.json"
}

> kea_reservation_get {"server":"kea2","service":"dhcp4","subnetId":1,"ip":"198.51.100.105"}
{
  "server": "kea2",
  "service": "dhcp4",
  "query": {
    "subnetId": 1,
    "ip": "198.51.100.105"
  },
  "count": 0,
  "reservations": []
}

> kea_config_plan {"server":"kea2","service":"dhcp4","patch":[{"op":"add","path":"/Dhcp4/definitely-invalid-parameter","value":true}]}
Error: config-test rejected the change: unsupported global configuration parameter: definitely-invalid-parameter (<wire>:0:562)

> kea_config_plan {"server":"kea2","service":"dhcp4","ops":[{"type":"set_lifetime","lifetime":2400}]}
{
  "server": "kea2",
  "service": "dhcp4",
  "planId": "0317449763582747d74ae2de",
  "baseHash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "diff": [
    "~ /Dhcp4/subnet4/0/max-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/min-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/valid-lifetime: 1800 -> 2400"
  ],
  "risks": [],
  "expiresAt": "2026-12-23T07:59:46.498Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea2","service":"dhcp4","planId":"0317449763582747d74ae2de","persist":true}
{
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "planId": "0317449763582747d74ae2de",
  "backupId": "2026-12-23T07-29-46-501Z-129f33.json",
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
  "afterHash": "d1fa74d4aea48e6413ee77665f970e47c1db54661db2264fcd0ee8b079e36aad"
}

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
2400

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.subnet4.0.valid-lifetime"}
2400

> kea_config_rollback {"server":"kea2","service":"dhcp4","backupId":"2026-12-23T07-29-46-501Z-129f33.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-23T07-29-46-501Z-129f33.json",
  "server": "kea2",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-23T07-29-46-538Z-3583a6.json",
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
  "afterHash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
}

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
1800

> kea_config_plan {"server":"kea2","service":"dhcp4","ops":[{"type":"set_lifetime","subnetId":1,"lifetime":2400}]}
{
  "server": "kea2",
  "service": "dhcp4",
  "planId": "1df1bdf16057685a72342094",
  "baseHash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "diff": [
    "~ /Dhcp4/subnet4/0/max-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/min-valid-lifetime: 1800 -> 2400",
    "~ /Dhcp4/subnet4/0/valid-lifetime: 1800 -> 2400"
  ],
  "risks": [],
  "expiresAt": "2026-12-23T07:59:46.576Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea2","service":"dhcp4","planId":"1df1bdf16057685a72342094","persist":true}
{
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "planId": "1df1bdf16057685a72342094",
  "backupId": "2026-12-23T07-29-46-580Z-1864a8.json",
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
  "afterHash": "cd3706f06dac6e9c01d3267d8a03b1c35b96fdf589901771274b8dfb462b71a2"
}

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.valid-lifetime"}
1800

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.subnet4.0.valid-lifetime"}
2400

> kea_config_rollback {"server":"kea2","service":"dhcp4","backupId":"2026-12-23T07-29-46-580Z-1864a8.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-23T07-29-46-580Z-1864a8.json",
  "server": "kea2",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-23T07-29-46-608Z-db7a76.json",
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
  "afterHash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
}

> kea_config_get {"server":"kea2","service":"dhcp4","path":"Dhcp4.subnet4.0.valid-lifetime"}
1800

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
        "198.51.100.100-198.51.100.200"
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

> kea_config_plan {"server":"kea2","service":"dhcp4","ops":[{"type":"add_subnet","id":2,"subnet":"203.0.113.0/24","pools":["203.0.113.10 - 203.0.113.20"],"options":{"routers":"203.0.113.1"}}]}
{
  "server": "kea2",
  "service": "dhcp4",
  "planId": "cdad90a7004fabf35dc907ca",
  "baseHash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee",
  "configTest": {
    "ok": true,
    "result": 0,
    "text": "Configuration seems sane. Control-socket, hook-libraries, and D2 configuration were sanity checked, but not applied."
  },
  "diff": [
    "+ /Dhcp4/subnet4/1: {\"id\":2,\"subnet\":\"203.0.113.0/24\",\"pools\":[{\"pool\":\"203.0.113.10 - 203.0.113.20\"}],\"option-data\":[{\"name\":\"routers\",\"data\":\"203.0.113.1\"}]}"
  ],
  "risks": [],
  "expiresAt": "2026-12-23T07:59:46.648Z",
  "next": "call kea_config_apply with this planId (persist defaults to true)"
}

> kea_config_apply {"server":"kea2","service":"dhcp4","planId":"cdad90a7004fabf35dc907ca","persist":true}
{
  "applied": true,
  "server": "kea2",
  "service": "dhcp4",
  "planId": "cdad90a7004fabf35dc907ca",
  "backupId": "2026-12-23T07-29-46-652Z-956070.json",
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
  "afterHash": "203e7a6c1d45762e26f86acfa194ef679c4511535d96607592490baa8e2c3059"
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
        "198.51.100.100-198.51.100.200"
      ],
      "reservations": 1,
      "utilization": {
        "total": 101,
        "assigned": 5,
        "declined": 0,
        "free": 96,
        "percent": 5
      }
    },
    {
      "id": 2,
      "subnet": "203.0.113.0/24",
      "pools": [
        "203.0.113.10-203.0.113.20"
      ],
      "reservations": 0,
      "utilization": {
        "total": 11,
        "assigned": 0,
        "declined": 0,
        "free": 11,
        "percent": 0
      }
    }
  ]
}

> kea_config_rollback {"server":"kea2","service":"dhcp4","backupId":"2026-12-23T07-29-46-652Z-956070.json","persist":true}
{
  "applied": true,
  "rolledBackTo": "2026-12-23T07-29-46-652Z-956070.json",
  "server": "kea2",
  "service": "dhcp4",
  "backupBeforeRollback": "2026-12-23T07-29-46-682Z-385d20.json",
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
  "afterHash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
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
        "198.51.100.100-198.51.100.200"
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

> kea_config_backups {"server":"kea2"}
{
  "server": "kea2",
  "backups": [
    {
      "id": "2026-12-23T07-29-46-682Z-385d20.json",
      "createdAt": "2026-12-23T07:29:46.682Z",
      "service": "dhcp4",
      "hash": "203e7a6c1d45762e26f86acfa194ef679c4511535d96607592490baa8e2c3059"
    },
    {
      "id": "2026-12-23T07-29-46-652Z-956070.json",
      "createdAt": "2026-12-23T07:29:46.652Z",
      "service": "dhcp4",
      "hash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
    },
    {
      "id": "2026-12-23T07-29-46-608Z-db7a76.json",
      "createdAt": "2026-12-23T07:29:46.608Z",
      "service": "dhcp4",
      "hash": "cd3706f06dac6e9c01d3267d8a03b1c35b96fdf589901771274b8dfb462b71a2"
    },
    {
      "id": "2026-12-23T07-29-46-580Z-1864a8.json",
      "createdAt": "2026-12-23T07:29:46.580Z",
      "service": "dhcp4",
      "hash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
    },
    {
      "id": "2026-12-23T07-29-46-538Z-3583a6.json",
      "createdAt": "2026-12-23T07:29:46.538Z",
      "service": "dhcp4",
      "hash": "d1fa74d4aea48e6413ee77665f970e47c1db54661db2264fcd0ee8b079e36aad"
    },
    {
      "id": "2026-12-23T07-29-46-501Z-129f33.json",
      "createdAt": "2026-12-23T07:29:46.501Z",
      "service": "dhcp4",
      "hash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
    },
    {
      "id": "2026-12-23T07-29-46-456Z-e2b605.json",
      "createdAt": "2026-12-23T07:29:46.456Z",
      "service": "dhcp4",
      "hash": "7b8ff966f1f43767d13500ff97c29097112609f9bf26d8641c31838f2c9c743f"
    },
    {
      "id": "2026-12-23T07-29-46-417Z-4d4065.json",
      "createdAt": "2026-12-23T07:29:46.417Z",
      "service": "dhcp4",
      "hash": "1985addc2b6c0b5124844362c943f5a9774bb390b893a2d60d4014746e8b458b"
    },
    {
      "id": "2026-12-23T07-29-46-360Z-bbf21f.json",
      "createdAt": "2026-12-23T07:29:46.360Z",
      "service": "dhcp4",
      "hash": "667c844788f1571bddceacdb062be5dc8534b1d87df95b22f8b2067415cac6ee"
    }
  ]
}

audit log entries: 88

All end-to-end checks passed for kea3 and kea2.
```
