package tz.co.sifex.api.admin;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.*;

import java.util.*;

@RestController
@RequestMapping("/api/v2/recycle")
public class RecycleController {
    private final NamedParameterJdbcTemplate db;

    public RecycleController(NamedParameterJdbcTemplate db) {
        this.db = db;
    }

    record Kind(String table, String label) {}

    private static final Map<String, Kind> kinds =
            Map.of(
                    "master-awb", new Kind("master_awbs", "awb_number"),
                    "house-awb", new Kind("house_awbs", "house_awb_number"),
                    "billing",
                            new Kind(
                                    "billing_records",
                                    "invoice_label(invoice_number)||' · v'||invoice_version"),
                    "customers", new Kind("customers", "name"),
                    "users", new Kind("users", "concat(first_name,' ',last_name)"));

    @GetMapping
    public ResponseEntity<?> list(
            Authentication auth, @RequestParam(defaultValue = "false") boolean all) {
        var actor = (AuthenticatedUser) auth.getPrincipal();
        if (all && !actor.hasPermission("recycle_bin.view_all")) return denied();
        var rows =
                db.queryForList(
                        """
select e.id,e.record_id as "recordId",e.module,e.label,e.reason,e.deleted_at as "deletedAt",
concat(u.first_name,' ',u.last_name) as "deletedBy",cardinality(e.children) as children
from recycle_entries e join users u on u.id=e.deleted_by
where e.restored_at is null and (:all or e.deleted_by=:actor)
order by e.deleted_at desc
""",
                        Map.of("all", all, "actor", UUID.fromString(actor.userId())));
        return ResponseEntity.ok()
                .header("Cache-Control", "private,no-store")
                .body(Map.of("items", rows));
    }

    private ResponseEntity<?> denied() {
        return ResponseEntity.status(403).body(Map.of("error", "Permission denied."));
    }

    private ResponseEntity<?> conflict(String error) {
        return ResponseEntity.status(409).body(Map.of("error", error));
    }

    record Change(String module, UUID id, UUID entry, String reason, String pin) {}

    @PostMapping
    @Transactional
    public ResponseEntity<?> change(Authentication auth, @RequestBody Change cmd) {
        var actor = (AuthenticatedUser) auth.getPrincipal();
        boolean restore = cmd.entry != null;
        var key = cmd.module;
        if (key == null
                || cmd.id == null
                || !kinds.containsKey(key)
                || !actor.hasPermission(key + (restore ? ".restore" : ".delete"))) return denied();
        if (!restore && (cmd.reason == null || cmd.reason.isBlank() || cmd.reason.length() > 500))
            return conflict("Enter a reason (1–500 characters).");
        UUID uid = UUID.fromString(actor.userId());
        var pin = SigningPin.verify(db, uid, cmd.pin);
        if (pin.denial() != null) return pin.denial();
        var p =
                new MapSqlParameterSource("id", cmd.id)
                        .addValue("actor", uid)
                        .addValue("module", key)
                        .addValue("reason", cmd.reason)
                        .addValue("entry", restore ? cmd.entry : UUID.randomUUID())
                        .addValue("all", actor.hasPermission("recycle_bin.view_all"))
                        .addValue("restore", restore)
                        .addValue("action", restore ? "RESTORE" : "SOFT_DELETE");
        var kind = kinds.get(key);
        var existing =
                db.queryForList(
                        "select "
                                + kind.label
                                + " as label from "
                                + kind.table
                                + " where id=:id and (deleted_at is not null)=:restore for update",
                        p);
        if (existing.isEmpty()) return conflict("Record unavailable or already changed.");
        p.addValue("label", existing.getFirst().get("label"));
        if (restore
                && db.queryForList(
                                "select id from recycle_entries where id=:entry and module=:module"
                                    + " and record_id=:id and restored_at is null and (:all or"
                                    + " deleted_by=:actor) for update",
                                p)
                        .isEmpty()) return denied();
        String time = restore ? "null" : "now()";
        String stamp = " set deleted_at=" + time + ",updated_at=now()";
        switch (key) {
            case "users" -> {
                if (uid.equals(cmd.id) || !new RolePolicy(db, actor).target(cmd.id.toString()))
                    return denied();
                db.update("delete from staff_sessions where user_id=:id", p);
                stamp +=
                        ",status='DISABLED',password_reset_token=null,invitation_token=null,otp_code=null";
            }
            case "customers" -> {
                db.update("delete from customer_sessions where customer_id=:id", p);
            }
            case "billing" -> {
                var b =
                        db.queryForMap(
                                """
select house_awb_id, status::text as status, (signed_by_id is not null or paid_amount>0 or status::text='PAID'
or exists(select 1 from payments where billing_record_id=:id)) protected
from billing_records where id=:id
""",
                                p);
                if (Boolean.TRUE.equals(b.get("protected")))
                    return conflict("Signed or paid invoices require financial review.");
                if (b.get("house_awb_id") != null) {
                    p.addValue("house", b.get("house_awb_id"))
                            .addValue("status", restore ? b.get("status") : "NOT_BILLED");
                    if (db.queryForList(
                                    "select id from house_awbs where id=:house and deleted_at is"
                                        + " null for update",
                                    p)
                            .isEmpty()) return conflict("Restore the HAWB first.");
                    if (!db.queryForList(
                                    "select id from billing_records where house_awb_id=:house and"
                                        + " id<>:id and deleted_at is null",
                                    p)
                            .isEmpty())
                        return conflict("Another active invoice exists for this HAWB.");
                    if (restore
                            && !db.queryForList(
                                            "select id from billing_records where"
                                                + " invoice_number=(select invoice_number from"
                                                + " billing_records where id=:id) and"
                                                + " invoice_version>(select invoice_version from"
                                                + " billing_records where id=:id)",
                                            p)
                                    .isEmpty())
                        return conflict("Restore the latest revision only.");
                    db.update(
                            "update house_awbs set"
                                + " billing_status=:status::\"BillingStatus\",updated_at=now()"
                                + " where id=:house",
                            p);
                }
            }
            case "house-awb", "master-awb" -> {
                boolean master = key.equals("master-awb");
                if (master
                        && !restore
                        && !db.queryForList(
                                        "select id from billing_records where master_awb_id=:id and"
                                            + " deleted_at is null",
                                        p)
                                .isEmpty()) return conflict("Resolve linked invoices first.");
                String match =
                        master
                                ? (restore
                                        ? "h.id=any(select unnest(children) from recycle_entries"
                                              + " where id=:entry)"
                                        : "h.master_awb_id=:id")
                                : "h.id=:id";
                var houses =
                        db.queryForList(
                                """
select h.id,h.master_awb_id,h.workflow_status,h.release_batch,
exists(select 1 from billing_records b where b.house_awb_id=h.id and b.deleted_at is null)
or exists(select 1 from delivery_tasks d where d.house_awb_id=h.id and d.deleted_at is null)
or exists(select 1 from warehouse_inventory w where w.house_awb_id=h.id and w.deleted_at is null) linked
from house_awbs h where (h.deleted_at is not null)=:restore and
"""
                                        + match
                                        + " order by h.id for update",
                                p);
                if (master
                        && !houses.isEmpty()
                        && !actor.hasPermission("house-awb." + (restore ? "restore" : "delete")))
                    return denied();
                for (var h : houses) {
                    if (h.get("release_batch") != null || Boolean.TRUE.equals(h.get("linked")))
                        return conflict(
                                "Linked invoice, delivery, stock or release batch requires"
                                    + " review.");
                    if (!master && h.get("master_awb_id") != null) {
                        p.addValue("parent", h.get("master_awb_id"));
                        var parent =
                                db.queryForList(
                                        "select workflow_status from master_awbs where id=:parent"
                                            + " and deleted_at is null for update",
                                        p,
                                        String.class);
                        if (parent.isEmpty()
                                || !db.queryForList(
                                                "select id from house_awbs where"
                                                    + " master_awb_id=:parent and release_batch is"
                                                    + " not null",
                                                p)
                                        .isEmpty()
                                || (restore
                                        && !Objects.equals(
                                                parent.getFirst(), h.get("workflow_status"))))
                            return conflict(
                                    "Check the master shipment and workflow stage before changing"
                                        + " this HAWB.");
                    }
                }
                if (master) {
                    if (!restore)
                        db.update(
                                "insert into"
                                    + " recycle_entries(id,module,record_id,label,reason,deleted_by,children)"
                                    + " values(:entry,:module,:id,:label,:reason,:actor,array(select"
                                    + " id from house_awbs where master_awb_id=:id and deleted_at"
                                    + " is null))",
                                p);
                    db.update(
                            "update house_awbs"
                                    + stamp
                                    + " where id=any(select unnest(children) from recycle_entries"
                                    + " where id=:entry)",
                            p);
                }
            }
        }
        if (!restore && !key.equals("master-awb"))
            db.update(
                    "insert into recycle_entries(id,module,record_id,label,reason,deleted_by)"
                        + " values(:entry,:module,:id,:label,:reason,:actor)",
                    p);
        db.update("update " + kind.table + stamp + " where id=:id", p);
        if (p.hasValue("parent"))
            db.update(
                    """
update master_awbs set awb_pieces=t.pieces,awb_weight=t.weight,volume=t.volume,chargeable_weight=t.chargeable,updated_at=now()
from (select coalesce(sum(pieces),0) pieces,coalesce(sum(weight),0) weight,coalesce(sum(volume),0) volume,
coalesce(sum(chargeable_weight),0) chargeable from house_awbs where master_awb_id=:parent and deleted_at is null)t where id=:parent
""",
                    p);
        if (restore)
            db.update(
                    "update recycle_entries set restored_by=:actor,restored_at=now() where"
                        + " id=:entry",
                    p);
        db.update(
                "insert into audit_logs(user_id,action,entity,entity_id,metadata)"
                    + " values(:actor,:action,:module,:id,jsonb_build_object('entry',:entry::uuid))",
                p);
        return ResponseEntity.ok(Map.of("success", true));
    }
}
