package tz.co.sifex.api.operations;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class OperationsController {
    private final NamedParameterJdbcTemplate jdbc;

    public OperationsController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/api/v2/kpi")
    public ResponseEntity<?> kpi(Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        long exportToday = count("""
                select count(*) from master_awbs
                where deleted_at is null and workflow_stage::text = 'EXPORT' and created_at >= date_trunc('day', now())
                """);
        long importToday = count("""
                select count(*) from master_awbs
                where deleted_at is null and workflow_stage::text = 'IMPORT' and created_at >= date_trunc('day', now())
                """);
        long warehouseToday = count("""
                select count(*) from master_awbs
                where deleted_at is null and workflow_stage::text = 'WAREHOUSE' and created_at >= date_trunc('day', now())
                """);
        long invoicesToday = count("""
                select count(*) from billing_records where deleted_at is null and created_at >= date_trunc('day', now())
                """);
        double revenueToday = sumDouble("""
                select coalesce(sum(freight),0) from master_awbs where deleted_at is null and created_at >= date_trunc('day', now())
                """);
        double outstandingAmount = sumDouble("""
                select coalesce(sum(remaining_amount),0) from billing_records
                where deleted_at is null and status::text in ('WAITING_PAYMENT','UNPAID','PARTIAL_PAID')
                """);
        long waitingDelivery = count("select count(*) from delivery_tasks where deleted_at is null and status::text = 'WAITING_ASSIGNMENT'");
        long outForDelivery = count("""
                select count(*) from delivery_tasks where deleted_at is null and status::text in ('ASSIGNED','STARTED','ARRIVED')
                """);
        long deliveredToday = count("""
                select count(*) from delivery_tasks
                where deleted_at is null and status::text = 'DELIVERED' and delivered_at >= date_trunc('day', now())
                """);
        long cancelled = count("select count(*) from master_awbs where deleted_at is null and cargo_status::text = 'CANCELLED'");

        double avgWarehouse = round1(sumDouble("""
                select coalesce(avg(extract(epoch from (coalesce(updated_at, now()) - created_at)) / 3600), 0)
                from master_awbs where deleted_at is null and workflow_stage::text = 'WAREHOUSE'
                """));
        double avgBilling = round1(sumDouble("""
                select coalesce(avg(extract(epoch from (coalesce(fully_paid_at, updated_at) - created_at)) / 3600), 0)
                from billing_records where deleted_at is null
                """));
        double avgDelivery = round1(sumDouble("""
                select coalesce(avg(extract(epoch from (coalesce(delivered_at, updated_at) - created_at)) / 3600), 0)
                from delivery_tasks where deleted_at is null
                """));

        long deliveredTotal = count("""
                select count(*) from delivery_tasks where deleted_at is null and status::text in ('DELIVERED','COMPLETED')
                """);
        long deliveryTotal = count("select count(*) from delivery_tasks where deleted_at is null and status::text <> 'CANCELLED'");
        double successRate = deliveryTotal == 0 ? 0 : Math.round((deliveredTotal / (double) deliveryTotal) * 1000) / 10.0;

        long totalActive = count("""
                select count(*) from master_awbs
                where deleted_at is null and cargo_status::text not in ('DELIVERED','CANCELLED','POD_SIGNED')
                """);
        long totalShipments = count("select count(*) from master_awbs where deleted_at is null");
        long queueBacklog = count("""
                select count(*) from work_queue_items where status::text not in ('COMPLETED','CANCELLED','SKIPPED')
                """);
        long slaBreached = count("select count(*) from sla_trackers where status = 'BREACHED'");
        long slaWarning = count("select count(*) from sla_trackers where status = 'WARNING'");
        long slaOnTrack = count("select count(*) from sla_trackers where status = 'ON_TRACK'");
        long activeEscalations = count("""
                select count(*) from escalations where status::text in ('OPEN','ACKNOWLEDGED','IN_PROGRESS')
                """);
        long activeAssignments = count("""
                select count(*) from assignments where status in ('ASSIGNED','STARTED','ACCEPTED')
                """);
        long pendingJobs = count("""
                select count(*) from background_jobs where status::text in ('PENDING','QUEUED','RUNNING')
                """);
        long failedJobs = count("select count(*) from background_jobs where status::text = 'FAILED'");
        long totalDocuments = count("select count(*) from documents where deleted_at is null");
        long unassignedQueueItems = count("""
                select count(*) from work_queue_items where assigned_user_id is null and status::text = 'WAITING'
                """);

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("exportToday", exportToday);
        data.put("importToday", importToday);
        data.put("warehouseToday", warehouseToday);
        data.put("invoicesToday", invoicesToday);
        data.put("revenueToday", revenueToday);
        data.put("outstandingAmount", outstandingAmount);
        data.put("waitingDelivery", waitingDelivery);
        data.put("outForDelivery", outForDelivery);
        data.put("deliveredToday", deliveredToday);
        data.put("cancelled", cancelled);
        data.put("averageWarehouseTime", avgWarehouse);
        data.put("averageBillingTime", avgBilling);
        data.put("averageDeliveryTime", avgDelivery);
        data.put("shipmentSuccessRate", successRate);
        data.put("slaPerformance", successRate);
        data.put("totalActiveShipments", totalActive);
        data.put("totalShipments", totalShipments);
        data.put("queueBacklog", queueBacklog);
        data.put("slaBreached", slaBreached);
        data.put("slaWarning", slaWarning);
        data.put("slaOnTrack", slaOnTrack);
        data.put("activeEscalations", activeEscalations);
        data.put("activeAssignments", activeAssignments);
        data.put("pendingJobs", pendingJobs);
        data.put("failedJobs", failedJobs);
        data.put("totalDocuments", totalDocuments);
        data.put("unassignedQueueItems", unassignedQueueItems);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    @GetMapping("/api/v2/executive")
    public ResponseEntity<?> executive(@RequestParam(defaultValue = "dashboard") String scope,
                                       Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        if ("dashboard".equals(scope)) {
            long activeShipments = count("""
                    select count(*) from master_awbs where cargo_status::text not in ('DELIVERED','CANCELLED')
                    """);
            double revenue = sumDouble("select coalesce(sum(freight),0) from master_awbs where cargo_status::text <> 'CANCELLED'");
            long pendingBilling = count("""
                    select count(*) from billing_records where status::text in ('UNPAID','PARTIAL_PAID','WAITING_PAYMENT')
                    """);
            long slaOnTrack = count("select count(*) from sla_trackers where status = 'ON_TRACK'");
            long slaWarning = count("select count(*) from sla_trackers where status = 'WARNING'");
            long slaBreached = count("select count(*) from sla_trackers where status = 'BREACHED'");
            long slaTotal = count("select count(*) from sla_trackers");
            long queueBacklog = count("""
                    select count(*) from work_queue_items where status::text not in ('COMPLETED','CANCELLED','SKIPPED')
                    """);
            long activeEscalations = count("""
                    select count(*) from escalations where status::text in ('OPEN','ACKNOWLEDGED','IN_PROGRESS')
                    """);
            long activeJobs = count("""
                    select count(*) from background_jobs where status::text in ('QUEUED','RUNNING','PENDING')
                    """);
            long totalDocuments = count("select count(*) from documents where deleted_at is null");

            Map<String, Object> data = new LinkedHashMap<>();
            data.put("activeShipments", activeShipments);
            data.put("revenue", revenue);
            data.put("pendingBilling", pendingBilling);
            data.put("sla", Map.of("onTrack", slaOnTrack, "warning", slaWarning, "breached", slaBreached, "total", slaTotal));
            data.put("queueBacklog", queueBacklog);
            data.put("activeEscalations", activeEscalations);
            data.put("activeJobs", activeJobs);
            data.put("totalDocuments", totalDocuments);
            return ResponseEntity.ok(Map.of("success", true, "data", data));
        }

        if ("performance".equals(scope)) {
            long monthlyShipments = count("""
                    select count(*) from master_awbs where created_at >= date_trunc('month', now())
                    """);
            double monthlyRevenue = sumDouble("""
                    select coalesce(sum(freight),0) from master_awbs where created_at >= date_trunc('month', now())
                    """);
            double avgSeconds = sumDouble("""
                    select coalesce(avg(duration_seconds),0) from sla_trackers where completed_at is not null
                    """);

            Map<String, Object> data = new LinkedHashMap<>();
            data.put("monthlyShipments", monthlyShipments);
            data.put("monthlyRevenue", monthlyRevenue);
            data.put("avgProcessingMinutes", Math.round(avgSeconds / 60));
            return ResponseEntity.ok(Map.of("success", true, "data", data));
        }

        return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid scope"));
    }

    @GetMapping("/api/v2/operations")
    public ResponseEntity<?> operations(@RequestParam(defaultValue = "overview") String scope,
                                        Authentication authentication) {
        if (user(authentication) == null) return unauthorized();

        if ("overview".equals(scope)) {
            List<Map<String, Object>> queues = groupCount(
                    "select status::text as status, count(*) as \"_count\" from work_queue_items group by status order by status");
            List<Map<String, Object>> slaStats = groupCount(
                    "select status as status, count(*) as \"_count\" from sla_trackers group by status order by status");
            List<Map<String, Object>> escalations = groupCount("""
                    select status::text as status, severity::text as severity, count(*) as "_count"
                    from escalations group by status, severity order by status, severity
                    """);
            List<Map<String, Object>> assignments = groupCount(
                    "select status as status, count(*) as \"_count\" from assignments group by status order by status");
            List<Map<String, Object>> jobs = groupCount(
                    "select status::text as status, count(*) as \"_count\" from background_jobs group by status order by status");
            List<Map<String, Object>> documents = groupCount("""
                    select status::text as status, count(*) as "_count" from documents where deleted_at is null group by status order by status
                    """);

            long activeShipments = count("""
                    select count(*) from master_awbs where cargo_status::text not in ('DELIVERED','CANCELLED')
                    """);
            long slaBreaches = count("select count(*) from sla_trackers where status = 'BREACHED'");
            long overdueEscalations = count("""
                    select count(*) from escalations
                    where status::text in ('OPEN','ACKNOWLEDGED','IN_PROGRESS') and deadline_at < now()
                    """);
            long unassignedQueueItems = count("""
                    select count(*) from work_queue_items
                    where assigned_user_id is null and status::text not in ('COMPLETED','CANCELLED','SKIPPED')
                    """);

            Map<String, Object> sla = new LinkedHashMap<>();
            sla.put("breached", slaBreaches);
            sla.put("trackers", slaStats);

            Map<String, Object> data = new LinkedHashMap<>();
            data.put("queues", queues);
            data.put("sla", sla);
            data.put("escalations", escalations);
            data.put("overdueEscalations", overdueEscalations);
            data.put("assignments", assignments);
            data.put("jobs", jobs);
            data.put("documents", documents);
            data.put("activeShipments", activeShipments);
            data.put("unassignedQueueItems", unassignedQueueItems);
            return ResponseEntity.ok(Map.of("success", true, "data", data));
        }

        if ("bottlenecks".equals(scope)) {
            List<Map<String, Object>> bottlenecks = groupCount("""
                    select status::text as status, count(*) as "_count" from work_queue_items
                    where status::text in ('WAITING','ASSIGNED')
                    group by status order by count(*) desc limit 20
                    """);
            long slaThreshold = count("select count(*) from sla_trackers where status = 'WARNING'");
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("bottlenecks", bottlenecks);
            data.put("slaThreshold", slaThreshold);
            return ResponseEntity.ok(Map.of("success", true, "data", data));
        }

        return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid scope"));
    }

    private AuthenticatedUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null;
        return u;
    }

    private ResponseEntity<?> unauthorized() {
        return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
    }

    private long count(String sql) {
        Long value = jdbc.queryForObject(sql, new MapSqlParameterSource(), Long.class);
        return value == null ? 0L : value;
    }

    private double sumDouble(String sql) {
        Double value = jdbc.queryForObject(sql, new MapSqlParameterSource(), Double.class);
        return value == null ? 0d : value;
    }

    private double round1(double value) {
        return Math.round(value * 10) / 10.0;
    }

    private List<Map<String, Object>> groupCount(String sql) {
        return jdbc.queryForList(sql, new MapSqlParameterSource());
    }
}
