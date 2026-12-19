package tz.co.sifex.api.workflow;

import java.util.List;
import java.util.Map;
import java.util.Optional;

public final class WorkflowDefinitions {
    private WorkflowDefinitions() {}

    public static final List<WorkflowTransitionDef> TRANSITIONS = List.of(
            // Export simplified: ACCEPTED → LOADED → MANIFESTED → DEPARTED → IN_TRANSIT
            WorkflowTransitionDef.of("DRAFT", "ACCEPTED", "ACCEPT_HAWB", "house-awb.create", "export.hawb_accepted"),
            WorkflowTransitionDef.of("DRAFT", "ACCEPTED", "ACCEPT_MAWB", "master-awb.update", "export.mawb_accepted"),
            WorkflowTransitionDef.of("VALIDATED", "LOADED", "ASSIGN_HAWB", "master-awb.update", "export.loaded", "LOADED", null),
            WorkflowTransitionDef.of("HAWB_GENERATED", "LOADED", "ASSIGN_HAWB", "master-awb.update", "export.loaded", "LOADED", null),
            WorkflowTransitionDef.of("ACCEPTED", "LOADED", "ASSIGN_HAWB", "master-awb.update", "export.loaded", "LOADED", null),
            WorkflowTransitionDef.of("ASSIGNED", "LOADED", "COMPLETE_LOADING", "master-awb.update", "export.loaded", "LOADED", null),
            WorkflowTransitionDef.of("LOADED", "MANIFESTED", "GENERATE_MANIFEST", "master-awb.update", "export.manifest_created", "MANIFESTED", null),
            WorkflowTransitionDef.of("MANIFESTED", "DEPARTED", "DEPART_FLIGHT", "warehouse.dispatch", "export.departed", "DEPARTED", null),
            WorkflowTransitionDef.of("DEPARTED", "IN_TRANSIT", "MARK_IN_TRANSIT", "warehouse.dispatch", "export.in_transit", "IN_TRANSIT", null),
            // Legacy recovery for records created before the simplified chain.
            WorkflowTransitionDef.of("MANIFEST_CREATED", "DEPARTED", "DEPART_FLIGHT", "warehouse.dispatch", "export.departed", "DEPARTED", null),
            WorkflowTransitionDef.of("FLIGHT_ASSIGNED", "DEPARTED", "DEPART_FLIGHT", "warehouse.dispatch", "export.departed", "DEPARTED", null),
            // Export legacy
            WorkflowTransitionDef.of("DRAFT", "VALIDATED", "VALIDATE_SHIPMENT", "export.approve", "export.shipment_validated"),
            WorkflowTransitionDef.of("VALIDATED", "HAWB_GENERATED", "GENERATE_HAWB", "house-awb.create", "export.hawb_generated"),
            WorkflowTransitionDef.of("HAWB_GENERATED", "LOADING", "START_LOADING", "master-awb.update", "export.loading_started"),
            WorkflowTransitionDef.of("LOADING", "LOADED", "COMPLETE_LOADING", "master-awb.update", "export.loaded", "LOADED", null),
            WorkflowTransitionDef.of("LOADED", "MAWB_ASSIGNED", "ASSIGN_MAWB", "master-awb.update", "export.mawb_assigned", "READY_FOR_MANIFEST", null),
            WorkflowTransitionDef.of("HAWB_GENERATED", "MAWB_ASSIGNED", "ASSIGN_MAWB", "master-awb.update", "export.mawb_assigned", "READY_FOR_MANIFEST", null),
            WorkflowTransitionDef.of("MAWB_ASSIGNED", "MANIFEST_CREATED", "GENERATE_MANIFEST", "manifests.create", "export.manifest_created", "MANIFESTED", null),
            WorkflowTransitionDef.of("MANIFEST_CREATED", "FLIGHT_ASSIGNED", "ASSIGN_FLIGHT", "flights.schedule", "export.flight_assigned"),
            WorkflowTransitionDef.of("FLIGHT_ASSIGNED", "DISPATCHED", "DISPATCH_FLIGHT", "warehouse.dispatch", "export.flight_dispatched"),
            WorkflowTransitionDef.of("DISPATCHED", "IN_TRANSIT", "MARK_IN_TRANSIT", "warehouse.dispatch", "export.in_transit", "IN_TRANSIT", null),

            // Import
            WorkflowTransitionDef.of("PRE_ARRIVAL", "ARRIVED", "CONFIRM_ARRIVAL", "warehouse.receive", "import.arrived"),
            WorkflowTransitionDef.of("ARRIVED", "UNDER_CLEARANCE", "START_CLEARANCE", "customs.update", "import.clearance_started"),
            WorkflowTransitionDef.of("UNDER_CLEARANCE", "RELEASED", "RELEASE_CLEARANCE", "customs.update", "import.customs_released"),
            WorkflowTransitionDef.of("UNDER_CLEARANCE", "CUSTOMS_HOLD", "REPORT_HOLD", "customs.update", "import.customs_hold"),
            WorkflowTransitionDef.of("CUSTOMS_HOLD", "RELEASED", "RESOLVE_HOLD", "customs.update", "import.customs_hold_resolved"),
            WorkflowTransitionDef.of("RELEASED", "WAREHOUSE", "RECEIVE_INTO_WAREHOUSE", "warehouse.receive", "import.warehouse_received", null, "WAREHOUSE"),
            WorkflowTransitionDef.of("WAREHOUSE", "DELIVERY", "SEND_TO_DELIVERY", "delivery.assign", "import.delivery_started", null, "DELIVERY"),
            // Allow Confirm Arrival directly from export-side transit statuses shown in import queue.
            WorkflowTransitionDef.of("DISPATCHED", "ARRIVED", "CONFIRM_ARRIVAL", "warehouse.receive", "import.arrived", null, "IMPORT"),
            WorkflowTransitionDef.of("IN_TRANSIT", "ARRIVED", "CONFIRM_ARRIVAL", "warehouse.receive", "import.arrived", null, "IMPORT"),
            WorkflowTransitionDef.of("TERMINAL_ARRIVED", "MANIFEST_VERIFIED", "VERIFY_MANIFEST", "import.update", "import.manifest_verified"),
            WorkflowTransitionDef.of("MANIFEST_VERIFIED", "MAWB_RECEIVED", "RECEIVE_MAWB", "import.update", "import.mawb_received"),
            WorkflowTransitionDef.of("MAWB_RECEIVED", "RECEIVED", "RECEIVE_HAWBS", "warehouse.receive", "import.received"),
            WorkflowTransitionDef.of("RECEIVED", "DOCUMENTS_VERIFIED", "VERIFY_DOCUMENTS", "import.update", "import.document_verified"),
            WorkflowTransitionDef.of("RECEIVED", "PIECES_VERIFIED", "VERIFY_PIECES", "import.update", "import.pieces_verified"),
            WorkflowTransitionDef.of("DOCUMENTS_VERIFIED", "PIECES_VERIFIED", "VERIFY_PIECES", "import.update", "import.pieces_verified"),
            WorkflowTransitionDef.of("PIECES_VERIFIED", "DOCUMENTS_VERIFIED", "VERIFY_DOCUMENTS", "import.update", "import.document_verified"),
            WorkflowTransitionDef.of("PIECES_VERIFIED", "WEIGHT_VERIFIED", "VERIFY_WEIGHT", "import.update", "import.weight_verified"),
            WorkflowTransitionDef.of("DOCUMENTS_VERIFIED", "WEIGHT_VERIFIED", "VERIFY_WEIGHT", "import.update", "import.weight_verified"),
            WorkflowTransitionDef.of("WEIGHT_VERIFIED", "DAMAGE_INSPECTED", "COMPLETE_INSPECTION", "import.update", "import.damage_inspected"),
            WorkflowTransitionDef.of("DAMAGE_INSPECTED", "CUSTOMS_SUBMITTED", "SUBMIT_CUSTOMS", "customs.update", "import.customs_submitted"),
            WorkflowTransitionDef.of("CUSTOMS_SUBMITTED", "CUSTOMS_ASSESSED", "RECORD_ASSESSMENT", "customs.update", "import.customs_assessed"),
            WorkflowTransitionDef.of("CUSTOMS_ASSESSED", "CUSTOMS_PAID", "RECORD_DUTY_PAYMENT", "billing.payment", "import.customs_paid"),
            WorkflowTransitionDef.of("CUSTOMS_PAID", "CUSTOMS_INSPECTION", "SCHEDULE_INSPECTION", "customs.update", "import.customs_inspection"),
            WorkflowTransitionDef.of("CUSTOMS_INSPECTION", "CUSTOMS_CLEARED", "CUSTOMS_RELEASED", "customs.update", "import.customs_released"),
            WorkflowTransitionDef.of("CUSTOMS_INSPECTION", "CUSTOMS_HOLD", "REPORT_HOLD", "customs.update", "import.customs_hold"),
            WorkflowTransitionDef.of("CUSTOMS_HOLD", "CUSTOMS_CLEARED", "RESOLVE_HOLD", "import.update", "import.customs_hold_resolved"),
            WorkflowTransitionDef.of("CUSTOMS_CLEARED", "WAREHOUSE_RECEIVING", "RECEIVE_INTO_WAREHOUSE", "warehouse.receive", "import.warehouse_receiving", null, "WAREHOUSE"),
            WorkflowTransitionDef.of("RECEIVED", "EXCEPTION", "REPORT_DAMAGE", "import.update", "import.damage_reported"),
            WorkflowTransitionDef.of("RECEIVED", "EXCEPTION", "REPORT_MISSING", "import.update", "import.missing_reported"),
            WorkflowTransitionDef.of("EXCEPTION", "RECEIVED", "RESOLVE_EXCEPTION", "import.approve", "import.exception_resolved"),

            // Warehouse
            WorkflowTransitionDef.of("AWAITING_STORAGE", "STORED", "ASSIGN_SHELF", "warehouse.update", "warehouse.stored"),
            WorkflowTransitionDef.of("AWAITING_STORAGE", "STORED", "ASSIGN_BIN", "warehouse.update", "warehouse.stored"),
            WorkflowTransitionDef.of("WAREHOUSE_RECEIVING", "STORED", "ASSIGN_SHELF", "warehouse.update", "warehouse.stored"),
            WorkflowTransitionDef.of("WAREHOUSE_RECEIVING", "STORED", "ASSIGN_BIN", "warehouse.update", "warehouse.stored"),
            WorkflowTransitionDef.of("WAREHOUSE", "STORED", "ASSIGN_SHELF", "warehouse.update", "warehouse.stored"),
            WorkflowTransitionDef.of("WAREHOUSE", "STORED", "ASSIGN_BIN", "warehouse.update", "warehouse.stored"),

            // Billing
            WorkflowTransitionDef.of("WAITING_PAYMENT", "PAID", "RECEIVE_PAYMENT", "billing.payment", "billing.paid", null, "DELIVERY"),

            // Delivery
            WorkflowTransitionDef.of("WAITING_DELIVERY", "RIDER_ASSIGNED", "ASSIGN_RIDER", "delivery.assign", "delivery.rider_assigned"),
            WorkflowTransitionDef.of("RIDER_ASSIGNED", "OUT_FOR_DELIVERY", "START_DELIVERY", "delivery.update", "delivery.out_for_delivery"),
            WorkflowTransitionDef.of("OUT_FOR_DELIVERY", "DELIVERED", "COMPLETE_DELIVERY", "delivery.update", "delivery.delivered"),
            WorkflowTransitionDef.of("DELIVERED", "COMPLETED", "FINALIZE_DELIVERY", "delivery.update", "delivery.completed", null, "COMPLETED"),
            WorkflowTransitionDef.of("WAITING_ASSIGNMENT", "ASSIGNED", "ASSIGN_RIDER", "delivery.assign", "delivery.rider_assigned"),
            WorkflowTransitionDef.of("ASSIGNED", "STARTED", "START_DELIVERY", "delivery.update", "delivery.started"),
            WorkflowTransitionDef.of("STARTED", "ARRIVED", "ARRIVE_AT_DESTINATION", "delivery.update", "delivery.arrived"),
            WorkflowTransitionDef.of("ARRIVED", "DELIVERED", "CONFIRM_DELIVERY", "delivery.update", "delivery.delivered"),
            WorkflowTransitionDef.of("DELIVERED", "COMPLETED", "COMPLETE_TASK", "delivery.update", "delivery.completed"),
            WorkflowTransitionDef.of("WAITING_ASSIGNMENT", "CANCELLED", "CANCEL_TASK", "delivery.update", "delivery.cancelled")
    );

    public static Optional<WorkflowTransitionDef> find(String from, String action) {
        return TRANSITIONS.stream().filter(t -> t.from().equals(from) && t.action().equals(action)).findFirst();
    }

    public static List<WorkflowTransitionDef> findFrom(String from) {
        return TRANSITIONS.stream().filter(t -> t.from().equals(from)).toList();
    }
}
