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

    private String s(Object v, String d) { if (v == null) return d; String t = String.valueOf(v).trim(); return t.isEmpty() ? d : t; }
    private double n(Object v) { if (v == null || String.valueOf(v).isBlank()) return 0d; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return 0d; } }
}
