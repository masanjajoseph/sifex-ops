package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/api/v2")
public class Analytics {
    private final Records store;

    public Analytics(Records store) {
        this.store = store;
    }

    @GetMapping("/analytics")
    @Transactional(readOnly = true)
    public Object report(
            @RequestParam(required = false) String dateFrom,
            @RequestParam(required = false) String dateTo) {
        var p = param("start", dateFrom).addValue("end", dateTo);
        var report = new LinkedHashMap<String, Object>();
        report.put(
                "topCustomers",
                store.rows(
                        """
select b.customer_id,sum(b.total_amount) revenue,
case when c.id is not null then jsonb_build_object('id',c.id,'name',c.name,'code',c.code) end customer
from billing_records b left join customers c on c.id=b.customer_id where b.deleted_at is null
group by b.customer_id,c.id order by revenue desc limit 10
""",
                        p));
        report.put(
                "warehouseUtilization",
                store.one(
                        """
select *,coalesce(round(100.0*current_storage/nullif(total_capacity,0),2),0) utilization_rate from (
select (select count(*) from warehouse_inventory where status<>'DISPATCHED' and deleted_at is null) current_storage,
(select coalesce(sum(capacity),0) from warehouse_zones where is_active) total_capacity,
(select count(*) from storage_locations where is_active) total_locations) w
""",
                        p));
        report.put(
                "paymentCollectionRate",
                store.one(
                        """
select coalesce(sum(total_amount),0) total_invoiced,coalesce(sum(paid_amount),0) total_collected,
coalesce(round((100.0*sum(paid_amount)/nullif(sum(total_amount),0))::numeric,2),0) collection_rate
from billing_records where deleted_at is null and created_at between
coalesce(:start::timestamptz,now()-interval '1 year') and coalesce(:end::timestamptz,now())
""",
                        p));
        var topRoutes =
                store.db.queryForList(
                        """
                        SELECT
                          os.code as origin_code,
                          ds.code as destination_code,
                          COUNT(*)::int as shipment_count,
                          SUM(m.awb_pieces)::int as total_pieces,
                          SUM(m.awb_weight)::float as total_weight
                        FROM master_awbs m
                        JOIN stations os ON os.id = m.origin_station_id
                        JOIN stations ds ON ds.id = m.destination_station_id
                        WHERE m.deleted_at IS NULL
                          AND m.created_at >= coalesce(:start::timestamptz,now()-interval '1 year')
                          AND m.created_at <= coalesce(:end::timestamptz,now())
                        GROUP BY os.code, ds.code
                        ORDER BY shipment_count DESC
                        LIMIT 10
                        """,
                        p);
        report.put("topRoutes", topRoutes);
        var topDestinations =
                store.db.queryForList(
                        """
                        SELECT
                          s.code as station_code,
                          s.name as station_name,
                          COUNT(*)::int as shipment_count
                        FROM master_awbs m
                        JOIN stations s ON s.id = m.destination_station_id
                        WHERE m.deleted_at IS NULL
                          AND m.created_at >= coalesce(:start::timestamptz,now()-interval '1 year')
                          AND m.created_at <= coalesce(:end::timestamptz,now())
                        GROUP BY s.code, s.name
                        ORDER BY shipment_count DESC
                        LIMIT 10
                        """,
                        p);
        report.put("topDestinations", topDestinations);
        var avgTransitTime =
                store.db.queryForList(
                        """
SELECT
  AVG(EXTRACT(EPOCH FROM (dt.delivered_at - m.departed_at)) / 86400)::float as avg_transit_days,
  COUNT(*)::int as sample_size
FROM delivery_tasks dt
JOIN master_awbs m ON m.id = dt.master_awb_id
WHERE dt.status IN ('DELIVERED', 'COMPLETED')
  AND dt.delivered_at IS NOT NULL
  AND m.departed_at IS NOT NULL
  AND dt.delivered_at >= coalesce(:start::timestamptz,now()-interval '1 year')
  AND dt.delivered_at <= coalesce(:end::timestamptz,now())
""",
                        p);
        report.put("avgTransitTime", avgTransitTime.getFirst());
        var avgProcessingTime =
                store.db.queryForList(
                        """
 SELECT
   stage,
   AVG(duration_hours)::float as avg_hours,
   COUNT(*)::int as sample_size
 FROM (
   SELECT
     'DISPATCH' as stage,
     EXTRACT(EPOCH FROM (m.departed_at - m.created_at)) / 3600 as duration_hours
   FROM master_awbs m
   WHERE m.departed_at IS NOT NULL AND m.created_at >= coalesce(:start::timestamptz,now()-interval '1 year') AND m.created_at <= coalesce(:end::timestamptz,now())
   UNION ALL
   SELECT
     'TRANSIT' as stage,
     EXTRACT(EPOCH FROM (m.arrived_at - m.departed_at)) / 3600 as duration_hours
   FROM master_awbs m
   WHERE m.arrived_at IS NOT NULL AND m.departed_at IS NOT NULL AND m.created_at >= coalesce(:start::timestamptz,now()-interval '1 year') AND m.created_at <= coalesce(:end::timestamptz,now())
   UNION ALL
   SELECT
     'CLEARANCE' as stage,
     EXTRACT(EPOCH FROM (m.updated_at - m.arrived_at)) / 3600 as duration_hours
   FROM master_awbs m
   WHERE m.arrived_at IS NOT NULL AND m.created_at >= coalesce(:start::timestamptz,now()-interval '1 year') AND m.created_at <= coalesce(:end::timestamptz,now())
   UNION ALL
   SELECT
     'DELIVERY' as stage,
     EXTRACT(EPOCH FROM (dt.delivered_at - dt.created_at)) / 3600 as duration_hours
   FROM delivery_tasks dt
   WHERE dt.delivered_at IS NOT NULL AND dt.created_at >= coalesce(:start::timestamptz,now()-interval '1 year') AND dt.created_at <= coalesce(:end::timestamptz,now())
 ) stages
 GROUP BY stage
order by avg_hours desc
""",
                        p);
        report.put("avgProcessingTime", avgProcessingTime);
        var deliverySuccessRate =
                store.db.queryForList(
                        """
  select total,coalesce(delivered,0) delivered,coalesce(cancelled,0) cancelled,coalesce(round(100.0*delivered/nullif(total,0),2),0) success_rate from (
  SELECT
    COUNT(*)::int as total,
    SUM(CASE WHEN status IN ('DELIVERED', 'COMPLETED') THEN 1 ELSE 0 END)::int as delivered,
    SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END)::int as cancelled
  FROM delivery_tasks
  WHERE deleted_at IS NULL
    AND created_at >= coalesce(:start::timestamptz,now()-interval '1 year')
    AND created_at <= coalesce(:end::timestamptz,now())
) q
""",
                        p);
        report.put("deliverySuccessRate", store.row(deliverySuccessRate.getFirst()));
        var lateDeliveries =
                store.db.queryForList(
                        """
SELECT
  COUNT(*)::int as late_count
FROM delivery_tasks dt
JOIN master_awbs m ON m.id = dt.master_awb_id
WHERE dt.status IN ('DELIVERED', 'COMPLETED')
  AND dt.delivered_at IS NOT NULL
  AND m.expected_arrival_date IS NOT NULL
  AND dt.delivered_at > m.expected_arrival_date
  AND dt.delivered_at >= coalesce(:start::timestamptz,now()-interval '1 year')
  AND dt.delivered_at <= coalesce(:end::timestamptz,now())
""",
                        p);
        report.put("lateDeliveries", lateDeliveries.getFirst().get("late_count"));
        report.put("operationalBottlenecks", avgProcessingTime.stream().limit(3).toList());
        return ok(report);
    }
}
