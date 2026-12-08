package tz.co.sifex.api.reports;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;

/** Workspace report summary backed directly by operational tables. */
@RestController
@RequestMapping("/api/v2/reports")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class ReportController {
    private final NamedParameterJdbcTemplate jdbc;
    public ReportController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> get(@RequestParam(defaultValue = "all") String type,
                                 @RequestParam(required = false, name = "from") String from,
                                 @RequestParam(required = false, name = "dateFrom") String dateFrom,
                                 @RequestParam(required = false, name = "dateTo") String dateTo,
                                 Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        OffsetDateTime start = parse(dateFrom != null ? dateFrom : from, OffsetDateTime.now(ZoneOffset.UTC).minusYears(1));
        OffsetDateTime end = parse(dateTo, OffsetDateTime.now(ZoneOffset.UTC));
        if (!"all".equals(type)) return ResponseEntity.status(400).body(Map.of("success", false, "error", "Only the workspace 'all' report is currently available through this endpoint"));
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("from", start).addValue("to", end);

        int shipmentTotal = count("select count(*) from master_awbs where deleted_at is null and created_at between :from and :to", p);
        int arrived = count("select count(*) from master_awbs where deleted_at is null and created_at between :from and :to and cargo_status::text in ('ARRIVED','OFFLOADED')", p);
        int warehouse = count("select count(*) from master_awbs where deleted_at is null and created_at between :from and :to and workflow_stage::text='WAREHOUSE'", p);
        int delivered = count("select count(*) from master_awbs where deleted_at is null and created_at between :from and :to and cargo_status::text in ('DELIVERED','POD_SIGNED')", p);
        List<Map<String,Object>> byStage = jdbc.queryForList("select workflow_stage::text as \"workflowStage\", count(*)::int as \"_count\" from master_awbs where deleted_at is null and created_at between :from and :to group by workflow_stage order by count(*) desc", p);
        List<Map<String,Object>> byCargoStatus = jdbc.queryForList("select cargo_status::text as \"cargoStatus\", count(*)::int as \"_count\" from master_awbs where deleted_at is null and created_at between :from and :to group by cargo_status order by count(*) desc", p);

        Map<String,Object> invoice = jdbc.queryForList("""
                select count(*)::int as "totalInvoices", coalesce(sum(total_amount),0) as "totalAmount",
                       count(*) filter (where status::text='PAID')::int as "paidInvoices", coalesce(sum(paid_amount),0) as "paidAmount",
                       count(*) filter (where remaining_amount > 0)::int as "unpaidInvoices", coalesce(sum(paid_amount),0) as revenue
                from billing_records where deleted_at is null and created_at between :from and :to
                """, p).get(0);
        List<Map<String,Object>> invoiceStatuses = jdbc.queryForList("select status::text as status, count(*)::int as \"_count\", coalesce(sum(total_amount),0) as \"_sumTotalAmount\" from billing_records where deleted_at is null and created_at between :from and :to group by status", p);
        List<Map<String,Object>> deliveries = jdbc.queryForList("select status::text as status, count(*)::int as \"_count\" from delivery_tasks where deleted_at is null and created_at between :from and :to group by status", p);
        int assigned = count("select count(*) from delivery_tasks where deleted_at is null and created_at between :from and :to and status::text='ASSIGNED'", p);
        int completed = count("select count(*) from delivery_tasks where deleted_at is null and created_at between :from and :to and status::text in ('DELIVERED','COMPLETED')", p);
        int failed = count("select count(*) from delivery_tasks where deleted_at is null and created_at between :from and :to and status::text='CANCELLED'", p);
        int totalCustomers = count("select count(*) from customers where deleted_at is null", new MapSqlParameterSource());
        int activeCustomers = count("select count(*) from customers where deleted_at is null and is_active=true", new MapSqlParameterSource());
        List<Map<String,Object>> topCustomers = jdbc.queryForList("""
                select h.shipper_id::text as "customerId", c.name as "customerName", count(*)::int as "shipmentCount"
                from house_awbs h join customers c on c.id=h.shipper_id
                where h.deleted_at is null and h.created_at between :from and :to group by h.shipper_id,c.name order by count(*) desc limit 10
                """, p);
        Map<String,Object> shipments = new LinkedHashMap<>(); shipments.put("total",shipmentTotal);shipments.put("arrived",arrived);shipments.put("warehouse",warehouse);shipments.put("delivered",delivered);shipments.put("pending",Math.max(0,shipmentTotal-arrived-warehouse-delivered));shipments.put("byStage",byStage);shipments.put("byStatus",byCargoStatus);
        Map<String,Object> invoices = new LinkedHashMap<>(invoice);invoices.put("byStatus",invoiceStatuses);
        Map<String,Object> delivery = new LinkedHashMap<>();delivery.put("assigned",assigned);delivery.put("completed",completed);delivery.put("failed",failed);delivery.put("byStatus",deliveries);
        Map<String,Object> customers = new LinkedHashMap<>();customers.put("totalCustomers",totalCustomers);customers.put("activeCustomers",activeCustomers);customers.put("topCustomers",topCustomers);
        Map<String,Object> result = new LinkedHashMap<>();result.put("shipments",shipments);result.put("invoices",invoices);result.put("deliveries",delivery);result.put("customers",customers);
        return ResponseEntity.ok(Map.of("success",true,"data",result));
    }
    private int count(String sql,MapSqlParameterSource p){Integer n=jdbc.queryForObject(sql,p,Integer.class);return n==null?0:n;}
    private OffsetDateTime parse(String value,OffsetDateTime fallback){try{return value==null||value.isBlank()?fallback:OffsetDateTime.parse(value);}catch(Exception ignored){return fallback;}}
}
