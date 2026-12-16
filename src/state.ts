export interface ConfigPlanRecord {
  planId: string;
  server: string;
  service: string;
  baseHash: string;
  proposed: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
}

export interface AppState {
  plans: Map<string, ConfigPlanRecord>;
}

export function createState(): AppState {
  return { plans: new Map() };
}
