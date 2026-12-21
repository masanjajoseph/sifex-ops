package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2")
public class RulesAndScans {
    private final Records store;

    public RulesAndScans(Records store) {
        this.store = store;
    }

    @GetMapping("/rules")
    public Object rules(
            @RequestParam(required = false) String module,
            @RequestParam(defaultValue = "ACTIVE") String status,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p = page(page, limit).addValue("module", module).addValue("status", status);
        String where =
                " from business_rules where deleted_at is null and (:module::text is null or"
                    + " module=:module) and (:status='ALL' or status::text=:status)";
        return ok(
                Map.of(
                        "rules",
                        store.rows(
                                "select *"
                                        + where
                                        + " order by priority desc,created_at desc limit :limit"
                                        + " offset :offset",
                                p),
                        "total",
                        store.db.queryForObject("select count(*)" + where, p, Integer.class)));
    }

    @PostMapping("/rules")
    @Transactional
    public Object save(
            @RequestBody Map<String, Object> body,
            @AuthenticationPrincipal AuthenticatedUser user) {
        String action = String.valueOf(body.get("action"));
        require(Set.of("create", "update", "delete").contains(action));
        UUID id =
                action.equals("create")
                        ? null
                        : UUID.fromString(String.valueOf(body.get("ruleId")));
        String allowed = "name description condition actions priority trigger";
        if (id == null) allowed += " code module departmentId";
        else allowed += " status";
        if (action.equals("delete")) {
            allowed = "deletedAt";
            body.put("deletedAt", java.time.Instant.now().toString());
        }
        var result = store.write("business_rules", id, body, allowed, true);
        store.audit(user, "BusinessRule", result.get("id"), action);
        if (id == null) return created(result);
        return ok(action.equals("delete") ? Map.of("success", true) : result);
    }

    @GetMapping("/scans")
    public Object scans(
            @RequestParam(required = false) String eventType,
            @RequestParam(required = false) String barcode,
            @RequestParam(required = false) UUID houseAWBId,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p =
                page(page, limit)
                        .addValue("event", eventType)
                        .addValue("barcode", barcode)
                        .addValue("house", houseAWBId);
        String where =
                """
from shipment_scans where (:event::text is null or event_type=:event)
and (:barcode::text is null or barcode=:barcode) and (:house::uuid is null or house_awb_id=:house)
""";
        return Map.of(
                "success",
                true,
                "data",
                store.rows(
                        "select * "
                                + where
                                + " order by created_at desc limit :limit offset :offset",
                        p),
                "meta",
                Map.of(
                        "page",
                        Math.max(1, page),
                        "limit",
                        p.getValue("limit"),
                        "total",
                        store.db.queryForObject("select count(*) " + where, p, Integer.class)));
    }

    @PostMapping("/scans")
    @Transactional
    public Object scan(
            @RequestBody Map<String, Object> b, @AuthenticationPrincipal AuthenticatedUser user) {
        grant(user, "cargo:scan:create");
        require(
                b.get("barcode") instanceof String code
                        && !code.isBlank()
                        && b.get("eventType") instanceof String event
                        && !event.isBlank());
        b.put("userId", user.userId());
        b.putIfAbsent("metadata", Map.of());
        if (b.get("houseAWBId") == null && b.get("masterAWBId") == null) {
            var ids =
                    store.db.queryForList(
                            "select house_awb_id from parcels where barcode=:barcode",
                            b,
                            UUID.class);
            if (!ids.isEmpty()) b.put("houseAWBId", ids.getFirst());
        }
        var result =
                store.write(
                        "shipment_scans",
                        null,
                        b,
                        "eventType barcode houseAWBId masterAWBId userId stationId latitude"
                            + " longitude address success errorMessage metadata",
                        false);
        store.audit(user, "ShipmentScan", result.get("id"), "CREATE");
        return created(result);
    }
}
