import assert from "node:assert/strict";
import test from "node:test";
import { isSecretKey, redactSecrets, REDACTED } from "../src/redact.js";

test("secret key detection", () => {
  for (const key of ["password", "user-password", "secret", "token", "key", "api-key", "PASSWORD"]) {
    assert.equal(isSecretKey(key), true, key);
  }
  for (const key of ["user", "subnet", "interface", "user-context"]) {
    assert.equal(isSecretKey(key), false, key);
  }
});

test("redacts secrets recursively including user-context", () => {
  const input = {
    Dhcp4: {
      "user-context": { password: "pw", "api-key": "k", token: "t", secret: "s", note: "keep" },
      "control-socket": { "socket-name": "/run/kea.sock" },
      subnet4: [{ id: 1, subnet: "192.0.2.0/24", "client-class": "default" }],
      "hooks-libraries": [{ library: "/usr/lib/kea/hooks/lease_cmds.so", parameters: { token: "abc" } }],
    },
  };
  const result = redactSecrets(input);
  const dhcp4 = result.Dhcp4;
  assert.equal(dhcp4["user-context"].password, REDACTED);
  assert.equal(dhcp4["user-context"]["api-key"], REDACTED);
  assert.equal(dhcp4["user-context"].token, REDACTED);
  assert.equal(dhcp4["user-context"].secret, REDACTED);
  assert.equal(dhcp4["user-context"].note, "keep");
  assert.equal(dhcp4["control-socket"]["socket-name"], "/run/kea.sock");
  assert.equal(dhcp4.subnet4[0]?.subnet, "192.0.2.0/24");
  assert.equal(dhcp4["hooks-libraries"][0]?.parameters.token, REDACTED);
  // original is untouched
  assert.equal(input.Dhcp4["user-context"].password, "pw");
});

test("primitive values are returned unchanged", () => {
  assert.equal(redactSecrets("text"), "text");
  assert.equal(redactSecrets(42), 42);
  assert.equal(redactSecrets(null), null);
});
