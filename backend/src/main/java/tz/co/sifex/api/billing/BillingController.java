package tz.co.sifex.api.billing;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.transaction.annotation.Transactional;
import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.workflow.WorkflowService;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import java.util.*;

@RestController
@RequestMapping("/api/v2/billing")
public class BillingController {
    private final NamedParameterJdbcTemplate jdbc;
    private final WorkflowService workflowService;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();
    public BillingController(NamedParameterJdbcTemplate jdbc, WorkflowService workflowService) { this.jdbc = jdbc; this.workflowService = workflowService; }

    private Object json(Object value) {
        if (value == null) return null;
        try {
            if ("org.postgresql.util.PGobject".equals(value.getClass().getName())) {
                Object v = value.getClass().getMethod("getValue").invoke(value);
                if (v == null) return null;
                String s = String.valueOf(v);
                if (s.isBlank()) return null;
                return parseJsonString(s);
            }
        } catch (Exception ignored) {}
        if (value instanceof String s) {
            String t = s.trim();
            if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
                return parseJsonString(s);
            }
        }
        return value;
    }

    private Object parseJsonString(String v) {
        try {
            Class<?> omClass = Class.forName("tools.jackson.databind.ObjectMapper");
            Object om = omClass.getDeclaredConstructor().newInstance();
            return omClass.getMethod("readValue", String.class, Class.class).invoke(om, v, Object.class);
        } catch (Exception e) {
            try {
                Class<?> omClass = Class.forName("com.fasterxml.jackson.databind.ObjectMapper");
                Object om = omClass.getDeclaredConstructor().newInstance();
                return omClass.getMethod("readValue", String.class, Class.class).invoke(om, v, Object.class);
            } catch (Exception e2) {
                return v;
            }
        }
    }

    private void normalizeJson(Map<String, Object> row, String... keys) {
        if (row == null) return;
        for (String key : keys) {
            if (row.containsKey(key)) row.put(key, json(row.get(key)));
        }
    }

    @GetMapping
    public ResponseEntity<?> list(@RequestParam(defaultValue = "1") int page,
                                  @RequestParam(defaultValue = "10") int limit,
                                  @RequestParam(required = false) String status,
                                  @RequestParam(required = false) String houseAWBId,
                                  Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit)); int offset = (page - 1) * limit;
        StringBuilder where = new StringBuilder(" where b.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", offset);
        if (status != null && !status.isBlank()) {
            List<String> statuses = Arrays.stream(status.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
            if (statuses.size() == 1) { where.append(" and b.status::text = :status "); params.addValue("status", statuses.get(0)); }
            else { where.append(" and b.status::text in (:statuses) "); params.addValue("statuses", statuses); }
        }
        if (houseAWBId != null && !houseAWBId.isBlank()) { where.append(" and b.house_awb_id = :houseAWBId::uuid "); params.addValue("houseAWBId", houseAWBId); }

        Integer total = jdbc.queryForObject("select count(*) from billing_records b" + where, params, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select b.id::text as id, b.house_awb_id::text as "houseAWBId", b.master_awb_id::text as "masterAWBId", b.customer_id::text as "customerId",
                       b.status::text as status, b.total_amount as "totalAmount", b.currency, b.paid_amount as "paidAmount", b.remaining_amount as "remainingAmount",
                       b.signed_by_id::text as "signedById", b.signed_at as "signedAt",
                       coalesce((select jsonb_agg(jsonb_build_object('paymentMethod', payment_method) order by payment_date)
                                 from payments where billing_record_id=b.id), '[]'::jsonb) as payments,
                       b.created_at as "createdAt", b.updated_at as "updatedAt",
                       jsonb_build_object('name', c.name, 'phone', c.phone) as customer,
                       jsonb_build_object('houseAWBNumber', h.house_awb_number, 'masterAWB', case when m.id is null then null else jsonb_build_object('awbNumber', m.awb_number) end) as "houseAWB"
                from billing_records b
                left join customers c on c.id = b.customer_id
                left join house_awbs h on h.id = b.house_awb_id
                left join master_awbs m on m.id = h.master_awb_id
                """ + where + " order by b.created_at desc limit :limit offset :offset", params);
        for (Map<String, Object> item : items) normalizeJson(item, "customer", "houseAWB", "payments");
        int t = total == null ? 0 : total;
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", Map.of("page", page, "limit", limit, "total", t)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        return invoice(UUID.fromString(id),null);
    }

    public ResponseEntity<?> invoice(UUID id, UUID customerId) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select b.id::text as id, b.house_awb_id::text as "houseAWBId", b.master_awb_id::text as "masterAWBId", b.customer_id::text as "customerId",
                       b.status::text as status, b.total_amount as "totalAmount", b.currency, b.paid_amount as "paidAmount", b.remaining_amount as "remainingAmount",
                       b.signed_at as "signedAt", b.signed_by_id::text as "signedById",
                       b.created_at as "createdAt", b.updated_at as "updatedAt",
                       coalesce((select jsonb_agg(to_jsonb(x)) from (select id::text as id, type, amount, currency, description from billing_charges where billing_record_id=b.id order by created_at asc) x), '[]'::jsonb) as "billingCharges",
                       coalesce((select jsonb_agg(to_jsonb(x)) from (select id::text as id, amount, currency, payment_method as "paymentMethod", reference, payment_date as "paymentDate", created_at as "createdAt" from payments where billing_record_id=b.id order by created_at asc) x), '[]'::jsonb) as payments,
                       case when c.id is null then null else jsonb_build_object('id', c.id::text, 'name', c.name, 'phone', c.phone, 'address', c.address, 'city', c.city, 'email', c.email) end as customer,
                       case when h.id is null then null else jsonb_build_object('id', h.id::text, 'houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number, 'chargeableWeight', h.chargeable_weight, 'freightRate', h.freight_rate, 'description', h.description,
                           'shipper', case when s.id is null then null else jsonb_build_object('name', s.name, 'phone', s.phone, 'address', s.address, 'city', s.city, 'email', s.email) end,
                           'masterAWB', case when m.id is null then null else jsonb_build_object('awbNumber', m.awb_number, 'shipmentType', m.shipment_type::text, 'originStation', case when os.id is null then null else jsonb_build_object('name', os.name, 'code', os.code) end) end) end as "houseAWB",
                       case when u.id is null then null else jsonb_build_object('name', concat(u.first_name,' ',u.last_name), 'title', p.name, 'signatureImage', u.signature_image) end as "signedBy"
                from billing_records b
                left join customers c on c.id = b.customer_id
                left join house_awbs h on h.id = b.house_awb_id
                left join customers s on s.id = h.shipper_id
                left join master_awbs m on m.id = h.master_awb_id
                left join stations os on os.id = m.origin_station_id
                left join users u on u.id = b.signed_by_id
                left join positions p on p.id = u.position_id
                where b.id = :id::uuid and b.deleted_at is null and (:owner::uuid is null or b.customer_id=:owner)
                """, new MapSqlParameterSource("id", id).addValue("owner",customerId));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Billing record not found"));

        List<Map<String, Object>> rateRows = jdbc.queryForList("select rates, valid_at from exchange_rate_snapshots order by valid_at desc limit 1", new MapSqlParameterSource());
        Object exchangeRate = 2500;
        Object exchangeRateDate = null;
        if (!rateRows.isEmpty()) {
            exchangeRateDate = rateRows.get(0).get("valid_at");
        }
        List<Map<String, Object>> settings = jdbc.queryForList("select exchange_rate from system_settings limit 1", new MapSqlParameterSource());
        if (!settings.isEmpty() && settings.get(0).get("exchange_rate") != null) exchangeRate = settings.get(0).get("exchange_rate");

        if (customerId!=null && !rateRows.isEmpty() && json(rateRows.getFirst().get("rates")) instanceof Map<?,?> rates) {
            Object value=rates.get("exchangeRate")!=null?rates.get("exchangeRate"):rates.get("TZS");
            if(value instanceof Number) exchangeRate=value;
        }
        Map<String, Object> out = new LinkedHashMap<>(rows.get(0));
        normalizeJson(out, "billingCharges", "payments", "customer", "houseAWB", "signedBy");
        out.put("exchangeRate", exchangeRate);
        out.put("exchangeRateDate", exchangeRateDate);
        return ResponseEntity.ok(Map.of("success", true, "data", out));
    }

    // The parent transaction locks the HAWB before issuing a single freight invoice.
    private ResponseEntity<?> issueStoredFreight(String number, AuthenticatedUser user) {
        UUID invoice = UUID.randomUUID();
        var params = new MapSqlParameterSource("number", number.trim())
                .addValue("invoice", invoice).addValue("actor", UUID.fromString(user.userId()));
        var houses = jdbc.queryForList("""
                select id from house_awbs
                where house_awb_number=:number and deleted_at is null
                  and workflow_stage='WAREHOUSE' and workflow_status='STORED'
                  and billing_status='NOT_BILLED' and freight > 0
                for update
                """, params, UUID.class);
        if (houses.isEmpty()) {
            return ResponseEntity.status(409).body(Map.of("error", "Use a stored, unbilled HAWB with a freight amount."));
        }
        params.addValue("house", houses.getFirst());
        int created = jdbc.update("""
                insert into billing_records (id, created_by_id, house_awb_id, master_awb_id, customer_id,
                    total_amount, remaining_amount, paid_amount, currency, status, invoiced_at, updated_at)
                select :invoice, :actor, h.id, h.master_awb_id,
                    case when h.payment_mode='PP' then h.shipper_id else h.receiver_id end,
                    h.freight, h.freight, 0, h.currency, 'WAITING_PAYMENT', now(), now()
                from house_awbs h where h.id=:house and not exists (
                    select 1 from billing_records where house_awb_id=:house and deleted_at is null
                )
                """, params);
        if (created == 0) return ResponseEntity.status(409).body(Map.of("error", "An invoice already exists."));
        jdbc.update("""
                insert into billing_charges (billing_record_id, type, amount, currency, description)
                select :invoice, 'AIRLINE_FREIGHT', freight, currency,
                    concat('Air freight (', freight_rate, '/kg × ', chargeable_weight, ' kg)')
                from house_awbs where id=:house
                """, params);
        jdbc.update("update house_awbs set billing_status='WAITING_PAYMENT', updated_at=now() where id=:house", params);
        jdbc.update("""
                insert into audit_logs (user_id, entity, entity_id, action, metadata)
                values (:actor, 'BillingRecord', :invoice, 'ISSUE_FREIGHT', jsonb_build_object('houseAWBId', :house))
                """, params);
        jdbc.update("""
                insert into shipment_timeline (aggregate_id, aggregate_type, user_id, title, event_type, visibility)
                values (:house, 'HouseAWB', :actor, 'Freight invoice issued', 'INVOICED', 'CUSTOMER')
                """, params);
        return ResponseEntity.status(201).body(Map.of("id", invoice));
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("billing.create") && !isAdmin(user)) return forbidden();
        if (body.get("storedHAWB") instanceof String number) return issueStoredFreight(number, user);
        String houseAWBId = s(body.get("houseAWBId"));
        if (houseAWBId == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "houseAWBId is required"));

        List<Map<String, Object>> chargesIn = castList(body.get("charges"));
        double total = 0d;
        for (Map<String, Object> c : chargesIn) total += d(c.get("amount"), 0d);
        String id = UUID.randomUUID().toString();
        String currency = s(body.get("currency")); if (currency == null) currency = "USD";

        jdbc.update("""
                insert into billing_records (id, created_by_id, house_awb_id, status, total_amount, currency, paid_amount, remaining_amount, created_at, updated_at)
                values (:id::uuid,:createdBy::uuid,:houseAwbId::uuid,cast('NOT_BILLED' as "BillingStatus"),:total,:currency,0,:total,now(),now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("createdBy", user.userId()).addValue("houseAwbId", houseAWBId).addValue("total", total).addValue("currency", currency));

        for (Map<String, Object> c : chargesIn) {
            jdbc.update("""
                    insert into billing_charges (id, billing_record_id, type, amount, currency, description, created_at, updated_at)
                    values (:id::uuid,:billingRecordId::uuid,:type,:amount,:currency,:description,now(),now())
                    """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("billingRecordId", id)
                    .addValue("type", s(c.get("type"), "OTHER")).addValue("amount", d(c.get("amount"), 0d))
                    .addValue("currency", s(c.get("currency"), "USD")).addValue("description", s(c.get("description"), s(c.get("type"), "Charge"))));
        }
        insertAudit(user.userId(), "CREATE", "BillingRecord", id, Map.of("houseAWBId", houseAWBId, "totalAmount", total, "chargeCount", chargesIn.size()));
        return getById(id, authentication);
    }

    @PatchMapping("/{id}")
    @Transactional
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("billing.update") && !isAdmin(user)) return forbidden();

        List<Map<String, Object>> rows = jdbc.queryForList("select id::text as id, status::text as status, total_amount, paid_amount, house_awb_id::text as house_awb_id from billing_records where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Billing record not found"));
        Map<String, Object> existing = rows.get(0);

        if (body.get("status") != null) {
            String status = String.valueOf(body.get("status"));
            if ("INVOICED".equals(status)) {
                jdbc.update("update billing_records set status=cast('INVOICED' as \"BillingStatus\"), invoiced_at=now(), updated_at=now() where id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
            } else if ("PAID".equals(status)) {
                return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Use payment endpoint (/api/v2/billing/{id}/pay) to mark as PAID."));
            } else {
                jdbc.update("update billing_records set status=cast(:status as \"BillingStatus\"), updated_at=now() where id=:id::uuid", new MapSqlParameterSource().addValue("id", id).addValue("status", status));
            }
        }

        Object chargesObj = body.get("charges");
        if (chargesObj instanceof List) {
            if (Boolean.TRUE.equals(body.get("replaceCharges"))) {
                jdbc.update("delete from billing_charges where billing_record_id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
            }
            for (Map<String, Object> charge : castList(chargesObj)) {
                double amount = d(charge.get("amount"), 0d);
                String description = s(charge.get("description"));
                if (description == null) description = s(charge.get("type"), "Charge");
                if ("AIRLINE_FREIGHT".equals(String.valueOf(charge.get("type"))) && charge.get("rate") != null && charge.get("chargeableWeight") != null) {
                    amount = d(charge.get("rate"), 0d) * d(charge.get("chargeableWeight"), 0d);
                    description = "Air freight (" + charge.get("rate") + "/kg A- " + charge.get("chargeableWeight") + " kg)";
                }
                jdbc.update("""
                        insert into billing_charges (id, billing_record_id, type, amount, currency, description, created_at, updated_at)
                        values (:id::uuid,:billingRecordId::uuid,:type,:amount,:currency,:description,now(),now())
                        """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("billingRecordId", id)
                        .addValue("type", s(charge.get("type"), "OTHER")).addValue("amount", amount)
                        .addValue("currency", s(charge.get("currency"), "USD")).addValue("description", description));
            }
            List<Map<String, Object>> totals = jdbc.queryForList("select coalesce(sum(amount),0) as total from billing_charges where billing_record_id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
            double total = totals.isEmpty() ? 0d : d(totals.get(0).get("total"), 0d);
            double paid = d(existing.get("paid_amount"), 0d);
            jdbc.update("update billing_records set total_amount=:total, remaining_amount=:remaining, updated_at=now() where id=:id::uuid", new MapSqlParameterSource().addValue("id", id).addValue("total", total).addValue("remaining", Math.max(0, total - paid)));
        }
        return getById(id, authentication);
    }

    @PostMapping("/{id}/pay")
    @Transactional
    public ResponseEntity<?> pay(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("billing.payment") && !isAdmin(user)) return forbidden();

        String pin = s(body.get("pin"));
        if (pin == null || !pin.matches("[0-9]{4,10}")) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Signature PIN is required"));
        }
        var users = jdbc.queryForList("select signature_pin from users where id=:uid::uuid and deleted_at is null",
                new MapSqlParameterSource("uid", user.userId()));
        if (users.isEmpty() || users.getFirst().get("signature_pin") == null) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Set your signature PIN in Profile first"));
        }
        if (!bcrypt.matches(pin, users.getFirst().get("signature_pin").toString())) {
            return ResponseEntity.status(403).body(Map.of("success", false, "error", "Invalid PIN"));
        }

        List<Map<String, Object>> rows = jdbc.queryForList("select id::text as id, status::text as status, total_amount, paid_amount, remaining_amount, currency, house_awb_id::text as house_awb_id, master_awb_id::text as master_awb_id, customer_id::text as customer_id, first_payment_at from billing_records where id=:id::uuid and deleted_at is null for update", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Billing record not found"));
        Map<String, Object> existing = rows.get(0);

        String status = s(body.get("status"), "paid").toLowerCase();
        if (!status.equals("paid") && !status.equals("credited")) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid status. Must be 'paid' or 'credited'"));
        String paymentMethod = s(body.get("paymentMethod"));
        if (paymentMethod == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Payment method is required"));
        String method = paymentMethod.toLowerCase();
        if (!List.of("cash", "bank", "mobile", "lipa_namba").contains(method)) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Invalid payment method. Must be 'cash', 'bank', 'mobile', or 'lipa_namba'"));

        double totalAmount = d(existing.get("total_amount"), 0d);
        double balance = totalAmount - d(existing.get("paid_amount"), 0d);
        if (balance <= 0 || List.of("PAID", "CREDITED", "REFUNDED").contains(existing.get("status"))) {
            return ResponseEntity.status(409).body(Map.of("success", false, "error", "Invoice is already settled or refunded"));
        }
        String currency = s(existing.get("currency"), "USD");
        String reference = s(body.get("reference")); if (reference == null) reference = "PAY-" + System.currentTimeMillis();
        String newStatus = status.toUpperCase();

        jdbc.update("""
                insert into payments (id, processed_by_id, billing_record_id, amount, currency, payment_method, reference, exchange_rate, created_at)
                values (:id::uuid,:uid::uuid,:billingId::uuid,:amount,:currency,cast(:method as "PaymentMethod"),:reference,1.0,now())
                """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("uid", user.userId()).addValue("billingId", id)
                .addValue("amount", balance).addValue("currency", currency).addValue("method", method.toUpperCase()).addValue("reference", reference));

        jdbc.update("""
                update billing_records set status=cast(:status as "BillingStatus"), paid_amount=:paid, remaining_amount=0, fully_paid_at=now(), last_payment_at=now(),
                  first_payment_at = coalesce(first_payment_at, now()), updated_at=now(),
                  signed_by_id = coalesce(signed_by_id, :uid::uuid), signed_at = coalesce(signed_at, now())
                where id=:id::uuid
                """, new MapSqlParameterSource().addValue("id", id).addValue("status", newStatus).addValue("paid", totalAmount).addValue("uid", user.userId()));

        String houseAWBId = s(existing.get("house_awb_id"));
        if (houseAWBId != null) {
            jdbc.update("""
                    update house_awbs set billing_status=cast(:status as "BillingStatus"), payment_method=cast(:method as "PaymentMethod"),
                      cargo_status = case when :status='PAID' then cast('AWAITING_DELIVERY' as "CargoStatus") else cargo_status end,
                      updated_at=now()
                    where id=:hawbId::uuid
                    """, new MapSqlParameterSource().addValue("status", newStatus).addValue("method", method.toUpperCase()).addValue("hawbId", houseAWBId));

            if ("PAID".equals(newStatus)) {
                List<Map<String, Object>> existingTask = jdbc.queryForList("select id from delivery_tasks where house_awb_id=:hawbId::uuid and deleted_at is null limit 1", new MapSqlParameterSource("hawbId", UUID.fromString(houseAWBId)));
                if (existingTask.isEmpty()) {
                    List<Map<String, Object>> hawbRows = jdbc.queryForList("""
                            select h.receiver_id::text as receiver_id, c.name as customer_name, c.phone as customer_phone, c.address as customer_address
                            from house_awbs h left join customers c on c.id=h.receiver_id where h.id=:id::uuid
                            """, new MapSqlParameterSource("id", UUID.fromString(houseAWBId)));
                    Map<String, Object> hawb = hawbRows.isEmpty() ? Map.of() : hawbRows.get(0);
                    Integer count = jdbc.queryForObject("select count(*) from delivery_tasks", new MapSqlParameterSource(), Integer.class);
                    int n = count == null ? 0 : count;
                    jdbc.update("""
                            insert into delivery_tasks (id, task_number, house_awb_id, master_awb_id, customer_id, customer_name, customer_phone, delivery_address, status, created_by_id, created_at, updated_at)
                            values (:id::uuid,:taskNumber,:hawbId::uuid,:mawbId::uuid,:customerId::uuid,:customerName,:customerPhone,:deliveryAddress,cast('WAITING_ASSIGNMENT' as "DeliveryTaskStatus"),:createdBy::uuid,now(),now())
                            """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("taskNumber", "TASK-" + String.format("%06d", n + 1))
                            .addValue("hawbId", houseAWBId).addValue("mawbId", s(existing.get("master_awb_id"))).addValue("customerId", s(existing.get("customer_id")))
                            .addValue("customerName", hawb.get("customer_name")).addValue("customerPhone", hawb.get("customer_phone")).addValue("deliveryAddress", hawb.get("customer_address"))
                            .addValue("createdBy", user.userId()));
                }
                jdbc.update("update house_awbs set billing_status=cast('PAID' as \"BillingStatus\"), cargo_status=cast('AWAITING_DELIVERY' as \"CargoStatus\"), workflow_status='PAID', workflow_stage=cast('WAREHOUSE' as \"WorkflowStage\"), updated_at=now() where id=:hawbId::uuid", new MapSqlParameterSource("hawbId", UUID.fromString(houseAWBId)));
                jdbc.update("""
                        insert into tracking_events (id, entity_type, entity_id, event_type, status, title, user_id, created_at)
                        values (:id::uuid,'HouseAWB',:entityId::uuid,'AWAITING_DELIVERY','AWAITING_DELIVERY','Payment complete - awaiting delivery assignment',:userId::uuid,now())
                        """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("entityId", houseAWBId).addValue("userId", user.userId()));
            }
        }

        String masterAWBId = s(existing.get("master_awb_id"));
        if ("PAID".equals(newStatus) && masterAWBId != null) {
            List<Map<String, Object>> mawb = jdbc.queryForList("select workflow_status from master_awbs where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", masterAWBId));
            if (!mawb.isEmpty() && "WAITING_PAYMENT".equals(String.valueOf(mawb.get(0).get("workflow_status")))) {
                workflowService.execute("MasterAWB", masterAWBId, "RECEIVE_PAYMENT", user, Map.of("billingRecordId", id, "paymentMethod", method.toUpperCase()));
            }
        }

        jdbc.update("""
                insert into tracking_events (id, entity_type, entity_id, event_type, status, title, user_id, created_at)
                values (:id::uuid,'BillingRecord',:entityId::uuid,'PAYMENT',:status,:title,:userId::uuid,now())
                """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("entityId", id).addValue("status", newStatus)
                .addValue("title", "Payment of " + balance + " " + currency + " recorded").addValue("userId", user.userId()));
        insertAudit(user.userId(), "UPDATE", "BillingRecord", id, Map.of("field", "status", "oldValue", String.valueOf(existing.get("status")), "newValue", newStatus, "paymentMethod", method, "houseAWBId", houseAWBId == null ? "" : houseAWBId));

        return getById(id, authentication);
    }

    @PostMapping("/{id}/sign")
    public ResponseEntity<?> sign(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        String pin = body.get("pin") == null ? null : String.valueOf(body.get("pin"));
        if (pin == null || pin.isBlank()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "PIN is required"));

        List<Map<String, Object>> users = jdbc.queryForList("""
                select u.id::text as id, u.signature_pin, u.signature_image, u.first_name, u.last_name, p.name as position_name
                from users u left join positions p on p.id = u.position_id
                where u.id = :id::uuid
                """, new MapSqlParameterSource("id", UUID.fromString(user.userId())));
        if (users.isEmpty() || users.get(0).get("signature_pin") == null) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "No signature PIN configured"));
        }
        Map<String, Object> u = users.get(0);
        if (!bcrypt.matches(pin, String.valueOf(u.get("signature_pin")))) {
            return ResponseEntity.status(403).body(Map.of("success", false, "error", "Invalid PIN"));
        }

        List<Map<String, Object>> bills = jdbc.queryForList("select id::text as id, signed_by_id::text as signed_by_id from billing_records where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (bills.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Billing record not found"));
        if (bills.get(0).get("signed_by_id") != null) return ResponseEntity.status(409).body(Map.of("success", false, "error", "Already signed"));

        jdbc.update("update billing_records set signed_by_id=:uid::uuid, signed_at=now(), updated_at=now() where id=:id::uuid", new MapSqlParameterSource().addValue("uid", user.userId()).addValue("id", id));

        Map<String, Object> signer = new LinkedHashMap<>();
        signer.put("name", (String.valueOf(u.get("first_name")) + " " + String.valueOf(u.get("last_name"))).trim());
        signer.put("title", u.get("position_name") == null ? "" : String.valueOf(u.get("position_name")));
        signer.put("signatureImage", u.get("signature_image"));

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("signedById", user.userId());
        data.put("signedAt", new Date().toString());
        data.put("signer", signer);
        return ResponseEntity.ok(Map.of("success", true, "data", data));
    }

    private void insertAudit(String userId, String action, String entity, String entityId, Map<String, Object> metadata) {
        jdbc.update("""
                    insert into audit_logs (id, user_id, action, entity, entity_id, metadata, created_at)
                    values (:id::uuid,:userId::uuid,:action,:entity,:entityId::uuid,cast(:metadata as jsonb),now())
                    """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("userId", userId)
                    .addValue("action", action).addValue("entity", entity).addValue("entityId", entityId)
                    .addValue("metadata", toJson(metadata)));
    }

    private String toJson(Map<String, Object> map) {
        StringBuilder sb = new StringBuilder("{"); boolean first = true;
        for (var e : map.entrySet()) { if (!first) sb.append(','); first = false; sb.append('"').append(esc(e.getKey())).append('"').append(':'); sb.append(val(e.getValue())); }
        sb.append('}'); return sb.toString();
    }
    private String val(Object v) {
        if (v == null) return "null";
        if (v instanceof Number || v instanceof Boolean) return String.valueOf(v);
        return '"' + esc(String.valueOf(v)) + '"';
    }
    private String esc(String s) { return s.replace("\\", "\\\\").replace("\"", "\\\""); }

    private List<Map<String, Object>> castList(Object o) {
        if (!(o instanceof List<?> list)) return List.of();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object item : list) if (item instanceof Map<?, ?> m) { Map<String, Object> mm = new HashMap<>(); m.forEach((k, v) -> mm.put(String.valueOf(k), v)); out.add(mm); }
        return out;
    }
    private AuthenticatedUser user(Authentication authentication) { if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null; return u; }
    private boolean isAdmin(AuthenticatedUser u) { return u.roles().contains("SUPER_ADMIN") || u.roles().contains("ADMIN"); }
    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized")); }
    private ResponseEntity<?> forbidden() { return ResponseEntity.status(403).body(Map.of("success", false, "error", "Forbidden")); }
    private String s(Object v) { if (v == null) return null; String t = String.valueOf(v).trim(); return t.isEmpty() ? null : t; }
    private String s(Object v, String d) { String t = s(v); return t == null ? d : t; }
    private double d(Object v, double def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
}
