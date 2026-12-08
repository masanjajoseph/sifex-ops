package tz.co.sifex.api.dashboard;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v2/dashboard")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class DashboardController {
    private final NamedParameterJdbcTemplate jdbc;

    public DashboardController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping
    public ResponseEntity<?> root(Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();

        String departmentCode = null;
        if (user.departmentId() != null && !user.departmentId().isBlank()) {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "select code from departments where id = :id::uuid and deleted_at is null",
                    new MapSqlParameterSource("id", user.departmentId()));
            if (!rows.isEmpty() && rows.get(0).get("code") != null) departmentCode = String.valueOf(rows.get(0).get("code"));
        }

        long activeShipments = count("select count(*) from master_awbs where deleted_at is null and cargo_status::text not in ('DELIVERED','CANCELLED')");
        long warehouseItems = count("select count(*) from warehouse_inventory where deleted_at is null and status::text <> 'DISPATCHED'");
        long customsAlerts = count("select count(*) from customs_declarations where deleted_at is null and status::text in ('CUSTOMS_HOLD','CUSTOMS_QUERY','UNDER_REVIEW')");
        long flightsInTransit = count("select count(*) from flights where deleted_at is null and status in ('SCHEDULED','BOARDING','DEPARTED')");
        long onTimeRate = count("select count(*) from master_awbs where deleted_at is null and cargo_status::text in ('DELIVERED','POD_SIGNED')");
        long totalMawb = count("select count(*) from master_awbs where deleted_at is null");
        long exportDraftCount = count("select count(*) from master_awbs where workflow_status = 'DRAFT' and deleted_at is null");
        long exportPendingHawb = count("select count(*) from master_awbs where workflow_status = 'VALIDATED' and deleted_at is null");
        long importWaitingVerification = count("select count(*) from master_awbs where workflow_status = 'RECEIVED' and deleted_at is null");
        long warehouseAwaitingStorage = count("select count(*) from master_awbs where workflow_status = 'WAREHOUSE_RECEIVING' and deleted_at is null");
        long warehouseWaitingPayment = count("select count(*) from billing_records where status::text = 'WAITING_PAYMENT' and deleted_at is null");
        long waitingDeliveryQ = count("select count(*) from house_awbs where workflow_status = 'WAITING_DELIVERY' and deleted_at is null");
        long deliveryActiveQ = count("select count(*) from delivery_assignments where status in ('RIDER_ASSIGNED','OUT_FOR_DELIVERY')");

        double revenue = sumDouble("select coalesce(sum(freight),0) from master_awbs where deleted_at is null");
        double billingOutstanding = sumDouble("select coalesce(sum(remaining_amount),0) from billing_records where deleted_at is null");

        Map<String, Object> billingSummary = new LinkedHashMap<>();
        billingSummary.put("totalAmount", sumDouble("select coalesce(sum(total_amount),0) from billing_records where deleted_at is null"));
        billingSummary.put("paidAmount", sumDouble("select coalesce(sum(paid_amount),0) from billing_records where deleted_at is null"));
        billingSummary.put("remainingAmount", billingOutstanding);
        billingSummary.put("recordCount", count("select count(*) from billing_records where deleted_at is null"));

        long inventoryCount = count("select count(*) from warehouse_inventory where deleted_at is null");

        List<Map<String, Object>> scans = jdbc.queryForList("""
                select id::text as id, event_type as "eventType", barcode, success,
                       created_at as "createdAt", user_id::text as "userId"
                from shipment_scans order by created_at desc limit 5
                """, new MapSqlParameterSource());

        List<Map<String, Object>> alerts = jdbc.queryForList("""
                select id::text as id, declaration_number as "declarationNumber", status::text as status,
                       coalesce(submitted_at, created_at) as "createdAt"
                from customs_declarations
                where deleted_at is null and status::text in ('CUSTOMS_HOLD','CUSTOMS_QUERY','UNDER_REVIEW')
                order by submitted_at desc limit 5
                """, new MapSqlParameterSource());

        List<Map<String, Object>> flights = jdbc.queryForList("""
                select id::text as id, flight_number as "flightNumber", status,
                       departure_time as "departureTime", total_capacity as "totalCapacity", available_capacity as "availableCapacity"
                from flights where deleted_at is null and departure_time >= now()
                order by departure_time asc limit 5
                """, new MapSqlParameterSource());

        List<Map<String, Object>> stations = jdbc.queryForList(
                "select id::text as id, code::text as code, name from stations where deleted_at is null",
                new MapSqlParameterSource());
        List<Map<String, Object>> stationActivity = new ArrayList<>();
        for (Map<String, Object> station : stations) {
            String stationId = String.valueOf(station.get("id"));
            long shipments = count("""
                    select count(*) from master_awbs
                    where deleted_at is null and (origin_station_id = :id::uuid or destination_station_id = :id::uuid)
                    """, new MapSqlParameterSource("id", stationId));
            long scansCount = count("select count(*) from shipment_scans where station_id = :id", new MapSqlParameterSource("id", stationId));
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("station", station.get("code"));
            item.put("name", station.get("name"));
            item.put("shipments", shipments);
            item.put("scans", scansCount);
            stationActivity.add(item);
        }

        Map<String, Object> kpi = new LinkedHashMap<>();
        kpi.put("activeShipments", activeShipments);
        kpi.put("warehouseItems", warehouseItems);
        kpi.put("customsAlerts", customsAlerts);
        kpi.put("flightsInTransit", flightsInTransit);
        kpi.put("revenue", revenue);
        kpi.put("onTimeRate", totalMawb > 0 ? Math.round((onTimeRate / (double) totalMawb) * 1000) / 10.0 : 0);
        kpi.put("totalShipments", totalMawb);

        Map<String, Object> moduleKpis = new LinkedHashMap<>();
        moduleKpis.put("EXPORT", Map.of("draftCount", exportDraftCount, "pendingHawb", exportPendingHawb, "activeShipments", activeShipments));
        moduleKpis.put("IMPORT", Map.of("waitingVerification", importWaitingVerification, "totalArrived", importWaitingVerification));
        moduleKpis.put("WAREHOUSE", Map.of("awaitingStorage", warehouseAwaitingStorage, "waitingPayment", warehouseWaitingPayment, "totalInventory", inventoryCount));
        moduleKpis.put("BILLING", Map.of("waitingPayment", warehouseWaitingPayment, "outstanding", billingOutstanding));
        moduleKpis.put("DELIVERY", Map.of("waitingDelivery", waitingDeliveryQ, "activeDeliveries", deliveryActiveQ));

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("kpi", kpi);
        data.put("moduleKpis", moduleKpis);
        data.put("userDepartment", departmentCode);
        data.put("recentScans", scans);
        data.put("customsAlerts", alerts);
        data.put("flights", flights);
        data.put("billing", billingSummary);
        data.put("stationActivity", stationActivity);
        data.put("inventoryStats", Map.of("total", inventoryCount));

        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @GetMapping("/export")
    public ResponseEntity<?> export(Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        long draftCount = count("select count(*) from master_awbs where workflow_status = 'DRAFT' and workflow_stage::text = 'EXPORT' and deleted_at is null");
        long validatedCount = count("select count(*) from master_awbs where workflow_status = 'VALIDATED' and workflow_stage::text = 'EXPORT' and deleted_at is null");
        long hawbGeneratedCount = count("select count(*) from master_awbs where workflow_status = 'HAWB_GENERATED' and workflow_stage::text = 'EXPORT' and deleted_at is null");
        long loadingCount = count("select count(*) from master_awbs where workflow_status = 'LOADING' and workflow_stage::text = 'EXPORT' and deleted_at is null");
        long loadedCount = count("select count(*) from master_awbs where workflow_status = 'LOADED' and workflow_stage::text = 'EXPORT' and deleted_at is null");
        long mawbAssignedCount = count("select count(*) from master_awbs where workflow_status = 'MAWB_ASSIGNED' and workflow_stage::text = 'EXPORT' and deleted_at is null");
        long readyForDispatchCount = count("""
                select count(*) from master_awbs
                where workflow_status in ('MANIFEST_CREATED','FLIGHT_ASSIGNED','READY_FOR_DISPATCH')
                  and workflow_stage::text = 'EXPORT' and deleted_at is null
                """);
        long dispatchedToday = count("""
                select count(*) from master_awbs
                where workflow_status = 'DISPATCHED' and workflow_stage::text = 'EXPORT' and deleted_at is null
                  and updated_at >= date_trunc('day', now())
                """);
        long flightsToday = count("""
                select count(*) from flights
                where departure_time >= now() and departure_time < date_trunc('day', now()) + interval '1 day'
                  and deleted_at is null
                """);

        List<Map<String, Object>> pipeline = jdbc.queryForList("""
                select workflow_status as status, count(*) as count
                from master_awbs
                where deleted_at is null and workflow_stage::text = 'EXPORT'
                group by workflow_status
                """, new MapSqlParameterSource());
        Map<String, Long> pipelineCounts = new LinkedHashMap<>();
        for (Map<String, Object> row : pipeline) {
            pipelineCounts.put(String.valueOf(row.get("status")), ((Number) row.get("count")).longValue());
        }
        long acceptedCount = sumStatuses(pipelineCounts, "ACCEPTED");
        long assignedCount = sumStatuses(pipelineCounts, "ASSIGNED");
        long manifestedCount = sumStatuses(pipelineCounts, "MANIFESTED");
        long departedCount = sumStatuses(pipelineCounts, "DEPARTED");
        long inTransitCount = sumStatuses(pipelineCounts, "IN_TRANSIT", "PRE_ARRIVAL");

        double totalRevenueMonth = sumDouble("""
                select coalesce(sum(total_amount),0) from billing_records
                where deleted_at is null and created_at >= date_trunc('month', now())
                """);
        double avgProcessingTime = sumDouble("""
                select coalesce(avg(extract(epoch from (departed_at - created_at)) / 3600), 0)
                from master_awbs
                where departed_at is not null and created_at >= date_trunc('month', now())
                """);
        avgProcessingTime = Math.round(avgProcessingTime * 100) / 100.0;

        double totalCapacity = sumDouble("select coalesce(sum(total_capacity),0) from flights where deleted_at is null and status <> 'CANCELLED'");
        double availableCapacity = sumDouble("select coalesce(sum(available_capacity),0) from flights where deleted_at is null and status <> 'CANCELLED'");
        double utilizationRate = totalCapacity > 0
                ? Math.round(((totalCapacity - availableCapacity) / totalCapacity) * 10000) / 100.0
                : 0;

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("acceptedCount", acceptedCount);
        data.put("assignedCount", assignedCount);
        data.put("manifestedCount", manifestedCount);
        data.put("departedCount", departedCount);
        data.put("inTransitCount", inTransitCount);
        data.put("draftCount", draftCount);
        data.put("validatedCount", validatedCount);
        data.put("hawbGeneratedCount", hawbGeneratedCount);
        data.put("loadingCount", loadingCount);
        data.put("loadedCount", loadedCount);
        data.put("mawbAssignedCount", mawbAssignedCount);
        data.put("readyForDispatchCount", readyForDispatchCount);
        data.put("dispatchedToday", dispatchedToday);
        data.put("flightsToday", flightsToday);
        data.put("totalRevenueMonth", totalRevenueMonth);
        data.put("avgProcessingTime", avgProcessingTime);
        data.put("flightUtilization", Map.of(
                "totalCapacity", totalCapacity,
                "availableCapacity", availableCapacity,
                "utilizationRate", utilizationRate));
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @GetMapping("/import")
    public ResponseEntity<?> imports(Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        long preArrival = count("select count(*) from master_awbs where workflow_status = 'PRE_ARRIVAL' and deleted_at is null");
        long terminalArrived = count("select count(*) from master_awbs where workflow_status = 'TERMINAL_ARRIVED' and deleted_at is null");
        long pendingInspection = count("""
                select count(*) from master_awbs
                where workflow_status in ('RECEIVED','DOCUMENTS_VERIFIED','PIECES_VERIFIED','WEIGHT_VERIFIED','DAMAGE_INSPECTED')
                  and deleted_at is null
                """);
        long customsPending = count("""
                select count(*) from master_awbs
                where workflow_status in ('CUSTOMS_SUBMITTED','CUSTOMS_ASSESSED','CUSTOMS_PAID','CUSTOMS_INSPECTION')
                  and deleted_at is null
                """);
        long readyForWarehouse = count("select count(*) from master_awbs where workflow_status = 'WAREHOUSE_RECEIVING' and deleted_at is null");
        long exceptionCount = count("select count(*) from master_awbs where workflow_status = 'EXCEPTION' and deleted_at is null");
        long customsHold = count("select count(*) from master_awbs where cargo_status::text = 'CUSTOMS_HOLD' and deleted_at is null");
        long totalImport = count("""
                select count(*) from master_awbs
                where workflow_status in ('PRE_ARRIVAL','TERMINAL_ARRIVED','MANIFEST_VERIFIED','MAWB_RECEIVED','RECEIVED',
                    'DOCUMENTS_VERIFIED','PIECES_VERIFIED','WEIGHT_VERIFIED','DAMAGE_INSPECTED','CUSTOMS_SUBMITTED',
                    'CUSTOMS_ASSESSED','CUSTOMS_PAID','CUSTOMS_INSPECTION','CUSTOMS_CLEARED','WAREHOUSE_RECEIVING','EXCEPTION')
                  and deleted_at is null
                """);
        long releasedToday = count("""
                select count(*) from master_awbs
                where workflow_status = 'WAREHOUSE_RECEIVING' and updated_at >= date_trunc('day', now()) and deleted_at is null
                """);
        long manifestedCount = count("select count(*) from master_awbs where workflow_status = 'MANIFEST_VERIFIED' and deleted_at is null");

        double avgProcessingTime = sumDouble("""
                select coalesce(avg(extract(epoch from (updated_at - created_at)) / 3600), 0)
                from master_awbs
                where workflow_status = 'WAREHOUSE_RECEIVING' and updated_at is not null and created_at is not null
                """);
        avgProcessingTime = Math.round(avgProcessingTime * 100) / 100.0;
        long receivedMonth = count("""
                select count(*) from master_awbs
                where workflow_status in ('RECEIVED','DOCUMENTS_VERIFIED','PIECES_VERIFIED','WEIGHT_VERIFIED','DAMAGE_INSPECTED')
                  and deleted_at is null and updated_at >= date_trunc('month', now())
                """);

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("preArrival", preArrival);
        data.put("terminalArrived", terminalArrived);
        data.put("pendingInspection", pendingInspection);
        data.put("customsPending", customsPending);
        data.put("readyForWarehouse", readyForWarehouse);
        data.put("exceptionCount", exceptionCount);
        data.put("customsHold", customsHold);
        data.put("totalImport", totalImport);
        data.put("releasedToday", releasedToday);
        data.put("manifestedCount", manifestedCount);
        data.put("avgProcessingTime", avgProcessingTime);
        data.put("receivedMonth", receivedMonth);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @GetMapping("/warehouse")
    public ResponseEntity<?> warehouse(Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        long awaitingStorage = count("""
                select count(*) from master_awbs
                where workflow_status in ('WAREHOUSE_RECEIVING','WAREHOUSE') and deleted_at is null
                """);
        long stored = count("select count(*) from house_awbs where workflow_status = 'STORED' and deleted_at is null");
        long waitingPayment = count("select count(*) from billing_records where status::text = 'WAITING_PAYMENT' and deleted_at is null");
        long storedToday = count("""
                select count(*) from master_awbs
                where workflow_status in ('AWAITING_STORAGE','STORED','INVOICE_GENERATED','WAITING_PAYMENT')
                  and updated_at >= date_trunc('day', now()) and deleted_at is null
                """);
        long invoiceGenerated = count("select count(*) from master_awbs where workflow_status = 'INVOICE_GENERATED' and deleted_at is null");
        long totalInventory = count("select count(*) from house_awbs where workflow_stage::text = 'WAREHOUSE' and deleted_at is null");
        long dispatchedToday = count("""
                select count(*) from house_awbs
                where workflow_stage::text = 'DELIVERY' and updated_at >= date_trunc('day', now()) and deleted_at is null
                """);
        double avgStorageTime = sumDouble("""
                select coalesce(avg(extract(epoch from (now() - created_at)) / 86400), 0)
                from house_awbs where workflow_stage::text = 'WAREHOUSE' and deleted_at is null
                """);
        avgStorageTime = Math.round(avgStorageTime * 100) / 100.0;
        double turnoverRate = totalInventory + dispatchedToday > 0
                ? Math.round((dispatchedToday / (double) (totalInventory + dispatchedToday)) * 10000) / 100.0
                : 0;
        long totalCapacity = (long) sumDouble("select coalesce(sum(capacity),0) from warehouse_zones where is_active = true");

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("awaitingStorage", awaitingStorage);
        data.put("stored", stored);
        data.put("waitingPayment", waitingPayment);
        data.put("storedToday", storedToday);
        data.put("invoiceGenerated", invoiceGenerated);
        data.put("totalInventory", totalInventory);
        data.put("avgStorageTime", avgStorageTime);
        data.put("turnoverRate", turnoverRate);
        data.put("totalCapacity", totalCapacity);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @GetMapping("/billing")
    public ResponseEntity<?> billing(Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        long waitingPayment = count("select count(*) from billing_records where status::text = 'WAITING_PAYMENT' and deleted_at is null");
        long paidToday = count("""
                select count(*) from billing_records
                where status::text = 'PAID' and updated_at >= date_trunc('day', now()) and deleted_at is null
                """);
        double totalOutstanding = sumDouble("select coalesce(sum(remaining_amount),0) from billing_records where deleted_at is null");
        double totalCollected = sumDouble("select coalesce(sum(paid_amount),0) from billing_records where deleted_at is null");
        double totalInvoiced = sumDouble("select coalesce(sum(total_amount),0) from billing_records where deleted_at is null");
        long totalRecords = count("select count(*) from billing_records where deleted_at is null");
        double avgPaymentTime = sumDouble("""
                select coalesce(avg(extract(epoch from (p.payment_date - br.invoiced_at)) / 86400), 0)
                from payments p join billing_records br on br.id = p.billing_record_id
                where br.invoiced_at is not null and p.payment_date is not null
                """);
        avgPaymentTime = Math.round(avgPaymentTime * 100) / 100.0;
        long invoiceCountMonth = count("""
                select count(*) from billing_records
                where deleted_at is null and created_at >= date_trunc('month', now())
                """);
        double collectionRate = totalInvoiced > 0 ? Math.round((totalCollected / totalInvoiced) * 10000) / 100.0 : 0;

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("waitingPayment", waitingPayment);
        data.put("paidToday", paidToday);
        data.put("totalOutstanding", totalOutstanding);
        data.put("totalCollected", totalCollected);
        data.put("totalInvoiced", totalInvoiced);
        data.put("totalRecords", totalRecords);
        data.put("avgPaymentTime", avgPaymentTime);
        data.put("invoiceCountMonth", invoiceCountMonth);
        data.put("collectionRate", collectionRate);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @GetMapping("/delivery")
    public ResponseEntity<?> delivery(Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        long waitingAssignment = count("select count(*) from delivery_tasks where status::text = 'WAITING_ASSIGNMENT' and deleted_at is null");
        long assigned = count("select count(*) from delivery_tasks where status::text = 'ASSIGNED' and deleted_at is null");
        long started = count("select count(*) from delivery_tasks where status::text = 'STARTED' and deleted_at is null");
        long deliveredToday = count("""
                select count(*) from delivery_tasks
                where status::text in ('DELIVERED','COMPLETED') and delivered_at >= date_trunc('day', now()) and deleted_at is null
                """);
        long totalActive = count("""
                select count(*) from delivery_tasks
                where status::text in ('ASSIGNED','STARTED','ARRIVED') and deleted_at is null
                """);
        long cancelled = count("select count(*) from delivery_tasks where status::text = 'CANCELLED' and deleted_at is null");

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("waitingAssignment", waitingAssignment);
        data.put("assigned", assigned);
        data.put("started", started);
        data.put("deliveredToday", deliveredToday);
        data.put("totalActive", totalActive);
        data.put("cancelled", cancelled);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    private AuthenticatedUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null;
        return u;
    }

    private ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
    }

    private long count(String sql) {
        return count(sql, new MapSqlParameterSource());
    }

    private long count(String sql, MapSqlParameterSource params) {
        Long value = jdbc.queryForObject(sql, params, Long.class);
        return value == null ? 0L : value;
    }

    private double sumDouble(String sql) {
        Double value = jdbc.queryForObject(sql, new MapSqlParameterSource(), Double.class);
        return value == null ? 0d : value;
    }

    private long sumStatuses(Map<String, Long> counts, String... statuses) {
        long total = 0L;
        for (String status : statuses) total += counts.getOrDefault(status, 0L);
        return total;
    }
}
