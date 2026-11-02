import { type Database, schema } from "@support-desk/db";

export interface AuditEntry {
  orgId: string;
  actorUserId: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

/** Records an important action (settings change, key rotation, deletion, export). */
export async function audit(db: Database, entry: AuditEntry): Promise<void> {
  await db.insert(schema.auditLog).values(entry);
}
