import { randomBytes } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveServerName } from "../config.js";
import {
  analyzeRisks,
  applyHighLevelOps,
  OPTION_NAMES,
  type HighLevelOp,
} from "../kea/change.js";
import {
  applyConfigWithRollback,
  listBackups,
  readBackup,
  runConfigTest,
  saveBackup,
} from "../kea/configflow.js";
import {
  fetchAllLeases,
  fetchConfigArguments,
  normalizeLease,
  type ToolService,
} from "../kea/data.js";
import { isUnsupportedHookError } from "../kea/hooks.js";
import { applyJsonPatch, diffJson, hashJson } from "../kea/json.js";
import { compactJson, defineTool, type ToolContext } from "./types.js";

const PLAN_TTL_MS = 30 * 60 * 1000;

const serverSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Configured server name. Defaults to the only server or \"main\".");
const serviceSchema = z
  .enum(["dhcp4", "dhcp6"])
  .optional()
  .describe("Kea daemon: dhcp4 (default) or dhcp6.");

const optionNameSchema = z.enum(OPTION_NAMES);

const optionValuesSchema = z
  .object({
    routers: z.string().optional(),
    "domain-name-servers": z.string().optional(),
    "domain-name": z.string().optional(),
    "ntp-servers": z.string().optional(),
  })
  .strict();

const highLevelOpSchema = z.union([
  z
    .object({
      type: z.literal("add_subnet"),
      id: z.number().int().nonnegative().optional(),
      subnet: z.string().min(1),
      pools: z.array(z.string().min(1)).optional(),
      options: optionValuesSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("edit_pool"),
      subnetId: z.number().int().nonnegative(),
      pools: z.array(z.string().min(1)).min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_option"),
      subnetId: z.number().int().nonnegative().optional(),
      name: optionNameSchema,
      value: z.string().min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_lifetime"),
      subnetId: z.number().int().nonnegative().optional(),
      lifetime: z.number().int().min(1),
    })
    .strict(),
]);

function serviceOf(value: "dhcp4" | "dhcp6" | undefined): ToolService {
  return value ?? "dhcp4";
}

function prunePlans(ctx: ToolContext, now: number): void {
  for (const [id, plan] of ctx.state.plans) {
    if (plan.expiresAt <= now) ctx.state.plans.delete(id);
  }
  if (ctx.state.plans.size > 50) {
    const oldest = [...ctx.state.plans.entries()].sort(
      (a, b) => a[1].createdAt - b[1].createdAt,
    );
    for (const [id] of oldest.slice(0, ctx.state.plans.size - 50)) {
      ctx.state.plans.delete(id);
    }
  }
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  defineTool(server, ctx, {
    name: "kea_config_plan",
    title: "Plan a Kea configuration change",
    description:
      "Read-only planning of a configuration change. Supply JSON Patch ops (RFC 6902) against the config-get result (paths start with /Dhcp4 or /Dhcp6) and/or high-level ops: add_subnet, edit_pool, set_option (routers, domain-name-servers, domain-name, ntp-servers), set_lifetime. Runs config-test, shows a readable diff and risk notes, and returns a planId bound to the current configuration hash. Invalid configurations are rejected.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      patch: z
        .array(z.unknown())
        .optional()
        .describe("RFC 6902 JSON Patch operations against the config-get document."),
      ops: z.array(highLevelOpSchema).optional().describe("High-level configuration operations."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const patch = args.patch;
      const ops = args.ops as HighLevelOp[] | undefined;
      if (
        (patch === undefined || patch.length === 0) &&
        (ops === undefined || ops.length === 0)
      ) {
        throw new Error("provide a non-empty patch or ops array");
      }
      const client = ctx.client(serverName);
      const base = await fetchConfigArguments(client, service);

      let proposed: Record<string, unknown>;
      if (patch !== undefined && patch.length > 0) {
        const patched = applyJsonPatch(base, patch);
        if (patched === null || typeof patched !== "object" || Array.isArray(patched)) {
          throw new Error("JSON Patch result must be a configuration object");
        }
        proposed = patched as Record<string, unknown>;
      } else {
        proposed = base;
      }
      if (ops !== undefined && ops.length > 0) {
        proposed = applyHighLevelOps(proposed, service, ops);
      }

      const diff = diffJson(base, proposed);
      if (diff.length === 0) {
        throw new Error("change does not modify the configuration");
      }

      const configTest = await runConfigTest(client, service, proposed);
      if (!configTest.ok) {
        throw new Error(
          `config-test rejected the change: ${configTest.text ?? `result ${configTest.result}`}`,
        );
      }

      let leases;
      let leaseDataNote: string | undefined;
      try {
        const result = await fetchAllLeases(client, service);
        leases = result.leases.map((lease) => normalizeLease(lease, base, service));
      } catch (error) {
        if (!isUnsupportedHookError(error)) throw error;
        leaseDataNote = "lease_cmds not loaded; lease-based risk checks were skipped";
      }
      const risks = analyzeRisks(base, proposed, service, leases);

      const now = Date.now();
      prunePlans(ctx, now);
      const planId = randomBytes(12).toString("hex");
      const baseHash = hashJson(base);
      const expiresAt = now + PLAN_TTL_MS;
      ctx.state.plans.set(planId, {
        planId,
        server: serverName,
        service,
        baseHash,
        proposed,
        createdAt: now,
        expiresAt,
      });

      return compactJson({
        server: serverName,
        service,
        planId,
        baseHash,
        configTest: {
          ok: true,
          result: configTest.result,
          ...(configTest.text !== undefined ? { text: configTest.text } : {}),
        },
        diff,
        risks,
        ...(leaseDataNote !== undefined ? { riskNote: leaseDataNote } : {}),
        expiresAt: new Date(expiresAt).toISOString(),
        next: "call kea_config_apply with this planId (persist defaults to true)",
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_config_apply",
    title: "Apply a planned Kea configuration change",
    description:
      "Apply a plan from kea_config_plan. Refuses when the current configuration changed since planning. Backs up the current configuration, runs config-set, verifies status-get and the config-get hash against the hash returned by config-set, optionally persists with config-write (default true), and automatically restores the backup when verification fails.",
    write: true,
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      planId: z.string().min(1).describe("planId from kea_config_plan."),
      persist: z
        .boolean()
        .optional()
        .describe("Persist the configuration with config-write (default true)."),
      configFile: z
        .string()
        .min(1)
        .optional()
        .describe("Optional filename argument for config-write on the Kea host."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const plan = ctx.state.plans.get(args.planId);
      if (plan === undefined) {
        throw new Error("unknown or expired planId; run kea_config_plan again");
      }
      const now = Date.now();
      if (plan.expiresAt <= now) {
        ctx.state.plans.delete(args.planId);
        throw new Error("planId expired; run kea_config_plan again");
      }
      if (plan.server !== serverName || plan.service !== service) {
        throw new Error(
          `plan ${args.planId} was created for ${plan.server}/${plan.service}, not ${serverName}/${service}`,
        );
      }

      const client = ctx.client(serverName);
      const current = await fetchConfigArguments(client, service);
      const currentHash = hashJson(current);
      if (currentHash !== plan.baseHash) {
        ctx.state.plans.delete(args.planId);
        throw new Error(
          "configuration changed since the plan was created (hash mismatch); run kea_config_plan again",
        );
      }

      const persist = args.persist ?? true;
      const backup = saveBackup(ctx.config, serverName, service, current);
      const outcome = await applyConfigWithRollback(client, service, plan.proposed, {
        before: current,
        persist,
        ...(args.configFile !== undefined ? { configFile: args.configFile } : {}),
      });
      ctx.state.plans.delete(args.planId);

      const afterHash = outcome.afterHash;
      const summary = {
        applied: outcome.applied,
        configTest: {
          ok: outcome.configTest.ok,
          result: outcome.configTest.result,
          ...(outcome.configTest.text !== undefined ? { text: outcome.configTest.text } : {}),
        },
        ...(outcome.verify !== undefined
          ? {
              verify: {
                statusOk: outcome.verify.statusOk,
                hashMatches: outcome.verify.hashMatches,
                method: outcome.verify.method,
                ...(outcome.verify.error !== undefined ? { error: outcome.verify.error } : {}),
              },
            }
          : {}),
        ...(outcome.persist !== undefined ? { persist: outcome.persist } : {}),
        ...(outcome.rolledBack !== undefined ? { rolledBack: outcome.rolledBack } : {}),
        ...(outcome.rollbackOk !== undefined ? { rollbackOk: outcome.rollbackOk } : {}),
      };
      ctx.audit.log({
        tool: "kea_config_apply",
        server: serverName,
        service,
        args: { planId: args.planId, persist },
        before: { hash: currentHash, backupId: backup.id },
        after: afterHash !== undefined ? { hash: afterHash } : null,
        result: summary,
        applied: outcome.applied,
      });

      if (!outcome.applied) {
        throw new Error(outcome.error ?? "configuration change was not applied");
      }

      const response: Record<string, unknown> = {
        applied: true,
        server: serverName,
        service,
        planId: args.planId,
        backupId: backup.id,
        configTest: summary.configTest,
        verify: summary.verify,
        persisted: outcome.persist,
        afterHash,
      };
      if (outcome.persist !== undefined && outcome.persist.requested && !outcome.persist.ok) {
        response.warning =
          "configuration is running but config-write failed; it may not survive a Kea restart";
      }
      return compactJson(response);
    },
  });

  defineTool(server, ctx, {
    name: "kea_config_backups",
    title: "List Kea configuration backups",
    description:
      "List configuration backups saved before kea_config_apply / kea_config_rollback under the backup directory.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = args.service;
      let backups = listBackups(ctx.config, serverName);
      if (service !== undefined) {
        backups = backups.filter((entry) => entry.service === undefined || entry.service === service);
      }
      return compactJson({
        server: serverName,
        backups: backups.map((entry) => ({
          id: entry.id,
          createdAt: entry.createdAt,
          ...(entry.service !== undefined ? { service: entry.service } : {}),
          ...(entry.hash !== undefined ? { hash: entry.hash } : {}),
        })),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_config_rollback",
    title: "Roll back a Kea configuration backup",
    description:
      "Restore a configuration backup by id: backs up the current configuration, runs config-test, config-set, verification and optional config-write, with automatic restore when verification fails.",
    write: true,
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      backupId: z.string().min(1).describe("Backup id from kea_config_backups."),
      persist: z
        .boolean()
        .optional()
        .describe("Persist the restored configuration with config-write (default true)."),
      configFile: z
        .string()
        .min(1)
        .optional()
        .describe("Optional filename argument for config-write on the Kea host."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const backup = readBackup(ctx.config, serverName, args.backupId);
      const service = serviceOf(args.service ?? backup.service ?? "dhcp4");
      const client = ctx.client(serverName);
      const current = await fetchConfigArguments(client, service);
      const currentHash = hashJson(current);
      const safetyBackup = saveBackup(ctx.config, serverName, service, current);
      const persist = args.persist ?? true;
      const outcome = await applyConfigWithRollback(client, service, backup.config, {
        before: current,
        persist,
        ...(args.configFile !== undefined ? { configFile: args.configFile } : {}),
      });
      const restoredHash = outcome.afterHash;
      const summary = {
        applied: outcome.applied,
        configTest: {
          ok: outcome.configTest.ok,
          result: outcome.configTest.result,
          ...(outcome.configTest.text !== undefined ? { text: outcome.configTest.text } : {}),
        },
        ...(outcome.verify !== undefined
          ? {
              verify: {
                statusOk: outcome.verify.statusOk,
                hashMatches: outcome.verify.hashMatches,
                method: outcome.verify.method,
                ...(outcome.verify.error !== undefined ? { error: outcome.verify.error } : {}),
              },
            }
          : {}),
        ...(outcome.persist !== undefined ? { persist: outcome.persist } : {}),
        ...(outcome.rolledBack !== undefined ? { rolledBack: outcome.rolledBack } : {}),
        ...(outcome.rollbackOk !== undefined ? { rollbackOk: outcome.rollbackOk } : {}),
      };
      ctx.audit.log({
        tool: "kea_config_rollback",
        server: serverName,
        service,
        args: { backupId: args.backupId, persist },
        before: { hash: currentHash, backupId: safetyBackup.id },
        after: { ...(restoredHash !== undefined ? { hash: restoredHash } : {}), backupId: backup.id },
        result: summary,
        applied: outcome.applied,
      });
      if (!outcome.applied) {
        throw new Error(outcome.error ?? "configuration rollback was not applied");
      }
      return compactJson({
        applied: true,
        rolledBackTo: backup.id,
        server: serverName,
        service,
        backupBeforeRollback: safetyBackup.id,
        configTest: summary.configTest,
        verify: summary.verify,
        persisted: outcome.persist,
        afterHash: restoredHash,
      });
    },
  });
}
