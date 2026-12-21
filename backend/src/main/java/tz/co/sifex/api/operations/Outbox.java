package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/internal/tcra")
public class Outbox {
    private final Records store;

    public Outbox(Records store) {
        this.store = store;
    }

    record Batch(List<UUID> ids, boolean revenue) {}

    @PostMapping("/shipments")
    public Object shipments(@RequestBody Batch q) {
        return store.rows(
                """
select h.id,h.tracking_number,h.cargo_status::text,
jsonb_build_object('originStation',jsonb_build_object('code',o.code,'name',o.name),
    'destinationStation',jsonb_build_object('code',d.code,'name',d.name)) master_awb,
coalesce((select jsonb_build_array(jsonb_build_object('id',b.id,'totalAmount',b.total_amount,
    'paidAmount',b.paid_amount,'currency',b.currency,'billingCharges',
    coalesce((select jsonb_agg(jsonb_build_object('type',c.type,'amount',c.amount,'currency',c.currency))
    from billing_charges c where c.billing_record_id=b.id),'[]'::jsonb)))
    from billing_records b where b.house_awb_id=h.id and b.deleted_at is null
    and (not :paid or b.status in ('PAID','PARTIAL_PAID') or b.paid_amount>0)
    order by b.created_at desc limit 1),'[]'::jsonb) billing_records
from house_awbs h left join master_awbs m on m.id=h.master_awb_id
left join stations o on o.id=m.origin_station_id left join stations d on d.id=m.destination_station_id
where h.id in (:ids) and h.deleted_at is null
""",
                param("ids", q.ids).addValue("paid", q.revenue));
    }

    record Lookup(UUID id, String dateFrom, String dateTo, String operation) {}

    @PostMapping("/payloads")
    public Object payloads(@RequestBody Lookup q) {
        if (q.id != null)
            return store.rows(
                    "select payload from tcra_outbox where house_awb_id=:id order by created_at"
                        + " desc limit 50",
                    param("id", q.id));
        return store.rows(
                "select payload from tcra_outbox where status='SENT' and sent_at between"
                    + " :start::timestamp and :end::timestamp order by sent_at",
                param("start", q.dateFrom).addValue("end", q.dateTo));
    }

    @PostMapping("/snapshot-exists")
    public Object exists(@RequestBody Lookup q) {
        return !store.rows(
                        """
select id from tcra_snapshot_logs where status='SENT' and operation=:op and date_from=:start::timestamp and date_to=:end::timestamp limit 1
""",
                        param("start", q.dateFrom)
                                .addValue("end", q.dateTo)
                                .addValue("op", q.operation))
                .isEmpty();
    }

    @PostMapping("/snapshot")
    public Object snapshot(@RequestBody Map<String, Object> q) {
        var id = q.get("id") == null ? null : UUID.fromString(q.get("id").toString());
        return store.write(
                "tcra_snapshot_logs",
                id,
                q,
                id == null
                        ? "operation dateFrom dateTo totalEvents"
                        : "status response error sentAt",
                false);
    }

    @PostMapping("/enqueue")
    @Transactional
    public Object enqueue(@RequestBody Map<String, Object> q) {
        if (q.get("operation") != null) {
            var p = param("id", q.get("houseAWBId")).addValue("op", q.get("operation"));
            store.rows("select pg_advisory_xact_lock(hashtext(:id::text),hashtext(:op::text))", p);
            if (!store.rows(
                            """
select id from tcra_outbox where house_awb_id=:id::uuid
and (payload->'eventsList' @> :fragment::jsonb or payload->'revenueList' @> :fragment::jsonb) limit 1
""",
                            p.addValue(
                                    "fragment",
                                    store.mapper.writeValueAsString(
                                            List.of(
                                                    Map.of(
                                                            "msgInfo",
                                                            Map.of(
                                                                    "operationCode",
                                                                    q.get("operation")))))))
                    .isEmpty()) return Map.of("duplicate", true);
        }
        return store.write(
                "tcra_outbox", null, q, "houseAWBId trackingNumber eventType payload", true);
    }

    record Claim(List<UUID> seen) {}

    @PostMapping("/claim")
    public Object claim(@RequestBody Claim request) {
        var seen = request.seen.isEmpty() ? List.of(new UUID(0, 0)) : request.seen;
        return store.rows(
                """
update tcra_outbox set status='PROCESSING',updated_at=now() where id=(
select id from tcra_outbox where id not in (:seen) and (status='PENDING' or (status='FAILED' and attempts<5)
or (status='PROCESSING' and updated_at<now()-interval '5 minutes'))
order by created_at limit 1 for update skip locked)
returning id,payload,attempts,updated_at::text lease
""",
                param("seen", seen));
    }

    record Outcome(UUID id, String lease, boolean ok, String error, Object response) {}

    @PostMapping("/finish")
    public Object finish(@RequestBody Outcome q) {
        require(
                store.db.update(
                                """
update tcra_outbox set attempts=attempts+1,updated_at=now(),error=:error,response=coalesce(:response::jsonb,response),
sent_at=case when :ok then now() else sent_at end,
status=case when :ok then 'SENT' when attempts>=4 then 'FAILED' else 'PENDING' end
where id=:id and updated_at=:lease::timestamp and status='PROCESSING'
""",
                                param("id", q.id)
                                        .addValue("lease", q.lease)
                                        .addValue("ok", q.ok)
                                        .addValue("error", q.error)
                                        .addValue(
                                                "response",
                                                q.response == null
                                                        ? null
                                                        : store.mapper.writeValueAsString(
                                                                q.response)))
                        == 1);
        return Map.of("ok", true);
    }
}
