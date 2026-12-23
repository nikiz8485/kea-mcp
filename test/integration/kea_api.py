#!/usr/bin/env python3
"""Small Kea API helper used by the integration scripts.

Uses only the Python standard library. Supports Kea 3 direct HTTP control
sockets ("kea3") and Kea 2 Control Agent with service "dhcp4" ("kea2").
"""

import base64
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request

SECRET_KEY_PARTS = ("password", "secret", "token", "key")

COMMANDS = [
    "version-get",
    "list-commands",
    "status-get",
    "config-get",
    "lease4-get-all",
    "lease4-get",
    "lease4-get-by-hw-address",
    "lease4-get-page",
    "stat-lease4-get",
    "statistic-get-all",
    "reservation-get",
    "reservation-get-page",
    "config-test",
    "config-test-invalid",
]


def request(kind, url, user, password, command, arguments=None, timeout=10):
    payload = {"command": command}
    if kind == "kea2":
        payload["service"] = ["dhcp4"]
    if arguments is not None:
        payload["arguments"] = arguments
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url, data=data, method="POST",
        headers={"Content-Type": "application/json"},
    )
    token = base64.b64encode(f"{user}:{password}".encode("utf-8")).decode("ascii")
    req.add_header("Authorization", "Basic " + token)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        body = resp.read().decode("utf-8")
    return body, json.loads(body)


def unwrap(parsed):
    if isinstance(parsed, list):
        if not parsed:
            raise RuntimeError("empty response array")
        return parsed[0]
    return parsed


def result_text(parsed):
    entry = unwrap(parsed)
    return entry.get("result"), entry.get("text", "")


def lease_count(kind, url, user, password):
    _, parsed = request(kind, url, user, password, "lease4-get-all")
    result, text = result_text(parsed)
    entry = unwrap(parsed)
    if result == 3:
        return 0
    if result != 0:
        raise RuntimeError(f"lease4-get-all failed: result={result} text={text}")
    leases = (entry.get("arguments") or {}).get("leases") or []
    return len(leases)


def lease_list(kind, url, user, password):
    _, parsed = request(kind, url, user, password, "lease4-get-all")
    result, text = result_text(parsed)
    if result == 3:
        return []
    if result != 0:
        raise RuntimeError(f"lease4-get-all failed: result={result} text={text}")
    return (unwrap(parsed).get("arguments") or {}).get("leases") or []


def list_commands(kind, url, user, password):
    _, parsed = request(kind, url, user, password, "list-commands")
    entry = unwrap(parsed)
    args = entry.get("arguments")
    if isinstance(args, dict):
        args = args.get("commands") or []
    commands = []
    for item in args or []:
        if isinstance(item, str):
            commands.append(item)
        elif isinstance(item, dict) and "command" in item:
            commands.append(item["command"])
    return commands


def version(kind, url, user, password):
    _, parsed = request(kind, url, user, password, "version-get")
    result, text = result_text(parsed)
    if result != 0:
        raise RuntimeError(f"version-get failed: result={result} text={text}")
    entry = unwrap(parsed)
    args = entry.get("arguments") or {}
    return args.get("extended") or args.get("version") or "unknown"


def redact(value):
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            lower = key.lower()
            if isinstance(item, (dict, list)):
                out[key] = redact(item)
            elif any(part in lower for part in SECRET_KEY_PARTS):
                out[key] = "REDACTED"
            else:
                out[key] = item
        return out
    if isinstance(value, list):
        return [redact(item) for item in value]
    return value


def cmd_wait(args):
    kind, url, user, password = args
    deadline = time.time() + 90
    last_error = ""
    while time.time() < deadline:
        try:
            _, parsed = request(kind, url, user, password, "status-get", timeout=5)
            result, text = result_text(parsed)
            if result == 0:
                ver = version(kind, url, user, password)
                print(f"{kind}: API ready (version {ver})")
                return
            last_error = f"status-get result={result} text={text}"
        except Exception as exc:  # noqa: BLE001 - retry until timeout
            last_error = str(exc)
        time.sleep(2)
    sys.stderr.write(f"{kind}: API not ready at {url}: {last_error}\n")
    sys.exit(1)


def cmd_wait_leases(args):
    kind, url, user, password, minimum = args
    minimum = int(minimum)
    deadline = time.time() + 120
    last = None
    while time.time() < deadline:
        try:
            count = lease_count(kind, url, user, password)
            last = count
            if count >= minimum:
                print(f"{kind}: {count} leases generated")
                return
        except Exception as exc:  # noqa: BLE001 - retry until timeout
            last = str(exc)
        time.sleep(2)
    sys.stderr.write(
        f"{kind}: expected at least {minimum} leases, last value: {last}\n"
    )
    sys.exit(1)


def cmd_summary(args):
    kind, url, user, password = args
    ver = version(kind, url, user, password)
    commands = list_commands(kind, url, user, password)
    count = lease_count(kind, url, user, password)
    lease_cmds = "lease4-get-all" in commands
    host_cmds = "reservation-get" in commands
    stat_cmds = "stat-lease4-get" in commands
    print(
        f"{kind}: version={ver} leases={count} "
        f"lease_cmds={'yes' if lease_cmds else 'no'} "
        f"host_cmds={'yes' if host_cmds else 'no'} "
        f"stat_cmds={'yes' if stat_cmds else 'no'}"
    )


def capture(kind, url, user, password, outdir):
    os.makedirs(outdir, exist_ok=True)

    _, parsed_cfg = request(kind, url, user, password, "config-get")
    cfg_result, cfg_text = result_text(parsed_cfg)
    if cfg_result != 0:
        raise RuntimeError(f"config-get failed: result={cfg_result} text={cfg_text}")
    # config-test rejects the "hash" key that config-get adds
    config_obj = {
        key: value
        for key, value in (unwrap(parsed_cfg).get("arguments") or {}).items()
        if key != "hash"
    }

    leases = lease_list(kind, url, user, password)
    if not leases:
        raise RuntimeError("no leases found; run up.sh and wait for DHCP clients")
    lease = sorted(leases, key=lambda item: item.get("ip-address", ""))[0]
    lease_ip = lease["ip-address"]
    hw_address = lease.get("hw-address") or ""
    subnet_id = lease.get("subnet-id", 1)
    if not hw_address:
        raise RuntimeError("selected lease has no hw-address")

    reservation_ip = "192.0.2.50" if kind == "kea3" else "198.51.100.50"

    results = {}
    for name in COMMANDS:
        command = "config-test" if name.startswith("config-test") else name
        if name == "version-get":
            arguments = None
        elif name == "list-commands":
            arguments = None
        elif name == "status-get":
            arguments = None
        elif name == "config-get":
            arguments = None
        elif name == "lease4-get-all":
            arguments = None
        elif name == "lease4-get":
            arguments = {"ip-address": lease_ip}
        elif name == "lease4-get-by-hw-address":
            arguments = {"hw-address": hw_address}
        elif name == "lease4-get-page":
            arguments = {"from": "start", "limit": 2}
        elif name == "stat-lease4-get":
            arguments = None
        elif name == "statistic-get-all":
            arguments = {}
        elif name == "reservation-get":
            arguments = {"subnet-id": subnet_id, "ip-address": reservation_ip}
        elif name == "reservation-get-page":
            arguments = {"subnet-id": subnet_id, "limit": 10}
        elif name == "config-test":
            arguments = config_obj
        elif name == "config-test-invalid":
            arguments = {
                "Dhcp4": {
                    "interfaces-config": {"interfaces": "not-a-list"},
                    "definitely-invalid-parameter": True,
                }
            }
        else:
            raise RuntimeError(f"unhandled command {name}")

        _, parsed = request(kind, url, user, password, command, arguments)
        redacted = redact(parsed)
        text = json.dumps(redacted, indent=2) + "\n"
        if password and password in text:
            raise RuntimeError(f"secret value leaked into {name}.json")
        path = os.path.join(outdir, f"{name}.json")
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(text)
        result, response_text = result_text(redacted)
        results[name] = (result, response_text)
        print(f"  {name}: result={result} {response_text}")

    valid_result = results["config-test"][0]
    invalid_result = results["config-test-invalid"][0]
    if valid_result != 0:
        raise RuntimeError(f"valid config-test returned result {valid_result}")
    if invalid_result == 0:
        raise RuntimeError("invalid config-test returned result 0")

    lease_get_result = results["lease4-get"][0]
    if lease_get_result != 0:
        raise RuntimeError(f"lease4-get returned result {lease_get_result}")
    hw_get_result = results["lease4-get-by-hw-address"][0]
    if hw_get_result != 0:
        raise RuntimeError(
            f"lease4-get-by-hw-address returned result {hw_get_result}"
        )
    return results


def cmd_capture(args):
    kind, _fixture_version, url, user, password, outdir = args
    print(f"{kind}: capturing fixtures into {outdir}")
    capture(kind, url, user, password, outdir)


def check_redacted_files(fixture_dir):
    files = sorted(f for f in os.listdir(fixture_dir) if f.endswith(".json"))
    for filename in files:
        path = os.path.join(fixture_dir, filename)
        with open(path, encoding="utf-8") as handle:
            text = handle.read()
        parsed = json.loads(text)
        check_secret_structure(parsed, filename)
    return files


def check_secret_structure(value, filename):
    if isinstance(value, dict):
        for key, item in value.items():
            lower = key.lower()
            if any(part in lower for part in SECRET_KEY_PARTS) and not isinstance(
                item, (dict, list)
            ):
                if item != "REDACTED":
                    raise RuntimeError(
                        f"{filename}: secret field '{key}' is not redacted"
                    )
            check_secret_structure(item, filename)
    elif isinstance(value, list):
        for item in value:
            check_secret_structure(item, filename)


def cmd_verify(args):
    kind, fixture_version, url, user, password, fixtures_root = args
    tmpdir = tempfile.mkdtemp(prefix="kea-fixtures-")
    try:
        print(f"{kind}: verifying live API responses")
        capture(kind, url, user, password, tmpdir)
        live_files = set(os.listdir(tmpdir))
        expected = {f"{name}.json" for name in COMMANDS}
        missing = expected - live_files
        if missing:
            raise RuntimeError(f"missing live responses: {sorted(missing)}")
        check_redacted_files(tmpdir)

        committed = os.path.join(fixtures_root, fixture_version)
        if not os.path.isdir(committed):
            print(
                f"{kind}: committed fixtures not present at {committed}; "
                "run capture-fixtures.sh with Docker to create them"
            )
            return
        committed_files = set(
            f for f in os.listdir(committed) if f.endswith(".json")
        )
        if not committed_files:
            print(
                f"{kind}: no committed fixture files in {committed}; "
                "run capture-fixtures.sh with Docker to create them"
            )
            return
        missing_committed = expected - committed_files
        if missing_committed:
            raise RuntimeError(
                f"committed fixtures missing files: {sorted(missing_committed)}"
            )
        check_redacted_files(committed)
        print(
            f"{kind}: verified {len(live_files)} live responses and "
            f"{len(committed_files)} committed fixture files"
        )
    finally:
        for name in os.listdir(tmpdir):
            os.unlink(os.path.join(tmpdir, name))
        os.rmdir(tmpdir)


def main():
    if len(sys.argv) < 2:
        sys.stderr.write(
            "usage: kea_api.py <wait|wait-leases|summary|capture|verify> ...\n"
        )
        sys.exit(2)
    command = sys.argv[1]
    args = sys.argv[2:]
    try:
        if command == "wait" and len(args) == 4:
            cmd_wait(args)
        elif command == "wait-leases" and len(args) == 5:
            cmd_wait_leases(args)
        elif command == "summary" and len(args) == 4:
            cmd_summary(args)
        elif command == "capture" and len(args) == 6:
            cmd_capture(args)
        elif command == "verify" and len(args) == 6:
            cmd_verify(args)
        else:
            sys.stderr.write(f"invalid arguments for {command}\n")
            sys.exit(2)
    except urllib.error.HTTPError as exc:
        sys.stderr.write(f"HTTP error {exc.code} from Kea API\n")
        sys.exit(1)
    except urllib.error.URLError as exc:
        sys.stderr.write(f"connection error: {exc.reason}\n")
        sys.exit(1)
    except Exception as exc:  # noqa: BLE001 - report clear message
        sys.stderr.write(f"error: {exc}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()
