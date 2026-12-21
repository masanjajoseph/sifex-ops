package tz.co.sifex.api.delivery;

import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

@RestController
@RequestMapping("/api/v2/driver")
public class DriverController {
    private final NamedParameterJdbcTemplate jdbc;

    public DriverController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private UUID rider(AuthenticatedUser user) {
        if (user == null || !user.hasPermission("driver.view")) return null;
        var rows = jdbc.queryForList("""
                select id from riders where user_id=:actor and is_active and deleted_at is null for share
                """, Map.of("actor", UUID.fromString(user.userId())), UUID.class);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    @GetMapping
    @Transactional
    public ResponseEntity<?> tasks(@AuthenticationPrincipal AuthenticatedUser user) {
        UUID rider = rider(user);
        if (rider == null) return ResponseEntity.status(403).build();
        var rows = jdbc.queryForList("""
                select id, task_number as "taskNumber", status::text as status,
                  delivery_address as "deliveryAddress", customer_name as "customerName",
                  customer_phone as "customerPhone", priority, pickup_address as "pickupAddress"
                from delivery_tasks where assigned_rider_id=:rider and deleted_at is null
                  and status in ('ASSIGNED','STARTED','ARRIVED') order by assigned_at, id
                """, Map.of("rider", rider));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("tasks", rows, "canUpdate", user.hasPermission("driver.update")));
    }

    @PatchMapping
    @Transactional
    public ResponseEntity<?> advance(@RequestBody Map<String, Object> body,
                                     @AuthenticationPrincipal AuthenticatedUser user) {
        UUID rider = rider(user);
        if (rider == null || !user.hasPermission("driver.update")) return ResponseEntity.status(403).build();
        String from = String.valueOf(body.get("from"));
        if (!body.keySet().equals(Set.of("id", "from")) || !Set.of("ASSIGNED", "STARTED").contains(from)) {
            return ResponseEntity.badRequest().build();
        }
        UUID task;
        try {
            task = UUID.fromString(String.valueOf(body.get("id")));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().build();
        }
        boolean start = from.equals("ASSIGNED");
        String next = start ? "STARTED" : "ARRIVED";
        var params = new MapSqlParameterSource("rider", rider).addValue("task", task)
                .addValue("actor", UUID.fromString(user.userId())).addValue("from", from)
                .addValue("next", next).addValue("start", start);
        // Delivery itself still requires the two-party QR handover.
        var changed = jdbc.queryForList("""
                update delivery_tasks set status=cast(:next as "DeliveryTaskStatus"), updated_at=now(),
                  started_at=case when :start then now() else started_at end,
                  arrived_at=case when :start then arrived_at else now() end
                where id=:task and assigned_rider_id=:rider and deleted_at is null and status::text=:from
                returning house_awb_id
                """, params);
        if (changed.isEmpty()) return ResponseEntity.status(409).build();
        Object house = changed.getFirst().get("house_awb_id");
        if (house != null) {
            params.addValue("house", house).addValue("title", start ? "Out for delivery" : "Driver arrived")
                    .addValue("publicStatus", start ? "OUT_FOR_DELIVERY" : "DRIVER_ARRIVED");
            jdbc.update("""
                    insert into shipment_timeline (aggregate_id, aggregate_type, event_type, title, visibility, user_id, new_status)
                    values (:house, 'HouseAWB', :next, :title, 'CUSTOMER', :actor, :publicStatus)
                    """, params);
        }
        jdbc.update("""
                insert into audit_logs (user_id, entity, entity_id, action, old_status, new_status)
                values (:actor, 'DeliveryTask', :task, 'driver.' || lower(:next), :from, :next)
                """, params);
        return ResponseEntity.noContent().build();
    }
}
