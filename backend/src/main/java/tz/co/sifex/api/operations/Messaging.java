package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/internal")
public class Messaging {
    private final Records store;

    public Messaging(Records store) {
        this.store = store;
    }

    @PostMapping("/audit")
    public Object audit(@RequestBody Map<String, Object> values) {
        return Map.of(
                "id",
                store.write(
                                "audit_logs",
                                null,
                                values,
                                "userId action entity entityId departmentId workflowStage oldStatus"
                                    + " newStatus metadata ipAddress userAgent device browser",
                                false)
                        .get("id"));
    }

    @PostMapping("/sms/create")
    @Transactional
    public Object create(@RequestBody Map<String, Object> data) {
        require(
                data.get("message") instanceof String message
                        && !message.isBlank()
                        && message.length() <= 2000);
        require(
                data.get("phoneNumber") instanceof String number
                        && !number.isBlank()
                        && number.length() <= 40);
        if (data.get("userId") != null) {
            var job = new HashMap<>(data);
            job.put("createdById", data.get("userId"));
            job.put("jobType", "SMS");
            job.put("queueName", "sms");
            job.put("jobNumber", "SMS-" + UUID.randomUUID());
            job.put("status", "QUEUED");
            job.put("payload", Map.of("phoneNumber", data.get("phoneNumber")));
            data.put(
                    "backgroundJobId",
                    store.write(
                                    "background_jobs",
                                    null,
                                    job,
                                    "createdById jobType queueName jobNumber status payload"
                                        + " entityId entityType",
                                    true)
                            .get("id"));
        } else data.remove("backgroundJobId");
        var saved =
                store.write(
                        "sms_history",
                        null,
                        data,
                        "phoneNumber message provider templateCode senderId entityType entityId"
                            + " entityNumber backgroundJobId metadata",
                        true);
        if (data.get("userId") != null) {
            store.db.update(
                    """
insert into activity_feed_entries(event_type,title,entity_type,entity_id,user_id,user_name,action)
select 'sms.queued','SMS queued','SmsHistory',:id,id,concat(first_name,' ',last_name),'SMS_QUEUED'
from users where id=:actor::uuid
""",
                    param("actor", data.get("userId")).addValue("id", saved.get("id")));
        }
        return Map.of("id", saved.get("id"));
    }

    record Claim(UUID id) {}

    @PostMapping("/sms/claim")
    public Object claim(@RequestBody Claim claim) {
        return store.rows(
                """
update sms_history set status='SENDING',attempts=attempts+1,last_attempt_at=now(),updated_at=now()
where id=(select id from sms_history where status='PENDING' and attempts<max_attempts and
(next_retry_at is null or next_retry_at<=now()) and (:id::uuid is null or id=:id)
order by created_at limit 1 for update skip locked)
returning id,phone_number,message,attempts,max_attempts
""",
                param("id", claim.id));
    }

    @PostMapping("/sms/result")
    public Object result(@RequestBody Map<String, Object> data) {
        var p =
                param("response", store.mapper.writeValueAsString(data.get("response")))
                        .addValue("id", data.get("id"))
                        .addValue("message", data.get("messageId"))
                        .addValue("state", data.get("status"))
                        .addValue("error", data.get("error"));
        if (data.get("id") == null) {
            require(data.get("messageId") instanceof String s && !s.isBlank());
            store.db.update(
                    """
update sms_history set delivery_status=:state,status=case :state when 'DELIVERED' then 'SENT'
when 'UNDELIVERED' then 'FAILED' else status end,delivered_at=case when :state='DELIVERED' then now() else delivered_at end,
error=:error,provider_response=:response::jsonb,updated_at=now() where provider_message_id=:message
""",
                    p);
        } else {
            require(
                    store.db.update(
                                    """
update sms_history set delivery_status=case :state when 'SENT' then 'DELIVERED' when 'FAILED' then 'UNDELIVERED' end,
status=:state,delivered_at=case when :state='SENT' then now() end,provider_message_id=:message,
provider_response=:response::jsonb,error=:error,updated_at=now(),
next_retry_at=case when :state='PENDING' then now()+power(2,attempts)*interval '1 minute' end
where id=:id::uuid and status='SENDING'
""",
                                    p)
                            == 1);
        }
        return Map.of("ok", true);
    }

    record Filter(
            int limit,
            int offset,
            String phoneNumber,
            String entityType,
            UUID entityId,
            String status) {}

    @PostMapping("/sms/history")
    public Object history(@RequestBody Filter filter) {
        var p =
                param("phone", filter.phoneNumber)
                        .addValue("type", filter.entityType)
                        .addValue("entity", filter.entityId)
                        .addValue("state", filter.status)
                        .addValue("limit", Math.clamp(filter.limit, 1, 100))
                        .addValue("offset", Math.max(0, filter.offset));
        String where =
                """
 from sms_history where (:phone::text is null or phone_number=:phone) and (:type::text is null or entity_type=:type)
 and (:entity::uuid is null or entity_id=:entity) and (:state::text is null or status=:state)
""";
        var rows =
                store.rows(
                        "select * "
                                + where
                                + " order by created_at desc limit :limit offset :offset",
                        p);
        for (var row : rows) {
            row.put("deliveryAt", row.remove("deliveredAt"));
            if ("Customer".equals(row.get("entityType"))) {
                row.put("message", "[private customer message]");
                row.remove("providerResponse");
            }
        }
        return Map.of(
                "records",
                rows,
                "total",
                store.db.queryForObject("select count(*) " + where, p, Integer.class));
    }
}
