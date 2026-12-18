package tz.co.sifex.api.security;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StaffMfa {
    private final NamedParameterJdbcTemplate jdbc;
    private final String encryptionKey;

    public StaffMfa(NamedParameterJdbcTemplate jdbc,
                    @Value("${SIFEX_MFA_SECRET:${sifex.security.jwt-secret}}") String encryptionKey) {
        this.jdbc = jdbc;
        this.encryptionKey = encryptionKey;
    }

    // Commit failed-attempt counters even when the surrounding login is rejected.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean verify(String id, String code) {
        if (code == null || !code.matches("[0-9]{6}")) return false;
        var params = new MapSqlParameterSource("id", id);
        var rows = jdbc.queryForList("""
            select encrypted_secret, last_step from staff_mfa
            where user_id=:id::uuid and pending_until is null
              and (blocked_until is null or blocked_until <= now()) for update
            """, params);
        if (rows.isEmpty()) return false;
        var row = rows.getFirst();
        long last = ((Number) row.get("last_step")).longValue();
        long current = System.currentTimeMillis() / 30000;
        try {
            byte[] bytes = Base64.getDecoder().decode((String) row.get("encrypted_secret"));
            var digest = MessageDigest.getInstance("SHA-256");
            byte[] key = digest.digest(("sifex/staff-mfa/v1:" + encryptionKey).getBytes(StandardCharsets.UTF_8));
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"),
                    new GCMParameterSpec(128, Arrays.copyOf(bytes, 12)));
            cipher.updateAAD(id.getBytes(StandardCharsets.UTF_8));
            byte[] secret = cipher.doFinal(bytes, 12, bytes.length - 12);
            for (long step : new long[]{current, current - 1, current + 1}) {
                if (step <= last || !MessageDigest.isEqual(totp(secret, step), code.getBytes(StandardCharsets.US_ASCII))) continue;
                jdbc.update("update staff_mfa set last_step=:step, failures=0, blocked_until=null where user_id=:id::uuid",
                        params.addValue("step", step));
                return true;
            }
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Unable to validate authenticator", ex);
        }
        jdbc.update("""
            update staff_mfa set failures=mod(failures+1,5),
              blocked_until=case when failures>=4 then now()+interval '5 minutes' end
            where user_id=:id::uuid
            """, params);
        return false;
    }

    // RFC 6238 defaults used by OTPAuth on the web.
    static byte[] totp(byte[] secret, long step) throws GeneralSecurityException {
        var mac = Mac.getInstance("HmacSHA1");
        mac.init(new SecretKeySpec(secret, "HmacSHA1"));
        byte[] hash = mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
        int offset = hash[hash.length - 1] & 15;
        int value = ByteBuffer.wrap(hash, offset, 4).getInt() & 0x7fffffff;
        return String.format(Locale.ROOT, "%06d", value % 1000000).getBytes(StandardCharsets.US_ASCII);
    }
}
