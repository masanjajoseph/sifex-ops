package tz.co.sifex.api.portal;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.security.SecureRandom;
import java.util.*;

@RestController
@RequestMapping("/internal/customer")
public class CustomerSessions {
    private final NamedParameterJdbcTemplate db;
    private final SecureRandom random = new SecureRandom();

    public CustomerSessions(NamedParameterJdbcTemplate db) {
        this.db = db;
    }

    public record Request(
            String token, String otp, String trackingNumber, String email, String phone) {}

    // Only the authenticated web service can receive the code for delivery.
    @PostMapping("/otp")
    @Transactional
    public Map<String, Object> send(@RequestBody Request req) {
        if (req.token() == null || !req.token().matches("[a-f0-9]{96}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        var p = new MapSqlParameterSource("token", req.token());
        String query;
        if (req.trackingNumber() != null) {
            String phone = req.phone() == null ? "" : req.phone().replaceAll("[^0-9]", "");
            if (phone.length() < 6) return Map.of();
            p.addValue("digits", phone).addValue("tracking", req.trackingNumber());
            query =
                    """
select c.id,c.phone,c.email from house_awbs h left join master_awbs m on m.id=h.master_awb_id
join customers c on c.id in (h.receiver_id,h.shipper_id)
where h.deleted_at is null and (h.house_awb_number=:tracking or m.tracking_number=:tracking)
and c.deleted_at is null and c.is_active and :digits in
(regexp_replace(c.phone,'[^0-9]','','g'),right(regexp_replace(c.phone,'[^0-9]','','g'),6))
order by (c.id=h.receiver_id) desc limit 1
""";
        } else {
            p.addValue("value", req.email() != null ? req.email() : req.phone());
            query =
                    "select id,phone,email from customers where deleted_at is null and is_active"
                        + " and "
                            + (req.email() != null ? "email" : "phone")
                            + "=:value limit 1";
        }
        var rows = db.queryForList(query, p);
        if (rows.isEmpty()) return Map.of();
        var customer = rows.getFirst();
        String code = Integer.toString(100000 + random.nextInt(900000));
        db.update(
                """
insert into customer_sessions(customer_id,token,otp_code,otp_expires_at,expires_at,updated_at)
values(:id,:token,:otp,now()+interval '10 minutes',now()+interval '7 days',now())
""",
                p.addValue("id", customer.get("id")).addValue("otp", code));
        return Map.of("customer", customer, "otp", code);
    }

    @PostMapping("/verify")
    public Map<String, Boolean> verify(@RequestBody Request req) {
        if (req.otp() == null || !req.otp().matches("[0-9]{6}")) return Map.of("success", false);
        var result =
                db.queryForList(
                        """
update customer_sessions s set otp_verified=(s.otp_code=:otp),
  otp_attempts=otp_attempts+case when s.otp_code=:otp then 0 else 1 end,
  otp_code=case when s.otp_code=:otp then null else otp_code end,
  otp_expires_at=case when s.otp_code=:otp then null else otp_expires_at end,
  last_used_at=now(),updated_at=now()
from customers c where s.customer_id=c.id and c.is_active and c.deleted_at is null
  and token=:token and not otp_verified and otp_attempts<5 and otp_expires_at>now()
  and s.expires_at>now() returning otp_verified
""",
                        Map.of("otp", req.otp(), "token", req.token()),
                        Boolean.class);
        return Map.of("success", result.contains(true));
    }

    @PostMapping("/logout")
    public void logout(@RequestBody Request req) {
        db.update("delete from customer_sessions where token=:token", Map.of("token", req.token()));
    }

    @PostMapping("/session")
    public Map<String, Object> session(@RequestBody Request req) {
        return require(req.token());
    }

    public Map<String, Object> require(String token) {
        if (token == null || token.isBlank())
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        var rows =
                db.queryForList(
                        """
update customer_sessions s set last_used_at=now(),updated_at=now()
from customers c where s.customer_id=c.id and s.token=:token and s.otp_verified
  and (s.expires_at is null or s.expires_at>now()) and c.deleted_at is null and c.is_active
returning c.id,c.name,c.code,c.phone,c.email,c.type
""",
                        Map.of("token", token));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return rows.getFirst();
    }
}
