import { internalApi } from "@/lib/internal-api";
import { logger } from "@/lib/logger";

export type AuditAction =
  | "CREATE"
  | "UPDATE"
  | "DELETE"
  | "LOGIN"
  | "LOGOUT"
  | "LOGIN_FAILED"
  | "PASSWORD_RESET"
  | "PERMISSION_CHANGE"
  | "APPROVE"
  | "REJECT"
  | "EXPORT";

export interface AuditParams {
  userId: string;
  action: AuditAction;
  entity: string;
  entityId?: string;
  departmentId?: string;
  workflowStage?: string;
  oldStatus?: string;
  newStatus?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  device?: string;
  browser?: string;
}

/**
 * Minimal Prisma surface needed to persist an audit entry. Both the root
 * client and an interactive-transaction client satisfy this, so audit writes
 * can participate in the same transaction as the workflow transition.
 */
type AuditClient = Pick<import("@prisma/client").PrismaClient, "auditLog">;

export async function createAuditLog(params: AuditParams, client?: AuditClient): Promise<void> {
  if (!client) {
    const { status } = await internalApi("/internal/audit", params);
    if (status !== 200) logger.error("Audit unavailable", undefined, "AuditService");
    return;
  }
  const db = client;
  try {
    await db.auditLog.create({
      data: {
        userId: params.userId,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId,
        departmentId: params.departmentId,
        workflowStage: params.workflowStage,
        oldStatus: params.oldStatus,
        newStatus: params.newStatus,
        metadata: (params.metadata ?? {}) as any,
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
        device: params.device,
        browser: params.browser,
      },
    });
  } catch (error) {
    logger.error("Failed to write audit log", error, "AuditService");
  }
}

/** Extract IP and user-agent from a Next.js Request */
export function extractRequestMeta(req: Request) {
  return {
    ipAddress:
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      req.headers.get("x-real-ip") ??
      undefined,
    userAgent: req.headers.get("user-agent") ?? undefined,
  };
}
