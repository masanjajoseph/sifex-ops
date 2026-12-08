package tz.co.sifex.api.masterdata;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2/customers")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class CustomerController {
    private final NamedParameterJdbcTemplate jdbc;
    public CustomerController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping
    public ResponseEntity<?> list(@RequestParam(defaultValue = "1") int page,
                                  @RequestParam(defaultValue = "10") int limit,
                                  @RequestParam(required = false) String search,
                                  Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit)); int offset = (page - 1) * limit;
        StringBuilder where = new StringBuilder(" where deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", offset);
        if (search != null && !search.isBlank()) {
            where.append(" and (name ilike :s or code ilike :s or phone ilike :s or email ilike :s) ");
            params.addValue("s", "%" + search + "%");
        }
        Integer total = jdbc.queryForObject("select count(*) from customers" + where, params, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select id::text as id, type::text as type, name, code, email, phone, address, city, country,
                       tax_id as "taxId", contact_person as "contactPerson", contact_phone as "contactPhone", contact_email as "contactEmail",
                       registration_no as "registrationNo", credit_limit as "creditLimit", credit_balance as "creditBalance",
                       payment_terms as "paymentTerms", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                from customers
                """ + where + " order by created_at desc limit :limit offset :offset", params);
        int t = total == null ? 0 : total;
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", Map.of("page", page, "limit", limit, "total", t, "totalPages", (int) Math.ceil(t / (double) limit))));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into customers (id, type, name, code, email, phone, address, city, country, tax_id, contact_person, contact_phone, contact_email, registration_no,
                  credit_limit, credit_balance, payment_terms, is_active, created_at, updated_at)
                values (:id::uuid, cast(:type as "CustomerType"), :name, :code, :email, :phone, :address, :city, :country, :taxId, :contactPerson, :contactPhone, :contactEmail, :registrationNo,
                  :creditLimit, :creditBalance, :paymentTerms, true, now(), now())
                """, new MapSqlParameterSource()
                .addValue("id", id).addValue("type", s(body.get("type"), "COMPANY")).addValue("name", s(body.get("name"), null))
                .addValue("code", s(body.get("code"), null)).addValue("email", s(body.get("email"), null)).addValue("phone", s(body.get("phone"), null))
                .addValue("address", s(body.get("address"), null)).addValue("city", s(body.get("city"), null)).addValue("country", s(body.get("country"), null))
                .addValue("taxId", s(body.get("taxId"), null)).addValue("contactPerson", s(body.get("contactPerson"), null)).addValue("contactPhone", s(body.get("contactPhone"), null))
                .addValue("contactEmail", s(body.get("contactEmail"), null)).addValue("registrationNo", s(body.get("registrationNo"), null))
                .addValue("creditLimit", n(body.get("creditLimit"))).addValue("creditBalance", n(body.get("creditBalance"))).addValue("paymentTerms", s(body.get("paymentTerms"), "NET30")));
        List<Map<String, Object>> items = jdbc.queryForList("select id::text as id, type::text as type, name, code, email, phone, address, city, country, tax_id as \"taxId\", contact_person as \"contactPerson\", contact_phone as \"contactPhone\", contact_email as \"contactEmail\", registration_no as \"registrationNo\", credit_limit as \"creditLimit\", credit_balance as \"creditBalance\", payment_terms as \"paymentTerms\", is_active as \"isActive\", created_at as \"createdAt\", updated_at as \"updatedAt\" from customers where id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", items.isEmpty() ? Map.of("id", id) : items.get(0)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        UUID uuid;
        try { uuid = UUID.fromString(id); } catch (Exception e) { return ResponseEntity.status(404).body(Map.of("success", false, "error", "Customer not found")); }

        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, type::text as type, name, code, email, phone, address, city, country,
                       tax_id as "taxId", contact_person as "contactPerson", contact_phone as "contactPhone", contact_email as "contactEmail",
                       registration_no as "registrationNo", kyc_status as "kycStatus", credit_limit as "creditLimit", credit_balance as "creditBalance",
                       payment_terms as "paymentTerms", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                from customers where id = :id::uuid and deleted_at is null
                """, new MapSqlParameterSource("id", uuid));
        if (rows.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Customer not found"));

        Map<String, Object> customer = new LinkedHashMap<>(rows.get(0));

        List<Map<String, Object>> shipperFor = jdbc.queryForList("""
                select id::text as id, house_awb_number as "houseAWBNumber", tracking_number as "trackingNumber", description,
                       pieces, weight, cargo_status::text as "cargoStatus", created_at as "createdAt"
                from house_awbs where shipper_id = :id::uuid and deleted_at is null order by created_at desc limit 20
                """, new MapSqlParameterSource("id", uuid));
        List<Map<String, Object>> receiverFor = jdbc.queryForList("""
                select id::text as id, house_awb_number as "houseAWBNumber", tracking_number as "trackingNumber", description,
                       pieces, weight, cargo_status::text as "cargoStatus", created_at as "createdAt"
                from house_awbs where receiver_id = :id::uuid and deleted_at is null order by created_at desc limit 20
                """, new MapSqlParameterSource("id", uuid));
        List<Map<String, Object>> quotationRequests = jdbc.queryForList("""
                select id::text as id, quote_number as "quoteNumber", status, pieces, weight, total_amount as "totalAmount",
                       currency, created_at as "createdAt"
                from quotation_requests where customer_id = :id::uuid and deleted_at is null order by created_at desc limit 20
                """, new MapSqlParameterSource("id", uuid));
        List<Map<String, Object>> billingRecords = jdbc.queryForList("""
                select id::text as id, status::text as status, total_amount as "totalAmount", currency,
                       paid_amount as "paidAmount", remaining_amount as "remainingAmount", created_at as "createdAt"
                from billing_records where customer_id = :id::uuid and deleted_at is null order by created_at desc limit 20
                """, new MapSqlParameterSource("id", uuid));

        customer.put("shipperFor", shipperFor);
        customer.put("receiverFor", receiverFor);
        customer.put("quotationRequests", quotationRequests);
        customer.put("billingRecords", billingRecords);
        return ResponseEntity.ok(Map.of("success", true, "data", customer));
    }

    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        UUID uuid;
        try { uuid = UUID.fromString(id); } catch (Exception e) { return ResponseEntity.status(404).body(Map.of("success", false, "error", "Customer not found")); }

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id from customers where id = :id::uuid and deleted_at is null", new MapSqlParameterSource("id", uuid));
        if (existing.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Customer not found"));

        Map<String, String> allowed = new LinkedHashMap<>();
        allowed.put("type", "type"); allowed.put("name", "name"); allowed.put("code", "code"); allowed.put("email", "email");
        allowed.put("phone", "phone"); allowed.put("address", "address"); allowed.put("city", "city"); allowed.put("country", "country");
        allowed.put("taxId", "tax_id"); allowed.put("contactPerson", "contact_person"); allowed.put("contactPhone", "contact_phone");
        allowed.put("contactEmail", "contact_email"); allowed.put("registrationNo", "registration_no"); allowed.put("kycStatus", "kyc_status");
        allowed.put("creditLimit", "credit_limit"); allowed.put("creditBalance", "credit_balance"); allowed.put("paymentTerms", "payment_terms");
        allowed.put("isActive", "is_active");

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", uuid);
        for (var e : allowed.entrySet()) {
            if (!body.containsKey(e.getKey())) continue;
            String col = e.getValue();
            Object v = body.get(e.getKey());
            params.addValue(e.getKey(), v);
            if ("creditLimit".equals(e.getKey()) || "creditBalance".equals(e.getKey())) sets.add(col + " = :" + e.getKey());
            else if ("isActive".equals(e.getKey())) sets.add(col + " = :" + e.getKey());
            else sets.add(col + " = :" + e.getKey());
        }
        if (sets.isEmpty()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "No valid fields to update"));
        sets.add("updated_at = now()");
        jdbc.update("update customers set " + String.join(", ", sets) + " where id = :id::uuid", params);
        return getById(id, authentication);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<?> delete(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        UUID uuid;
        try { uuid = UUID.fromString(id); } catch (Exception e) { return ResponseEntity.status(404).body(Map.of("success", false, "error", "Customer not found")); }

        List<Map<String, Object>> existing = jdbc.queryForList(
                "select id from customers where id = :id::uuid and deleted_at is null", new MapSqlParameterSource("id", uuid));
        if (existing.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Customer not found"));

        jdbc.update("update customers set deleted_at = now(), updated_at = now() where id = :id::uuid", new MapSqlParameterSource("id", uuid));
        return ResponseEntity.ok(Map.of("success", true, "data", Map.of("deleted", true)));
    }

    private String s(Object v, String d) { if (v == null) return d; String t = String.valueOf(v).trim(); return t.isEmpty() ? d : t; }
    private double n(Object v) { if (v == null || String.valueOf(v).isBlank()) return 0d; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return 0d; } }
}
