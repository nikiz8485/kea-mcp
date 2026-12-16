import { KeaCommandError } from "./client.js";

export type HookName = "lease_cmds" | "host_cmds" | "stat_cmds";

const HOOK_INFO: Record<HookName, { library: string; purpose: string }> = {
  lease_cmds: { library: "/usr/lib/kea/hooks/libdhcp_lease_cmds.so", purpose: "lease lookup and listing" },
  host_cmds: { library: "/usr/lib/kea/hooks/libdhcp_host_cmds.so", purpose: "host reservation commands" },
  stat_cmds: { library: "/usr/lib/kea/hooks/libdhcp_stat_cmds.so", purpose: "subnet utilization statistics" },
};

export function hookHint(hook: HookName): string {
  const info = HOOK_INFO[hook];
  return (
    `command not supported: the ${hook} hook library is not loaded, so ${info.purpose} is not available. ` +
    `Load the hook by adding {"hooks-libraries":[{"library":"${info.library}"}]} to the daemon configuration and restart Kea ` +
    `(on Kea 2.x from packages the hooks path is often /usr/local/lib/kea/hooks/).`
  );
}

export function isUnsupportedHookError(error: unknown): boolean {
  return error instanceof KeaCommandError && error.result === 2;
}

/** Runs a Kea command and replaces "unsupported" errors with hook guidance. */
export async function withHookHint<T>(hook: HookName, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isUnsupportedHookError(error)) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`${hookHint(hook)} Kea detail: ${detail}`);
    }
    throw error;
  }
}
