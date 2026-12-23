# Security

This project talks to the ISC Kea management API and can change the running
configuration when write tools are enabled. Treat Kea credentials and backup
files as sensitive.

## Credentials handling

- Prefer `auth.passwordEnv` in the JSON config file. The password stays in the
  environment; `auth.password` is accepted but puts the secret in the config
  file.
- Passwords are never logged. Error messages redact endpoint URLs that contain
  embedded credentials.
- `kea_config_get` replaces values for keys containing `password`, `secret`,
  `key` or `token` with `[REDACTED]`, including inside `user-context`. Keys
  with other names are not detected.
- Audit log entries redact secret-looking argument keys and never contain the
  basic auth password.
- TLS: configure `tls.ca` for HTTPS. `tls.insecure: true` disables certificate
  verification and is not recommended.

## Write safety

- Read-only is the default. Write tools are only registered when
  `allowWrites: true` or `KEA_ALLOW_WRITES=1`.
- Reservation writes require a dry run first and a `confirmToken` (HMAC over
  normalized arguments and current state, 10 minute expiry). The apply is
  rejected if the arguments or state changed, or if conflicts exist.
- Configuration changes require `kea_config_plan` (`config-test` must pass) and
  are rejected if the configuration changed since planning. Apply verifies
  `status-get` and the `config-get` hash against the hash from `config-set`, and
  automatically restores the backup on failed verification.
- Every `config-set` is preceded by a backup.
- Configuration backups and the audit log are created with mode `0600` where
  the file is created by this process. Backups contain the full configuration
  including any secrets, so restrict access to the backup directory
  (`backupDir` / `KEA_BACKUP_DIR`) and audit log path.
- Confirm tokens and plans are stored in memory in the server process with a
  random per-process secret. Restarting the server invalidates pending plans,
  and tokens expire after 10 minutes.

## Reporting

Report security issues privately through the GitHub repository security
advisory feature rather than a public issue with exploit details.
