package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.*;
import java.util.*;

@RestController
public class Handoff {
    private final Records store;
    private final tz.co.sifex.api.portal.CustomerSessions sessions;
    private final java.security.SecureRandom random = new java.security.SecureRandom();

    public Handoff(Records store, tz.co.sifex.api.portal.CustomerSessions sessions) {
        this.store = store;
        this.sessions = sessions;
    }

    public record Request(UUID id, String action, String code, String token) {}

    @PostMapping("/internal/customer/handoff")
    @Transactional
    public Object customer(@RequestBody Request req) {
        return handle(req, true, sessions.require(req.token).get("id").toString());
    }

    @PatchMapping("/api/v2/driver/handoff")
    @Transactional
    public Object driver(
            @AuthenticationPrincipal AuthenticatedUser user, @RequestBody Request req) {
        grant(user, "driver.view");
        grant(user, "driver.update");
        return handle(req, false, user.userId());
    }

    private String pin() {
        return Integer.toString(100000 + random.nextInt(900000));
    }

    Object handle(Request req, boolean customer, String actor) {
        require(
                req.id != null
                        && req.action != null
                        && (req.code == null || req.code.length() <= 80));
        var denied =
                ResponseEntity.status(403)
                        .body(Map.of("error", "Delivery is not available for this account."));
        var retry =
                ResponseEntity.status(409)
                        .body(
                                Map.of(
                                        "error",
                                        "Check the delivery stage or request a new QR code."));
        var p = param("customer", customer).addValue("actor", actor).addValue("id", req.id);
        var tasks =
                store.rows(
                        """
select d.id task,r.id rider,h.receiver_id receiver,h.id shipment,r.user_id driver,c.name,d.status::text status
from delivery_tasks d join riders r on r.id=d.assigned_rider_id
join house_awbs h on h.id=d.house_awb_id join customers c on c.id=h.receiver_id
where d.deleted_at is null and r.deleted_at is null and r.is_active and h.deleted_at is null
and d.status in ('ARRIVED','DELIVERED','COMPLETED')
and (case when :customer then h.id else d.id end)=:id
and (case when :customer then h.receiver_id else r.user_id end)=:actor::uuid
order by d.arrived_at desc nulls last limit 1 for update of d,h,r
""",
                        p);
        boolean status = req.action.equals("status");
        if (tasks.isEmpty()) return status ? Map.of("stage", "none") : denied;
        var row = tasks.getFirst();
        if (!row.get("status").equals("ARRIVED")) return status ? Map.of("stage", "done") : retry;
        p.addValues(row);
        var states =
                store.rows(
                        """
select * from delivery_handoffs where task=:task and receiver=:receiver and rider=:rider
and shipment=:shipment and expires>now() and failures<5 for update
""",
                        p);
        var audit =
                (java.util.function.Consumer<String>)
                        action ->
                                store.write(
                                        "audit_logs",
                                        null,
                                        Map.of(
                                                "userId",
                                                row.get("driver"),
                                                "action",
                                                action,
                                                "entity",
                                                "DeliveryTask",
                                                "entityId",
                                                row.get("task"),
                                                "metadata",
                                                customer
                                                        ? Map.of(
                                                                "actorType",
                                                                "customer",
                                                                "receiver",
                                                                row.get("receiver"),
                                                                "assignedDriver",
                                                                row.get("driver"))
                                                        : Map.of("actorType", "driver")),
                                        "userId action entity entityId metadata",
                                        false);
        if (states.isEmpty()) {
            if (status) return Map.of("stage", "ready");
            if (!customer || !req.action.equals("issue")) return retry;
            var token = UUID.randomUUID();
            store.db.update("delete from delivery_handoffs where task=:task", p);
            store.db.update(
                    """
                    insert into delivery_handoffs(task,rider,receiver,shipment,token,expires)
                    values(:task,:rider,:receiver,:shipment,:token,now()+interval '10 minutes')
                    """,
                    p.addValue("token", token));
            audit.accept("receiver.issue_qr");
            return Map.of("stage", "qr", "token", token);
        }
        var state = states.getFirst();
        Object token = state.get("token"),
                expected = state.get(customer ? "receiverPin" : "driverPin");
        if (customer && (status || req.action.equals("issue")) && token != null)
            return Map.of("stage", "qr", "token", token);
        if (status) {
            if (token != null) return Map.of("stage", "ready");
            String stage = state.get("driverPin") != null ? "driver" : "receiver";
            return expected == null
                    ? Map.of("stage", stage)
                    : Map.of("stage", stage, "pin", expected);
        }
        if (customer && req.action.equals("issue")) return retry;
        if (!customer && req.action.equals("scan")) {
            if (token == null || !("sifex:" + token).equals(req.code)) return retry;
            String pin = pin();
            store.db.update(
                    "update delivery_handoffs set token=null,driver_pin=:pin where task=:task",
                    p.addValue("pin", pin));
            audit.accept("driver.scan");
            return Map.of("stage", "driver", "pin", pin);
        }
        if (!req.action.equals("confirm") || expected == null) return denied;
        if (!expected.equals(req.code)) {
            store.db.update("update delivery_handoffs set failures=failures+1 where task=:task", p);
            return ResponseEntity.badRequest()
                    .body(Map.of("error", "Incorrect PIN. Check the code and try again."));
        }
        if (!customer) {
            store.db.update(
                    "update delivery_handoffs set"
                        + " driver_pin=null,driver_at=now(),receiver_pin=:pin,failures=0 where"
                        + " task=:task",
                    p.addValue("pin", pin()));
            audit.accept("driver.confirm_handoff");
            return Map.of("stage", "receiver");
        }
        store.db.update(
                "update delivery_handoffs set receiver_pin=null,receiver_at=now() where task=:task",
                p);
        store.db.update(
                "update delivery_tasks set"
                    + " status='DELIVERED',recipient_name=:name,delivered_at=now(),signed_at=now(),updated_at=now()"
                    + " where id=:task",
                p);
        store.db.update(
                """
update house_awbs set workflow_stage='COMPLETED',workflow_status='DELIVERED',cargo_status='DELIVERED',warehouse_status='DISPATCHED',
delivered_at=now(),updated_at=now() where id=:shipment
""",
                p);
        store.db.update("""
                update warehouse_inventory set status='DISPATCHED',dispatched_at=coalesce(dispatched_at,now()),updated_at=now()
                where house_awb_id=:shipment and deleted_at is null and status in ('RACKED','PICKED','READY_FOR_DISPATCH')
                """,p);
        store.db.update(
                """
insert into shipment_timeline(aggregate_id,aggregate_type,title,event_type,new_status,visibility,user_id,metadata)
values(:shipment,'HouseAWB','Delivery confirmed by recipient','DELIVERED','DELIVERED','CUSTOMER',:driver,
jsonb_build_object('receiver',:receiver::uuid,'task',:task::uuid))
""",
                p);
        audit.accept("receiver.confirm_delivery");
        return Map.of("stage", "done");
    }
}
