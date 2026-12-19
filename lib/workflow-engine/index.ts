import { prisma } from "@/lib/prisma";
import { createAuditLog } from "@/services/audit";
import { eventBus, createEvent } from "@/lib/events/event-bus";
import { publishMasterAWBUpdate, publishHouseAWBUpdate, publishBillingUpdate, publishToKpiChannel, publishActivityFeedUpdate, publishWorkflowUpdate } from "@/lib/realtime/publisher";
import { AppError, ForbiddenError } from "@/lib/errors";
import { CargoStatus, WorkflowStage } from "@/types/cargo-domain";
import { syncWorkflowStage, syncChildWorkflowStages } from "@/features/cargo/workflows/workflow-stage.workflow";
import { getModuleForStatus, findTransition, WORKFLOW_DEFINITIONS, getHawbTargetStatus } from "./definitions";
import { WorkflowModule, WorkflowContext, WorkflowResult } from "./types";
import { sendCrossModuleNotification } from "@/lib/notifications";
import { enqueueEntity } from "@/lib/queue-engine";
import { publishTcraEventsForHouseAWBs, publishTcraRevenueForHouseAWBs } from "@/lib/tcra/publish";
import { startSLATracking, completeSLATracking } from "@/lib/sla-engine";
import { evaluateRulesForWorkflowTransition } from "@/lib/rules-engine";
import { createActivityFeedEntry } from "@/lib/activity-feed";

const CARGO_STATUS_MAP: Record<string, CargoStatus> = {
  ACCEPTED: CargoStatus.ACCEPTED,
  ASSIGNED: CargoStatus.RCS,
  DEPARTED: CargoStatus.DEPARTED,
  ARRIVED: CargoStatus.ARRIVED,
  UNDER_CLEARANCE: CargoStatus.UNDER_CLEARANCE,
  RELEASED: CargoStatus.RELEASED,
  WAREHOUSE: CargoStatus.RELEASED,
  DELIVERY: CargoStatus.AWAITING_DELIVERY,
  DRAFT: CargoStatus.INITIATED,
  VALIDATED: CargoStatus.ACCEPTED,
  HAWB_GENERATED: CargoStatus.RCS,
  LOADING: CargoStatus.LOADED,
  LOADED: CargoStatus.LOADED,
  MAWB_ASSIGNED: CargoStatus.RCS,
  READY_FOR_MANIFEST: CargoStatus.RCS,
  MANIFEST_CREATED: CargoStatus.MANIFESTED,
  MANIFESTED: CargoStatus.MANIFESTED,
  FLIGHT_ASSIGNED: CargoStatus.LOADED,
  DISPATCHED: CargoStatus.DEPARTED,
  IN_TRANSIT: CargoStatus.IN_TRANSIT,
  PRE_ARRIVAL: CargoStatus.IN_TRANSIT,
  TERMINAL_ARRIVED: CargoStatus.ARRIVED,
  MANIFEST_VERIFIED: CargoStatus.ARRIVED,
  MAWB_RECEIVED: CargoStatus.ARRIVED,
  DOCUMENTS_VERIFIED: CargoStatus.UNDER_CLEARANCE,
  PIECES_VERIFIED: CargoStatus.UNDER_CLEARANCE,
  WEIGHT_VERIFIED: CargoStatus.UNDER_CLEARANCE,
  DAMAGE_INSPECTED: CargoStatus.UNDER_CLEARANCE,
  CUSTOMS_SUBMITTED: CargoStatus.UNDER_CLEARANCE,
  CUSTOMS_ASSESSED: CargoStatus.UNDER_CLEARANCE,
  CUSTOMS_PAID: CargoStatus.UNDER_CLEARANCE,
  CUSTOMS_INSPECTION: CargoStatus.UNDER_CLEARANCE,
  CUSTOMS_HOLD: CargoStatus.CUSTOMS_HOLD,
  CUSTOMS_CLEARED: CargoStatus.RELEASED,
  EXCEPTION: CargoStatus.CUSTOMS_QUERY,
  RECEIVED: CargoStatus.ARRIVED,
  VERIFIED: CargoStatus.RELEASED,
  WAREHOUSE_RECEIVING: CargoStatus.RELEASED,
  AWAITING_STORAGE: CargoStatus.RELEASED,
  STORED: CargoStatus.RELEASED,
  INVOICE_GENERATED: CargoStatus.AWAITING_DELIVERY,
  WAITING_PAYMENT: CargoStatus.AWAITING_DELIVERY,
  PAID: CargoStatus.AWAITING_DELIVERY,
  WAITING_DELIVERY: CargoStatus.AWAITING_DELIVERY,
  RIDER_ASSIGNED: CargoStatus.AWAITING_DELIVERY,
  WAITING_ASSIGNMENT: CargoStatus.AWAITING_DELIVERY,
  STARTED: CargoStatus.OUT_FOR_DELIVERY,
  CANCELLED: CargoStatus.CANCELLED,
  OUT_FOR_DELIVERY: CargoStatus.OUT_FOR_DELIVERY,
  DELIVERED: CargoStatus.DELIVERED,
  COMPLETED: CargoStatus.POD_SIGNED,
};

const STATUS_TO_WORKFLOW_STAGE: Record<string, WorkflowStage> = {
  ACCEPTED: WorkflowStage.EXPORT,
  ASSIGNED: WorkflowStage.EXPORT,
  DEPARTED: WorkflowStage.EXPORT,
  ARRIVED: WorkflowStage.IMPORT,
  UNDER_CLEARANCE: WorkflowStage.IMPORT,
  RELEASED: WorkflowStage.IMPORT,
  WAREHOUSE: WorkflowStage.WAREHOUSE,
  DELIVERY: WorkflowStage.DELIVERY,
  DRAFT: WorkflowStage.EXPORT,
  VALIDATED: WorkflowStage.EXPORT,
  HAWB_GENERATED: WorkflowStage.EXPORT,
  LOADING: WorkflowStage.EXPORT,
  LOADED: WorkflowStage.EXPORT,
  MAWB_ASSIGNED: WorkflowStage.EXPORT,
  READY_FOR_MANIFEST: WorkflowStage.EXPORT,
  MANIFEST_CREATED: WorkflowStage.EXPORT,
  MANIFESTED: WorkflowStage.EXPORT,
  FLIGHT_ASSIGNED: WorkflowStage.EXPORT,
  DISPATCHED: WorkflowStage.EXPORT,
  IN_TRANSIT: WorkflowStage.IMPORT,
  PRE_ARRIVAL: WorkflowStage.IMPORT,
  TERMINAL_ARRIVED: WorkflowStage.IMPORT,
  MANIFEST_VERIFIED: WorkflowStage.IMPORT,
  MAWB_RECEIVED: WorkflowStage.IMPORT,
  RECEIVED: WorkflowStage.IMPORT,
  VERIFIED: WorkflowStage.IMPORT,
  DOCUMENTS_VERIFIED: WorkflowStage.IMPORT,
  PIECES_VERIFIED: WorkflowStage.IMPORT,
  WEIGHT_VERIFIED: WorkflowStage.IMPORT,
  DAMAGE_INSPECTED: WorkflowStage.IMPORT,
  CUSTOMS_SUBMITTED: WorkflowStage.IMPORT,
  CUSTOMS_ASSESSED: WorkflowStage.IMPORT,
  CUSTOMS_PAID: WorkflowStage.IMPORT,
  CUSTOMS_INSPECTION: WorkflowStage.IMPORT,
  CUSTOMS_HOLD: WorkflowStage.IMPORT,
  CUSTOMS_CLEARED: WorkflowStage.IMPORT,
  EXCEPTION: WorkflowStage.IMPORT,
  WAREHOUSE_RECEIVING: WorkflowStage.WAREHOUSE,
  AWAITING_STORAGE: WorkflowStage.WAREHOUSE,
  STORED: WorkflowStage.WAREHOUSE,
  INVOICE_GENERATED: WorkflowStage.WAREHOUSE,
  WAITING_PAYMENT: WorkflowStage.WAREHOUSE,
  PAID: WorkflowStage.DELIVERY,
  WAITING_DELIVERY: WorkflowStage.DELIVERY,
  WAITING_ASSIGNMENT: WorkflowStage.DELIVERY,
  RIDER_ASSIGNED: WorkflowStage.DELIVERY,
  STARTED: WorkflowStage.DELIVERY,
  OUT_FOR_DELIVERY: WorkflowStage.DELIVERY,
  CANCELLED: WorkflowStage.DELIVERY,
  DELIVERED: WorkflowStage.COMPLETED,
  COMPLETED: WorkflowStage.COMPLETED,
};

export class WorkflowEngine {
  async execute(context: WorkflowContext): Promise<WorkflowResult> {
    const { entityType, entityId, fromStatus, toStatus, module, userId, metadata } = context;

    const action = (context as any).action || "";
    const transition = findTransition(fromStatus, action);
    if (!transition || transition.to !== toStatus) {
      throw new AppError(`Invalid transition: ${fromStatus} → ${toStatus} for action ${action}`, 400, "INVALID_TRANSITION");
    }

    if (transition.requiredPermission !== "system:auto") {
      const hasPermission = context.userPermissions
        ? context.userPermissions.includes(transition.requiredPermission)
        : await this.checkPermission(userId, transition.requiredPermission);
      if (!hasPermission) {
        throw new ForbiddenError(`Missing permission: ${transition.requiredPermission}`);
      }
    }

    const userInfo = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        departmentId: true,
        branchId: true,
        department: { select: { code: true, name: true } },
        branch: { select: { code: true, name: true } },
      },
    });

    const result = await prisma.$transaction(async (tx) => {
      // The API reads the status before constructing its context, but another
      // operator can complete a transition in between. Re-check inside the
      // transaction so stale requests can never overwrite a newer workflow
      // state or manufacture a timeline transition from the wrong status.
      const persistedStatus = await this.getPersistedWorkflowStatus(tx, entityType, entityId);
      if (persistedStatus !== fromStatus) {
        throw new AppError(
          `Stale workflow transition: expected ${fromStatus}, current status is ${persistedStatus ?? "unknown"}`,
          409,
          "STALE_WORKFLOW_TRANSITION",
        );
      }

      const cargoStatus = action === "GENERATE_MANIFEST" && fromStatus === "LOADED"
        // Manifesting after loading must not erase the fact that cargo is loaded.
        ? CargoStatus.LOADED
        : (CARGO_STATUS_MAP[toStatus] || CargoStatus.INITIATED);
      const workflowStage = STATUS_TO_WORKFLOW_STAGE[toStatus] || WorkflowStage.EXPORT;
      const departmentId = userInfo?.departmentId || null;
      const branchId = userInfo?.branchId || null;

      const hawbStatus = context.hawbToStatus || transition.hawbToStatus;
      const skipCascade = context.skipHouseAWBCascade || false;

      if (action === "DEPART_FLIGHT" && entityType === "MasterAWB") {
        await tx.masterAWB.update({
          where: { id: entityId },
          data: { departedAt: new Date() },
        });
      }

      if (action === "GENERATE_MANIFEST" && entityType === "MasterAWB") {
        const mawb = await tx.masterAWB.findUnique({
          where: { id: entityId },
          select: { flightNumber: true, originStationId: true, destinationStationId: true, awbPieces: true, awbWeight: true, volume: true },
        });

        const allHawbs = await tx.houseAWB.findMany({
          where: { masterAWBId: entityId, deletedAt: null },
          select: { id: true, pieces: true, weight: true, volume: true },
        });

        const totalPieces = allHawbs.reduce((s: number, h: any) => s + h.pieces, 0);
        const totalWeight = allHawbs.reduce((s: number, h: any) => s + h.weight, 0);
        const totalVolume = allHawbs.reduce((s: number, h: any) => s + h.volume, 0);

        const manifestCount = await tx.manifest.count();
        const flightId = context.metadata?.flightId as string;

        // Loading and manifesting may happen in either order. If the manifest
        // already exists we only stamp it onto the MAWB; never create a duplicate.
        const existingManifest = await tx.manifest.findFirst({
          where: { masterAWBIds: { has: entityId }, status: { notIn: ["CLOSED", "CANCELLED"] } },
          select: { id: true, manifestNumber: true },
        });

        let manifestId = existingManifest?.id;
        let manifestNumber = existingManifest?.manifestNumber;

        if (!manifestNumber) {
          if (!flightId) {
            throw new AppError("flightId is required for manifest generation", 400, "VALIDATION_ERROR");
          }

          manifestNumber = `MFT-${String(manifestCount + 1).padStart(6, '0')}`;

          const created = await tx.manifest.create({
            data: {
              flightId,
              manifestNumber,
              manifestType: "EXPORT",
              status: "CREATED",
              totalWeight,
              totalVolume,
              totalPieces,
              masterAWBIds: [entityId],
              createdAt: new Date(),
            },
            select: { id: true },
          });
          manifestId = created.id;
        }

        await tx.masterAWB.update({
          where: { id: entityId },
          data: {
            manifestId: manifestId ?? null,
            manifestNumber,
            manifestedAt: new Date(),
          },
        });
      }

      if (action === "ASSIGN_HAWB" && entityType === "MasterAWB") {
        const houseAWBIds = context.relatedHaWbIds ?? [];
        if (houseAWBIds.length === 0) {
          throw new AppError("Select at least one House AWB to load.", 400, "VALIDATION_ERROR");
        }

        // Attach and transition the selected HAWBs in the same transaction as
        // the MAWB state change. This prevents a failed workflow transition
        // from leaving HAWBs assigned without its parent transition/audit.
        const parent = await tx.masterAWB.findUniqueOrThrow({ where: { id: entityId }, select: { shipmentType: true } });
        const attached = await tx.houseAWB.updateMany({
          where: {
            id: { in: houseAWBIds },
            deletedAt: null,
            masterAWBId: null, workflowStage: "EXPORT", workflowStatus: "ACCEPTED", shipmentType: parent.shipmentType,
          },
          data: { masterAWBId: entityId },
        });
        if (attached.count !== houseAWBIds.length) {
          throw new AppError(
            "One or more House AWBs were assigned to another Master AWB. Refresh and try again.",
            409,
            "STALE_WORKFLOW_TRANSITION",
          );
        }

        const totals = await tx.houseAWB.aggregate({
          where: { masterAWBId: entityId, deletedAt: null },
          _sum: { pieces: true, weight: true, volume: true, chargeableWeight: true },
        });
        await tx.masterAWB.update({
          where: { id: entityId },
          data: {
            awbPieces: totals._sum.pieces || 0,
            awbWeight: totals._sum.weight || 0,
            volume: totals._sum.volume || 0,
            chargeableWeight: totals._sum.chargeableWeight || 0,
          },
        });
      }

      await this.updateStatus(tx, entityType, entityId, toStatus, cargoStatus, workflowStage, {
        hawbToStatus: hawbStatus,
        relatedHaWbIds: context.relatedHaWbIds,
        skipHouseAWBCascade: skipCascade,
      });

      await createAuditLog({
        userId,
        action: "UPDATE",
        entity: entityType,
        entityId,
        departmentId: departmentId || undefined,
        workflowStage,
        oldStatus: fromStatus,
        newStatus: toStatus,
        metadata: {
          module: module,
          fromStatus,
          toStatus,
          cargoStatus,
          workflowStage,
          action,
          ...metadata,
        },
      }, tx);

      await tx.shipmentTimeline.create({
        data: {
          aggregateId: entityId,
          aggregateType: entityType,
          eventType: `workflow.${module.toLowerCase()}.${toStatus.toLowerCase()}`,
          title: transition.auditEvent?.replace(/\./g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || `Status changed to ${toStatus}`,
          description: transition.notificationMessage || `Shipment moved from ${fromStatus} to ${toStatus}`,
          userId,
          departmentId,
          branchId,
          workflowStage: workflowStage,
          oldStatus: fromStatus,
          newStatus: toStatus,
          action,
          visibility: "INTERNAL",
          metadata: { fromStatus, toStatus, module, action, cargoStatus, workflowStage },
        },
      });

      if (hawbStatus && entityType === "MasterAWB") {
        const hawbWhere: any = { masterAWBId: entityId, deletedAt: null };
        if (context.relatedHaWbIds && context.relatedHaWbIds.length > 0) {
          hawbWhere.id = { in: context.relatedHaWbIds };
        }
        const hawbsToUpdate = await tx.houseAWB.findMany({ where: hawbWhere, select: { id: true } });

        for (const hawb of hawbsToUpdate) {
          await createAuditLog({
            userId,
            action: "UPDATE",
            entity: "HouseAWB",
            entityId: hawb.id,
            departmentId: departmentId || undefined,
            workflowStage,
            oldStatus: fromStatus,
            newStatus: hawbStatus,
            metadata: {
              module,
              fromStatus,
              toStatus: hawbStatus,
              cargoStatus: CARGO_STATUS_MAP[hawbStatus] || CargoStatus.RCS,
              workflowStage,
              action,
              parentAction: action,
            },
          }, tx);

          await tx.shipmentTimeline.create({
            data: {
              aggregateId: hawb.id,
              aggregateType: "HouseAWB",
              eventType: `workflow.${module.toLowerCase()}.${hawbStatus.toLowerCase()}`,
              title: `Assigned to Manifest: ${hawbStatus.replace(/_/g, ' ')}`,
              description: `House AWB updated to ${hawbStatus} via MAWB action: ${action}`,
              userId,
              departmentId,
              branchId,
              workflowStage,
              oldStatus: fromStatus,
              newStatus: hawbStatus,
              action,
              visibility: "INTERNAL",
              metadata: { fromStatus, toStatus: hawbStatus, module, action, parentAction: action },
            },
          });

          await createActivityFeedEntry({
            eventType: `workflow.${module.toLowerCase()}.${hawbStatus.toLowerCase()}`,
            title: `House AWB: ${hawbStatus.replace(/_/g, ' ')}`,
            description: `House AWB updated to ${hawbStatus} via MAWB action: ${action}`,
            entityType: "HouseAWB",
            entityId: hawb.id,
            userId,
            userName: userInfo ? `${userInfo.firstName || ''} ${userInfo.lastName || ''}`.trim() || 'System' : 'System',
            departmentId: userInfo?.departmentId || undefined,
            departmentName: userInfo?.department?.name || undefined,
            branchId: userInfo?.branchId || undefined,
            branchName: userInfo?.branch?.name || undefined,
            workflowStage: workflowStage || undefined,
            oldStatus: fromStatus,
            newStatus: hawbStatus,
            action: action || undefined,
            priority: "NORMAL",
            metadata: { fromStatus, toStatus: hawbStatus, module, action, parentAction: action },
          });

          await publishHouseAWBUpdate(hawb.id, {
            workflowStatus: hawbStatus,
            cargoStatus: CARGO_STATUS_MAP[hawbStatus] || CargoStatus.RCS,
            module,
            workflowStage,
          });
        }
      }

      await createActivityFeedEntry({
        eventType: `workflow.${module.toLowerCase()}.${toStatus.toLowerCase()}`,
        title: transition.auditEvent?.replace(/\./g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || `Status changed to ${toStatus}`,
        description: transition.notificationMessage || `Shipment moved from ${fromStatus} to ${toStatus}`,
        entityType,
        entityId,
        userId,
        userName: userInfo ? `${userInfo.firstName || ''} ${userInfo.lastName || ''}`.trim() || 'System' : 'System',
        departmentId: userInfo?.departmentId || undefined,
        departmentName: userInfo?.department?.name || undefined,
        branchId: userInfo?.branchId || undefined,
        branchName: userInfo?.branch?.name || undefined,
        workflowStage: workflowStage || undefined,
        oldStatus: fromStatus,
        newStatus: toStatus,
        action: action || undefined,
        priority: "NORMAL",
        metadata: { fromStatus, toStatus, module, action, cargoStatus },
      });

      await publishActivityFeedUpdate({
        eventType: `workflow.${module.toLowerCase()}.${toStatus.toLowerCase()}`,
        title: transition.auditEvent?.replace(/\./g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || `Status changed to ${toStatus}`,
        entityType,
        entityId,
        userId,
        departmentId: userInfo?.departmentId,
        departmentName: userInfo?.department?.name,
        newStatus: toStatus,
        module,
      });

      if (transition.notificationEvent && transition.notificationTargetModule) {
        await sendCrossModuleNotification({
          fromModule: module,
          toModule: transition.notificationTargetModule,
          eventType: transition.notificationEvent,
          entityType,
          entityId,
          message: transition.notificationMessage || `Status updated to ${toStatus}`,
          userId,
          metadata: { fromStatus, toStatus, workflowStage, departmentCode: userInfo?.department?.code },
        });
      }

      await eventBus.publish(
        createEvent(
          `workflow.${module.toLowerCase()}.${toStatus.toLowerCase()}`,
          entityType,
          entityId,
          { fromStatus, toStatus, cargoStatus, workflowStage, module, departmentId, branchId, ...metadata },
          userId,
        ),
      );

      await this.publishRealtimeUpdate(entityType, entityId, toStatus, cargoStatus, module, workflowStage, action);

      await publishToKpiChannel({
        event: "workflow_transition",
        entityType,
        entityId,
        module,
        fromStatus,
        toStatus,
        workflowStage,
      });

      await enqueueEntity(entityType, entityId, null, toStatus, undefined, undefined, undefined, undefined, undefined, departmentId).catch(() => {});
      await startSLATracking(entityType, entityId, null, toStatus).catch(() => {});
      await evaluateRulesForWorkflowTransition(entityType, entityId, toStatus, { fromStatus, module, workflowStage }).catch(() => {});

      if (toStatus === "DELIVERED" || toStatus === "COMPLETED" || toStatus === "PAID" || toStatus === "STORED") {
        await completeSLATracking(entityType, entityId).catch(() => {});
      }

      if (transition.sideEffects) {
        for (const effect of transition.sideEffects) {
          await this.executeSideEffect(tx, effect, entityType, entityId, userId, toStatus);
        }
      }

      if (toStatus === "WAREHOUSE_RECEIVING" || toStatus === "WAREHOUSE") {
        await this.autoGenerateInvoice(tx, entityType, entityId, userId);
      }

      if (toStatus === "PAID") {
        await this.moveToDelivery(tx, entityType, entityId, userId);
      }

      if (entityType === "DeliveryTask") {
        if (toStatus === "ASSIGNED") {
          const riderId = (context as any).metadata?.riderId as string | undefined;
          if (riderId) {
            await tx.deliveryTask.update({
              where: { id: entityId },
              data: { assignedRiderId: riderId, assignedById: userId, assignedAt: new Date() },
            });
          }
        }
        await this.syncShipmentDelivery(tx, entityId, toStatus, userId);
      }

      if (toStatus === "STORED" && (action === "ASSIGN_SHELF" || action === "ASSIGN_BIN")) {
        const locId = (context as any).metadata?.locationId as string;
        if (locId && entityType === "MasterAWB") {
          const masterAWB = await tx.masterAWB.findUnique({
            where: { id: entityId },
            select: { id: true, destinationStationId: true, awbPieces: true, awbWeight: true, volume: true },
          });
          if (masterAWB) {
            const hawbs = await tx.houseAWB.findMany({
              where: { masterAWBId: entityId, deletedAt: null },
              select: { id: true },
            });
            for (const hawb of hawbs) {
              const existing = await tx.warehouseInventory.findFirst({
                where: { houseAWBId: hawb.id, deletedAt: null },
              });
              if (existing) {
                await tx.warehouseInventory.update({
                  where: { id: existing.id },
                  data: { storageLocationId: locId, status: "RACKED", storedAt: new Date() },
                });
              } else if (masterAWB.destinationStationId) {
                await tx.warehouseInventory.create({
                  data: {
                    stationId: masterAWB.destinationStationId,
                    storageLocationId: locId,
                    houseAWBId: hawb.id,
                    masterAWBId: entityId,
                    status: "RACKED",
                    quantity: 1,
                    weight: masterAWB.awbWeight || 0,
                    volume: masterAWB.volume || 0,
                    receivedAt: new Date(),
                    storedAt: new Date(),
                  },
                });
              }
            }
          }
        }
      }

      await publishWorkflowUpdate(module, {
        action,
        entityType,
        entityId,
        fromStatus,
        toStatus,
        workflowStage,
        departmentId,
      });

      await this.executeAutoTransitions(tx, entityType, entityId, toStatus, userId, module, userInfo?.departmentId, userInfo?.branchId);

      if (transition.chainTo) {
        const chainCargoStatus = CARGO_STATUS_MAP[transition.chainTo] || CargoStatus.INITIATED;
        const chainWorkflowStage = STATUS_TO_WORKFLOW_STAGE[transition.chainTo] || WorkflowStage.EXPORT;

        await this.updateStatus(tx, entityType, entityId, transition.chainTo, chainCargoStatus, chainWorkflowStage, {
          hawbToStatus: hawbStatus,
          relatedHaWbIds: context.relatedHaWbIds,
          skipHouseAWBCascade: skipCascade,
        });

        await createAuditLog({
          userId,
          action: "UPDATE",
          entity: entityType,
          entityId,
          departmentId: departmentId || undefined,
          workflowStage: chainWorkflowStage,
          oldStatus: toStatus,
          newStatus: transition.chainTo,
          metadata: {
            module,
            fromStatus: toStatus,
            toStatus: transition.chainTo,
            cargoStatus: chainCargoStatus,
            workflowStage: chainWorkflowStage,
            action: `chain:${action}`,
            chained: true,
            ...metadata,
          },
        }, tx);

        await tx.shipmentTimeline.create({
          data: {
            aggregateId: entityId,
            aggregateType: entityType,
            eventType: `workflow.chain.${transition.chainTo.toLowerCase()}`,
            title: `Chain: ${transition.chainTo.replace(/_/g, ' ')}`,
            description: `Auto-chained from ${toStatus} to ${transition.chainTo}`,
            userId,
            departmentId,
            branchId,
            workflowStage: chainWorkflowStage,
            oldStatus: toStatus,
            newStatus: transition.chainTo,
            action: `chain:${action}`,
            visibility: "INTERNAL",
            metadata: { fromStatus: toStatus, toStatus: transition.chainTo, module, action: `chain:${action}`, chained: true },
          },
        });

        await enqueueEntity(entityType, entityId, null, transition.chainTo, undefined, undefined, undefined, undefined, undefined, departmentId).catch(() => {});
        await startSLATracking(entityType, entityId, null, transition.chainTo).catch(() => {});

        await publishWorkflowUpdate(module, {
          action: `chain:${action}`,
          entityType,
          entityId,
          fromStatus: toStatus,
          toStatus: transition.chainTo,
          workflowStage: chainWorkflowStage,
          departmentId,
        });

        // A chained status may itself have an automatic follow-up
        // (e.g. DISPATCHED → IN_TRANSIT → PRE_ARRIVAL).
        await this.executeAutoTransitions(
          tx,
          entityType,
          entityId,
          transition.chainTo,
          userId,
          module,
          departmentId,
          branchId,
        );
      }

      return {
        success: true,
        newStatus: toStatus,
        newWorkflowStage: workflowStage,
        auditLogId: null,
      };
    }, { maxWait: 10000, timeout: 30000 });

    // TCRA reporting runs after the transition is committed so a gateway
    // problem can never roll back or block the operational workflow.
    try {
      const hawbIds = await this.collectTcraHouseAWBIds(entityType, entityId, context);
      if (hawbIds.length > 0) {
        await publishTcraEventsForHouseAWBs(hawbIds);
        // Payment/revenue transitions also report OT05. Deduplication in the
        // publisher keeps this to one revenue batch per shipment.
        if (entityType === "BillingRecord") {
          await publishTcraRevenueForHouseAWBs(hawbIds);
        }
      }
    } catch (error) {
      console.error("[TCRA] Post-transition event queue failed:", error);
    }

    return result;
  }

  /** House AWBs affected by a transition, for TCRA reporting. */
  private async collectTcraHouseAWBIds(
    entityType: string,
    entityId: string,
    context: WorkflowContext,
  ): Promise<string[]> {
    if (entityType === "HouseAWB") return [entityId];

    if (entityType === "MasterAWB") {
      const where: { masterAWBId: string; deletedAt: null; id?: { in: string[] } } = {
        masterAWBId: entityId,
        deletedAt: null,
      };
      if (context.relatedHaWbIds && context.relatedHaWbIds.length > 0) {
        where.id = { in: context.relatedHaWbIds };
      }
      const rows = await prisma.houseAWB.findMany({ where, select: { id: true } });
      return rows.map((row) => row.id);
    }

    if (entityType === "DeliveryTask") {
      const task = await prisma.deliveryTask.findUnique({
        where: { id: entityId },
        select: { houseAWBId: true },
      });
      return task?.houseAWBId ? [task.houseAWBId] : [];
    }

    if (entityType === "DeliveryAssignment") {
      const assignment = await prisma.deliveryAssignment.findUnique({
        where: { id: entityId },
        select: { houseAWBId: true },
      });
      return assignment?.houseAWBId ? [assignment.houseAWBId] : [];
    }

    if (entityType === "BillingRecord") {
      const record = await prisma.billingRecord.findUnique({
        where: { id: entityId },
        select: { houseAWBId: true, masterAWBId: true },
      });
      if (record?.houseAWBId) return [record.houseAWBId];
      if (!record?.masterAWBId) return [];

      const rows = await prisma.houseAWB.findMany({
        where: { masterAWBId: record.masterAWBId, deletedAt: null },
        select: { id: true },
      });
      return rows.map((row) => row.id);
    }

    return [];
  }

  private async checkPermission(userId: string, permission: string): Promise<boolean> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });
    if (!user) return false;
    return (user as any).userRoles?.some((ur: any) =>
      ur.role.rolePermissions.some((rp: any) => rp.permission.code === permission)
    );
  }

  /** Read the authoritative workflow status while inside the transition transaction. */
  private async getPersistedWorkflowStatus(
    tx: any,
    entityType: string,
    entityId: string,
  ): Promise<string | null> {
    if (entityType === "MasterAWB") {
      const row = await tx.masterAWB.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { workflowStatus: true },
      });
      return row?.workflowStatus ?? null;
    }
    if (entityType === "HouseAWB") {
      const row = await tx.houseAWB.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { workflowStatus: true },
      });
      return row?.workflowStatus ?? null;
    }
    if (entityType === "BillingRecord") {
      const row = await tx.billingRecord.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { status: true },
      });
      return row?.status ?? null;
    }
    if (entityType === "DeliveryAssignment") {
      const row = await tx.deliveryAssignment.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { status: true },
      });
      return row?.status ?? null;
    }
    if (entityType === "DeliveryTask") {
      const row = await tx.deliveryTask.findFirst({
        where: { id: entityId, deletedAt: null },
        select: { status: true },
      });
      return row?.status ?? null;
    }
    return null;
  }

  private async updateStatus(
    tx: any,
    entityType: string,
    entityId: string,
    workflowStatus: string,
    cargoStatus: CargoStatus,
    workflowStage: WorkflowStage,
    options?: {
      hawbToStatus?: string;
      relatedHaWbIds?: string[];
      skipHouseAWBCascade?: boolean;
    },
  ): Promise<void> {
    if (entityType === "MasterAWB") {
      await tx.masterAWB.update({
        where: { id: entityId },
        data: {
          cargoStatus,
          workflowStage,
          workflowStatus,
        },
      });

      if (options?.skipHouseAWBCascade) return;

      if (options?.hawbToStatus) {
        const hawbStatus = options.hawbToStatus;
        const hawbCargoStatus = CARGO_STATUS_MAP[hawbStatus] || cargoStatus;
        const hawbWorkflowStage = STATUS_TO_WORKFLOW_STAGE[hawbStatus] || workflowStage;

        const hawbWhere: any = { masterAWBId: entityId, deletedAt: null };
        if (options.relatedHaWbIds && options.relatedHaWbIds.length > 0) {
          hawbWhere.id = { in: options.relatedHaWbIds };
        }

        await tx.houseAWB.updateMany({
          where: hawbWhere,
          data: {
            workflowStatus: hawbStatus,
            cargoStatus: hawbCargoStatus,
            workflowStage: hawbWorkflowStage,
          },
        });
      } else {
        await tx.houseAWB.updateMany({
          where: { masterAWBId: entityId, deletedAt: null },
          data: { cargoStatus, workflowStage, workflowStatus },
        });
      }
    } else if (entityType === "HouseAWB") {
      await tx.houseAWB.update({
        where: { id: entityId },
        data: {
          cargoStatus,
          workflowStage,
          workflowStatus,
        },
      });
    } else if (entityType === "BillingRecord") {
      await tx.billingRecord.update({
        where: { id: entityId },
        data: { status: workflowStatus as any },
      });
    } else if (entityType === "DeliveryAssignment") {
      await tx.deliveryAssignment.update({
        where: { id: entityId },
        data: { status: workflowStatus },
      });
    } else if (entityType === "DeliveryTask") {
      const updateData: any = { status: workflowStatus };
      if (workflowStatus === "ASSIGNED") updateData.assignedAt = new Date();
      if (workflowStatus === "STARTED") updateData.startedAt = new Date();
      if (workflowStatus === "ARRIVED") updateData.arrivedAt = new Date();
      if (workflowStatus === "DELIVERED") updateData.deliveredAt = new Date();
      if (workflowStatus === "COMPLETED") updateData.completedAt = new Date();
      if (workflowStatus === "CANCELLED") updateData.cancelledAt = new Date();
      await tx.deliveryTask.update({
        where: { id: entityId },
        data: updateData,
      });
    }
  }

  private async publishRealtimeUpdate(
    entityType: string,
    entityId: string,
    workflowStatus: string,
    cargoStatus: CargoStatus,
    module?: WorkflowModule,
    workflowStage?: WorkflowStage,
    action?: string,
  ): Promise<void> {
    const updates: Record<string, unknown> = { cargoStatus, workflowStatus, module, workflowStage, action };
    if (entityType === "MasterAWB") {
      await publishMasterAWBUpdate(entityId, updates);
    } else if (entityType === "HouseAWB") {
      await publishHouseAWBUpdate(entityId, updates);
    } else if (entityType === "BillingRecord") {
      await publishBillingUpdate(entityId, { status: workflowStatus, ...updates });
    } else if (entityType === "DeliveryTask") {
    }
  }

  private async executeSideEffect(
    tx: any,
    effect: any,
    entityType: string,
    entityId: string,
    userId: string,
    toStatus: string,
  ): Promise<void> {
    if (effect.type === "UPDATE_RELATED" && effect.target === "workflowStage") {
      const stage = (effect.data as any)?.stage as WorkflowStage;
      if (entityType === "MasterAWB") {
        await tx.masterAWB.update({
          where: { id: entityId },
          data: { workflowStage: stage },
        });
        await tx.houseAWB.updateMany({
          where: { masterAWBId: entityId, deletedAt: null },
          data: { workflowStage: stage },
        });
      } else if (entityType === "HouseAWB") {
        await tx.houseAWB.update({
          where: { id: entityId },
          data: { workflowStage: stage },
        });
      }
    }
  }

  private async autoGenerateInvoice(
    tx: any,
    entityType: string,
    entityId: string,
    userId: string,
  ): Promise<void> {
    if (entityType === "HouseAWB") {
      const existing = await tx.billingRecord.findFirst({
        where: { houseAWBId: entityId, deletedAt: null },
      });
      if (existing) return;

      const hawb = await tx.houseAWB.findUnique({
        where: { id: entityId },
        include: { masterAWB: true },
      });
      if (!hawb) return;

      await tx.billingRecord.create({
        data: {
          createdById: userId,
          houseAWBId: hawb.id,
          masterAWBId: hawb.masterAWBId,
          customerId: hawb.shipperId,
          status: "WAITING_PAYMENT",
          totalAmount: hawb.freight || 0,
          currency: hawb.currency,
          billingCharges: {
            create: [
              {
                type: "AIRLINE_FREIGHT",
                amount: hawb.freight || 0,
                currency: hawb.currency,
                description: `Air freight (${hawb.freightRate}/kg × ${hawb.chargeableWeight} kg)`,
              },
            ],
          },
        },
      });

      await tx.houseAWB.update({
        where: { id: entityId },
        data: { billingStatus: "WAITING_PAYMENT" as any },
      });
    } else if (entityType === "MasterAWB") {
      // A billing record may already identify the paying customer for this
      // consolidation. Reuse it for any missing HAWB invoice instead of
      // blindly billing the shipper.
      const existingBillingCustomer = await tx.billingRecord.findFirst({
        where: { masterAWBId: entityId, deletedAt: null, customerId: { not: null } },
        select: { customerId: true },
        orderBy: { createdAt: "asc" },
      });
      const hawbs = await tx.houseAWB.findMany({
        where: { masterAWBId: entityId, deletedAt: null },
        include: { masterAWB: true },
      });
      for (const hawb of hawbs) {
        const existing = await tx.billingRecord.findFirst({
          where: { houseAWBId: hawb.id, deletedAt: null },
        });
        if (existing) continue;

        await tx.billingRecord.create({
          data: {
            createdById: userId,
            houseAWBId: hawb.id,
            masterAWBId: entityId,
            customerId: existingBillingCustomer?.customerId ?? hawb.shipperId,
            status: "WAITING_PAYMENT",
            totalAmount: hawb.freight || 0,
            currency: hawb.currency,
            billingCharges: {
              create: [
                {
                  type: "AIRLINE_FREIGHT",
                  amount: hawb.freight || 0,
                  currency: hawb.currency,
                  description: `Air freight (${hawb.freightRate}/kg × ${hawb.chargeableWeight} kg)`,
                },
              ],
            },
          },
        });

        await tx.houseAWB.update({
          where: { id: hawb.id },
          data: { billingStatus: "WAITING_PAYMENT" as any },
        });
      }
    }
  }

  private async moveToDelivery(
    tx: any,
    entityType: string,
    entityId: string,
    userId: string,
  ): Promise<void> {
    // taskNumber is a human-readable sequential identifier with a database
    // unique constraint. Serialise allocation so simultaneous payment
    // confirmations cannot both choose the same next count.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(84621)`;

    if (entityType === "BillingRecord") {
      const record = await tx.billingRecord.findUnique({
        where: { id: entityId },
        include: {
          houseAWB: {
            include: { receiver: true, masterAWB: true },
          },
        },
      });
      if (!record?.houseAWBId) return;

      const hawb = record.houseAWB;
      if (!hawb) return;

      // A payment can be confirmed more than once (manual retry, provider
      // callback, or the BillingRecord workflow). The task is the delivery
      // work item, therefore it must be unique per active HAWB.
      const existingTask = await tx.deliveryTask.findFirst({
        where: { houseAWBId: hawb.id, deletedAt: null },
        select: { id: true },
      });

      await tx.houseAWB.update({
        where: { id: hawb.id },
        data: {
          cargoStatus: CargoStatus.AWAITING_DELIVERY,
          // Stay visible in the warehouse until a rider is assigned and the
          // delivery actually starts. The delivery task is available to the
          // delivery team immediately.
          workflowStage: WorkflowStage.WAREHOUSE,
          workflowStatus: "PAID",
        },
      });

      if (!existingTask) {
        const taskCount = await tx.deliveryTask.count();
        const taskNumber = `TASK-${String(taskCount + 1).padStart(6, '0')}`;

        await tx.deliveryTask.create({
          data: {
            taskNumber,
            houseAWBId: hawb.id,
            masterAWBId: hawb.masterAWBId,
            billingRecordId: record.id,
            customerId: record.customerId,
            customerName: hawb.receiver?.name || null,
            customerPhone: hawb.receiver?.phone || null,
            deliveryAddress: hawb.receiver?.address || null,
            status: "WAITING_ASSIGNMENT",
            createdById: userId,
          },
        });
      }
    }

    if (entityType === "MasterAWB") {
      const hawbs = await tx.houseAWB.findMany({
        where: { masterAWBId: entityId, deletedAt: null },
        include: { receiver: true },
      });
      const billings = await tx.billingRecord.findMany({
        where: { masterAWBId: entityId, deletedAt: null },
        select: { id: true, houseAWBId: true, customerId: true },
      });
      type DeliveryBilling = { id: string; houseAWBId: string | null; customerId: string | null };
      const billingByHawbId = new Map<string, DeliveryBilling>(
        (billings as DeliveryBilling[])
          .filter((billing) => billing.houseAWBId)
          .map((billing): [string, DeliveryBilling] => [billing.houseAWBId!, billing]),
      );

      let taskCount = await tx.deliveryTask.count();

      for (const hawb of hawbs) {
        const existing = await tx.deliveryTask.findFirst({
          where: { houseAWBId: hawb.id, deletedAt: null },
          select: { id: true },
        });
        if (existing) continue;

        taskCount += 1;
        const billing = billingByHawbId.get(hawb.id);
        await tx.deliveryTask.create({
          data: {
            taskNumber: `TASK-${String(taskCount).padStart(6, '0')}`,
            houseAWBId: hawb.id,
            masterAWBId: entityId,
            billingRecordId: billing?.id,
            customerId: billing?.customerId,
            customerName: hawb.receiver?.name || null,
            customerPhone: hawb.receiver?.phone || null,
            deliveryAddress: hawb.receiver?.address || null,
            status: "WAITING_ASSIGNMENT",
            createdById: userId,
          },
        });

        await tx.houseAWB.update({
          where: { id: hawb.id },
          data: {
            workflowStatus: "WAITING_DELIVERY",
            workflowStage: WorkflowStage.DELIVERY,
            cargoStatus: CargoStatus.AWAITING_DELIVERY,
          },
        });
      }
    }
  }

  /**
   * Mirror delivery-task progress onto the shipment so one shipment keeps one
   * workflow: the HAWB carrying the task and its Master AWB follow the rider
   * from out-for-delivery through delivery and final completion.
   */
  private async syncShipmentDelivery(
    tx: any,
    taskId: string,
    taskStatus: string,
    userId: string,
  ): Promise<void> {
    const task = await tx.deliveryTask.findUnique({
      where: { id: taskId },
      select: { id: true, houseAWBId: true, masterAWBId: true },
    });
    if (!task) return;

    const deliveryStatusMap: Record<string, { workflowStatus: string; cargoStatus: CargoStatus; stage: WorkflowStage }> = {
      ASSIGNED: { workflowStatus: "RIDER_ASSIGNED", cargoStatus: CargoStatus.AWAITING_DELIVERY, stage: WorkflowStage.WAREHOUSE },
      STARTED: { workflowStatus: "OUT_FOR_DELIVERY", cargoStatus: CargoStatus.OUT_FOR_DELIVERY, stage: WorkflowStage.DELIVERY },
      ARRIVED: { workflowStatus: "OUT_FOR_DELIVERY", cargoStatus: CargoStatus.OUT_FOR_DELIVERY, stage: WorkflowStage.DELIVERY },
      DELIVERED: { workflowStatus: "DELIVERED", cargoStatus: CargoStatus.DELIVERED, stage: WorkflowStage.COMPLETED },
      COMPLETED: { workflowStatus: "COMPLETED", cargoStatus: CargoStatus.POD_SIGNED, stage: WorkflowStage.COMPLETED },
    };

    const mapped = deliveryStatusMap[taskStatus];
    if (!mapped) return;

    if (task.houseAWBId) {
      const hawb = await tx.houseAWB.findUnique({
        where: { id: task.houseAWBId },
        select: { workflowStatus: true },
      });
      await tx.houseAWB.update({
        where: { id: task.houseAWBId },
        data: {
          workflowStatus: mapped.workflowStatus,
          cargoStatus: mapped.cargoStatus,
          workflowStage: mapped.stage,
          ...(taskStatus === "DELIVERED" || taskStatus === "COMPLETED"
            ? { deliveredAt: new Date() }
            : {}),
        },
      });

      if (hawb && hawb.workflowStatus !== mapped.workflowStatus) {
        await this.recordDerivedShipmentTransition(
          tx,
          "HouseAWB",
          task.houseAWBId,
          hawb.workflowStatus,
          mapped.workflowStatus,
          mapped.stage,
          mapped.cargoStatus,
          taskStatus,
          userId,
        );
      }
    }

    if (task.masterAWBId) {
      // A MAWB can contain several delivery tasks. Do not mark the whole
      // consignment delivered when only one HAWB reaches that state.
      const tasks = await tx.deliveryTask.findMany({
        where: { masterAWBId: task.masterAWBId, deletedAt: null },
        select: { status: true },
      });
      const statuses = tasks.map((deliveryTask: { status: string }) => deliveryTask.status);
      let masterMapped: { workflowStatus: string; cargoStatus: CargoStatus; stage: WorkflowStage } | undefined;

      if (statuses.length > 0 && statuses.every((status: string) => status === "COMPLETED")) {
        masterMapped = deliveryStatusMap.COMPLETED;
      } else if (statuses.length > 0 && statuses.every((status: string) => ["DELIVERED", "COMPLETED"].includes(status))) {
        masterMapped = deliveryStatusMap.DELIVERED;
      } else if (statuses.some((status: string) => ["STARTED", "ARRIVED"].includes(status))) {
        masterMapped = deliveryStatusMap.STARTED;
      } else if (statuses.some((status: string) => status === "ASSIGNED")) {
        masterMapped = deliveryStatusMap.ASSIGNED;
      }

      if (masterMapped) {
        const master = await tx.masterAWB.findUnique({
          where: { id: task.masterAWBId },
          select: { workflowStatus: true },
        });
        await tx.masterAWB.update({
          where: { id: task.masterAWBId },
          data: {
            workflowStatus: masterMapped.workflowStatus,
            cargoStatus: masterMapped.cargoStatus,
            workflowStage: masterMapped.stage,
          },
        });
        if (master && master.workflowStatus !== masterMapped.workflowStatus) {
          await this.recordDerivedShipmentTransition(
            tx,
            "MasterAWB",
            task.masterAWBId,
            master.workflowStatus,
            masterMapped.workflowStatus,
            masterMapped.stage,
            masterMapped.cargoStatus,
            taskStatus,
            userId,
          );
        }
      }
    }
  }

  /** Audit and timeline entry for shipment state derived from a delivery task. */
  private async recordDerivedShipmentTransition(
    tx: any,
    entityType: "MasterAWB" | "HouseAWB",
    entityId: string,
    oldStatus: string,
    newStatus: string,
    workflowStage: WorkflowStage,
    cargoStatus: CargoStatus,
    taskStatus: string,
    userId: string,
  ): Promise<void> {
    const action = `delivery_task:${taskStatus}`;
    await createAuditLog({
      userId,
      action: "UPDATE",
      entity: entityType,
      entityId,
      workflowStage,
      oldStatus,
      newStatus,
      metadata: { derivedFrom: "DeliveryTask", taskStatus, cargoStatus, action },
    }, tx);
    await tx.shipmentTimeline.create({
      data: {
        aggregateId: entityId,
        aggregateType: entityType,
        eventType: `workflow.delivery.${newStatus.toLowerCase()}`,
        title: `Delivery: ${newStatus.replace(/_/g, " ")}`,
        description: `Updated from delivery task status ${taskStatus}`,
        userId,
        workflowStage,
        oldStatus,
        newStatus,
        action,
        visibility: "INTERNAL",
        metadata: { derivedFrom: "DeliveryTask", taskStatus, cargoStatus },
      },
    });
  }

  private async executeAutoTransitions(
    tx: any,
    entityType: string,
    entityId: string,
    fromStatus: string,
    userId: string,
    module: WorkflowModule,
    departmentId?: string | null,
    branchId?: string | null,
  ): Promise<void> {
    for (const def of Object.values(WORKFLOW_DEFINITIONS)) {
      for (const transition of def.transitions) {
        if (transition.from === fromStatus && transition.autoTrigger) {
          const cargoStatus = CARGO_STATUS_MAP[transition.to] || CargoStatus.INITIATED;
          const workflowStage = STATUS_TO_WORKFLOW_STAGE[transition.to] || WorkflowStage.EXPORT;
          const action = transition.action || "";

          const hawbToStatus = transition.hawbToStatus;

          await this.updateStatus(tx, entityType, entityId, transition.to, cargoStatus, workflowStage, {
            hawbToStatus,
          });

          await createAuditLog({
            userId,
            action: "UPDATE",
            entity: entityType,
            entityId,
            departmentId: departmentId || undefined,
            workflowStage,
            oldStatus: fromStatus,
            newStatus: transition.to,
            metadata: {
              module,
              fromStatus,
              toStatus: transition.to,
              cargoStatus,
              workflowStage,
              action,
              autoTriggered: true,
            },
          }, tx);

          await tx.shipmentTimeline.create({
            data: {
              aggregateId: entityId,
              aggregateType: entityType,
              eventType: `workflow.auto.${transition.to.toLowerCase()}`,
              title: transition.auditEvent?.replace(/\./g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || `Auto: ${transition.to}`,
              description: transition.notificationMessage || `Auto transition to ${transition.to}`,
              userId,
              departmentId,
              branchId,
              workflowStage,
              oldStatus: fromStatus,
              newStatus: transition.to,
              action,
              visibility: "INTERNAL",
              metadata: { fromStatus, toStatus: transition.to, module, action, autoTriggered: true },
            },
          });

          await createActivityFeedEntry({
            eventType: `workflow.auto.${transition.to.toLowerCase()}`,
            title: transition.auditEvent?.replace(/\./g, ' ').replace(/\b\w/g, c => c.toUpperCase()) || `Auto: ${transition.to}`,
            description: transition.notificationMessage || `Auto transition to ${transition.to}`,
            entityType,
            entityId,
            userId,
            userName: 'System',
            departmentId: departmentId || undefined,
            branchId: branchId || undefined,
            workflowStage: workflowStage || undefined,
            oldStatus: fromStatus,
            newStatus: transition.to,
            action: action || undefined,
            priority: "NORMAL",
            metadata: { fromStatus, toStatus: transition.to, module, autoTriggered: true },
          });

          if (transition.notificationEvent && transition.notificationTargetModule) {
            await sendCrossModuleNotification({
              fromModule: module,
              toModule: transition.notificationTargetModule,
              eventType: transition.notificationEvent,
              entityType,
              entityId,
              message: transition.notificationMessage || `Auto status update to ${transition.to}`,
              userId,
              metadata: { fromStatus, toStatus: transition.to, workflowStage, autoTriggered: true },
            });
          }

          await eventBus.publish(
            createEvent(
              `workflow.auto.${transition.to.toLowerCase()}`,
              entityType,
              entityId,
              { fromStatus, toStatus: transition.to, cargoStatus, workflowStage, module, autoTriggered: true, departmentId, branchId },
              userId,
            ),
          );

          await publishToKpiChannel({
            event: "auto_transition",
            entityType,
            entityId,
            module,
            fromStatus,
            toStatus: transition.to,
            workflowStage,
          });

          if (transition.to === "WAITING_PAYMENT") {
            await this.autoGenerateInvoice(tx, entityType, entityId, userId);
          }

          await this.executeAutoTransitions(tx, entityType, entityId, transition.to, userId, module, departmentId, branchId);
        }
      }
    }
  }
}

export const workflowEngine = new WorkflowEngine();
