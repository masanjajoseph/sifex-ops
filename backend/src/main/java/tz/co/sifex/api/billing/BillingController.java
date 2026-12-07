package tz.co.sifex.api.billing;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import java.util.*;

@RestController
@RequestMapping("/api/v2/billing")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class BillingController {
    private final NamedParameterJdbcTemplate jdbc;
    private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder();
    public BillingController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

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
                       b.created_at as "createdAt", b.updated_at as "updatedAt",
                       jsonb_build_object('name', c.name, 'phone', c.phone) as customer,
                       jsonb_build_object('houseAWBNumber', h.house_awb_number, 'masterAWB', case when m.id is null then null else jsonb_build_object('awbNumber', m.awb_number) end) as "houseAWB"
                from billing_records b
                left join customers c on c.id = b.customer_id
                left join house_awbs h on h.id = b.house_awb_id
                left join master_awbs m on m.id = h.master_awb_id
                """ + where + " order by b.created_at desc limit :limit offset :offset", params);
        int t = total == null ? 0 : total;
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", Map.of("page", page, "limit", limit, "total", t)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select b.id::text as id, b.house_awb_id::text as "houseAWBId", b.master_awb_id::text as "masterAWBId", b.customer_id::text as "customerId",
                       b.status::text as status, b.total_amount as "totalAmount", b.currency, b.paid_amount as "paidAmount", b.remaining_amount as "remainingAmount",
                       b.signed_at as "signedAt", b.signed_by_id::text as "signedById",
                       b.created_at as "createdAt", b.updated_at as "updatedAt",
                       coalesce((select jsonb_agg(to_jsonb(x)) from (select id::text as id, type, amount, currency, description from billing_charges where billing_record_id=b.id order by created_at asc) x), '[]'::jsonb) as "billingCharges",
                       coalesce((select jsonb_agg(to_jsonb(x)) from (select id::text as id, amount, currency, payment_method as "paymentMethod", reference, created_at as "createdAt" from payments where billing_record_id=b.id order by created_at asc) x), '[]'::jsonb) as payments,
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
                where b.id = :id::uuid and b.deleted_at is null
                """, new MapSqlParameterSource("id", UUID.fromString(id)));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Billing record not found"));

        List<Map<String, Object>> rateRows = jdbc.queryForList("select rates, valid_at from exchange_rate_snapshots order by valid_at desc limit 1", new MapSqlParameterSource());
        Object exchangeRate = 2500;
        Object exchangeRateDate = null;
        if (!rateRows.isEmpty()) {
            exchangeRateDate = rateRows.get(0).get("valid_at");
            Object rates = rateRows.get(0).get("rates");
            // leave as 2500 default if not easily parseable; frontend can still function
        }
        List<Map<String, Object>> settings = jdbc.queryForList("select exchange_rate from system_settings limit 1", new MapSqlParameterSource());
        if (!settings.isEmpty() && settings.get(0).get("exchange_rate") != null) exchangeRate = settings.get(0).get("exchange_rate");

        Map<String, Object> out = new LinkedHashMap<>(rows.get(0));
        out.put("exchangeRate", exchangeRate);
        out.put("exchangeRateDate", exchangeRateDate);
        return ResponseEntity.ok(Map.of("success", true, "data", out));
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
}

