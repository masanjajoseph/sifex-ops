package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/internal/providers")
public class Providers {
    private final Records store;

    public Providers(Records store) {
        this.store = store;
    }

    record Invoice(UUID id) {}

    private Map<String, Object> balance(UUID id, boolean lock) {
        return store.one(
                """
select id,house_awb_id,status::text,total_amount-paid_amount as balance,
case when currency='TZS' then 1 when currency='USD' then coalesce(
    (select (rates->>'TZS')::float from exchange_rate_snapshots order by valid_at desc limit 1),
    (select exchange_rate from system_settings limit 1)) end as rate
from billing_records where id=:id and deleted_at is null
"""
                        + (lock ? " for update" : ""),
                param("id", id));
    }

    private long amount(Map<String, Object> row) {
        require(!Set.of("PAID", "CANCELLED", "VOID").contains(row.get("status")));
        require(row.get("rate") instanceof Number n && n.doubleValue() > 0);
        long amount =
                Math.round(
                        ((Number) row.get("balance")).doubleValue()
                                * ((Number) row.get("rate")).doubleValue());
        require(amount > 0);
        return amount;
    }

    @PostMapping("/quote")
    public Object quote(@RequestBody Invoice invoice) {
        return Map.of("totalTzs", amount(balance(invoice.id, false)));
    }

    record Payment(UUID id, String reference, String method, long amount) {}

    @Transactional
    @PostMapping("/payment")
    public Object receive(@RequestBody Payment payment) {
        require(
                payment.reference != null
                        && !payment.reference.isBlank()
                        && payment.reference.length() <= 150);
        require(Set.of("MOBILE", "CARD").contains(payment.method));
        var p =
                param("id", payment.id)
                        .addValue("ref", payment.reference)
                        .addValue("method", payment.method)
                        .addValue("amount", payment.amount);
        var row = balance(payment.id, true);
        store.rows("select pg_advisory_xact_lock(hashtext(:ref))", p);
        var previous =
                store.rows(
                        "select billing_record_id,amount,payment_method from payments where"
                            + " reference=:ref",
                        p);
        if (!previous.isEmpty()) {
            var old = previous.getFirst();
            require(
                    payment.id.equals(old.get("billingRecordId"))
                            && payment.method.equals(old.get("paymentMethod"))
                            && payment.amount == ((Number) old.get("amount")).doubleValue());
            return Map.of("status", "ok");
        }
        if (amount(row) != payment.amount)
            return ResponseEntity.status(409)
                    .body(Map.of("error", "Payment requires reconciliation"));
        p.addValue("rate", row.get("rate")).addValue("house", row.get("houseAWBId"));
        store.db.update(
                """
insert into payments(billing_record_id,amount,currency,payment_method,reference,exchange_rate)
values(:id,:amount,'TZS',:method,:ref,:rate)
""",
                p);
        store.db.update(
                """
update billing_records set status='PAID',paid_amount=total_amount,remaining_amount=0,
first_payment_at=coalesce(first_payment_at,now()),last_payment_at=now(),fully_paid_at=now(),updated_at=now()
where id=:id
""",
                p);
        store.db.update(
                """
update house_awbs set billing_status='PAID',payment_method=:method::"PaymentMethod",updated_at=now() where id=:house
""",
                p);
        store.db.update(
                """
insert into tracking_events(entity_type,entity_id,event_type,status,title,user_id)
values('BillingRecord',:id,'PAYMENT','PAID',concat(:method::text,' payment of TZS ',:amount::text,' received'),
'00000000-0000-0000-0000-000000000000')
""",
                p);
        return Map.of("status", "ok");
    }

    record Missing(String msgId) {}

    @PostMapping("/missing")
    public Object find(@RequestBody Missing item) {
        require(item.msgId != null && !item.msgId.isBlank());
        return store.rows(
                """
select id,payload from tcra_outbox where status='SENT' and
(payload->'eventsList' @> :fragment::jsonb or payload->'revenueList' @> :fragment::jsonb)
order by created_at desc limit 1
""",
                param(
                        "fragment",
                        store.mapper.writeValueAsString(
                                List.of(Map.of("msgInfo", Map.of("msgId", item.msgId))))));
    }

    record Resend(UUID id, Object response, String error, boolean ok) {}

    @PostMapping("/resend")
    public Object resend(@RequestBody Resend result) {
        require(
                store.db.update(
                                """
update tcra_outbox set attempts=attempts+1,response=coalesce(:response::jsonb,response),error=:error,
sent_at=case when :ok then now() else sent_at end,updated_at=now() where id=:id and status='SENT'
""",
                                param("id", result.id)
                                        .addValue(
                                                "response",
                                                result.response == null
                                                        ? null
                                                        : store.mapper.writeValueAsString(
                                                                result.response))
                                        .addValue("error", result.error)
                                        .addValue("ok", result.ok))
                        == 1);
        return Map.of("ok", true);
    }
}
