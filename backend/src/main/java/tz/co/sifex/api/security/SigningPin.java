package tz.co.sifex.api.security;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.Map;
import java.util.UUID;

/**
 * One account-wide attempt budget for staff approvals, invoices and documents. Callers must return
 * a denial normally so that a failed attempt commits. The MFA and profile locks stay held until the
 * signed mutation commits.
 */
public final class SigningPin {
    private static final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    private SigningPin() {}

    public record Result(String image, String name, String title, ResponseEntity<?> denial) {}

    private static Result deny(int status, String error) {
        return new Result(
                null,
                null,
                null,
                ResponseEntity.status(status).body(Map.of("success", false, "error", error)));
    }

    public static Result verify(NamedParameterJdbcTemplate db, UUID actor, Object input) {
        if (!TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("Signing requires an active transaction");
        if (!(input instanceof String pin) || !pin.matches("[0-9]{4}"))
            return deny(400, "Enter your four-digit signing PIN.");
        var p = Map.of("actor", actor);
        var rows =
                db.queryForList(
                        """
select u.signature_pin,u.signature_image,concat_ws(' ',u.first_name,u.last_name) as name,
       coalesce(p.name,'') title,m.pin_blocked_until > clock_timestamp() as blocked
from staff_mfa m join users u on u.id=m.user_id
left join positions p on p.id=u.position_id
where u.id=:actor and u.status='ACTIVE' and u.deleted_at is null and m.pending_until is null
for update of m for share of u
""",
                        p);
        if (rows.isEmpty()) return deny(403, "Active staff account and MFA required.");
        var account = rows.getFirst();
        if (Boolean.TRUE.equals(account.get("blocked")))
            return deny(429, "Too many attempts. Wait five minutes.");
        String hash = (String) account.get("signature_pin"),
                image = (String) account.get("signature_image");
        if (hash == null || image == null || image.isBlank())
            return deny(400, "Set your signature image and PIN in My settings first.");
        if (!encoder.matches(pin, hash)) {
            db.update(
                    """
update staff_mfa set pin_failures=mod(pin_failures+1,5),
pin_blocked_until=case when pin_failures>=4 then clock_timestamp()+interval '5 minutes' end
where user_id=:actor
""",
                    p);
            return deny(403, "Incorrect signing PIN.");
        }
        db.update(
                "update staff_mfa set pin_failures=0,pin_blocked_until=null where user_id=:actor",
                p);
        return new Result(image, (String) account.get("name"), (String) account.get("title"), null);
    }
}
