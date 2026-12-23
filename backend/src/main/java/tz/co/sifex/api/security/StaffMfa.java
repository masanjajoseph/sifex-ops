package tz.co.sifex.api.security;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;
import java.util.HexFormat;
import java.util.UUID;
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

    private final SecureRandom random = new SecureRandom();

    /** 160 bits, encoded for standard authenticator apps without padding. */
    private String base32(byte[] bytes) {
        String alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        StringBuilder result = new StringBuilder();
        int buffer = 0, bits = 0;
        for (byte b : bytes) {
            buffer = (buffer << 8) | (b & 255);
            bits += 8;
            while (bits >= 5) {
                bits -= 5;
                result.append(alphabet.charAt((buffer >>> bits) & 31));
            }
        }
        return result.toString();
    }

    @Transactional
    public String prepare(String id, UUID session) throws GeneralSecurityException {
        byte[] secret = new byte[20], iv = new byte[12];
        random.nextBytes(secret);
        random.nextBytes(iv);
        var digest = MessageDigest.getInstance("SHA-256");
        byte[] key = digest.digest(("sifex/staff-mfa/v1:" + encryptionKey).getBytes(StandardCharsets.UTF_8));
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(id.getBytes(StandardCharsets.UTF_8));
        byte[] encoded = ByteBuffer.allocate(48).put(iv).put(cipher.doFinal(secret)).array();
        var params = new MapSqlParameterSource("id", id).addValue("session",session).addValue("secret", Base64.getEncoder().encodeToString(encoded));
        int count = jdbc.update(session!=null ? """
                update staff_mfa set replacement=:secret,replacement_session=:session, replace_until=now()+interval '10 minutes'
                where user_id=:id::uuid and pending_until is null
                """ : """
                insert into staff_mfa(user_id,encrypted_secret,pending_until)
                values (:id::uuid,:secret,now()+interval '10 minutes')
                on conflict(user_id) do update set encrypted_secret=excluded.encrypted_secret,
                    pending_until=excluded.pending_until
                where staff_mfa.pending_until is not null and
                    (staff_mfa.blocked_until is null or staff_mfa.blocked_until <= now())
                """, params);
        return count == 1 ? base32(secret) : null;
    }

    public static boolean isRecovery(String code) {
        return code != null && code.matches("[a-fA-F0-9]{24}");
    }

    private String digest(String code) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(code.toLowerCase(Locale.ROOT).getBytes(StandardCharsets.US_ASCII)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    @Transactional
    public java.util.List<String> generate(String id) {
        var params = new MapSqlParameterSource("id",id);
        jdbc.queryForList("select user_id from staff_mfa where user_id=:id::uuid for update",params);
        jdbc.update("delete from staff_recovery_codes where user_id=:id::uuid",params);
        var codes = new java.util.ArrayList<String>();
        var random = new SecureRandom();
        for (int i=0; i<8; i++) {
            byte[] bytes = new byte[12];
            random.nextBytes(bytes);
            String code = HexFormat.of().formatHex(bytes);
            jdbc.update("insert into staff_recovery_codes(user_id,digest) values (:id::uuid,:digest)",params.addValue("digest",digest(code)));
            codes.add(code);
        }
        jdbc.update("insert into audit_logs(user_id,action,entity,entity_id) values (:id::uuid,'UPDATE','StaffRecoveryCodes',:id::uuid)",params);
        return codes;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean consume(String id,String code) {
        if (!isRecovery(code)) return false;
        var params = new MapSqlParameterSource("id",id).addValue("digest",digest(code));
        if (jdbc.queryForList("select user_id from staff_mfa where user_id=:id::uuid and pending_until is null and (blocked_until is null or blocked_until<=now()) for update",params).isEmpty()) return false;
        if (jdbc.update("delete from staff_recovery_codes where user_id=:id::uuid and digest=:digest",params)!=1) {
            failed(params);
            return false;
        }
        jdbc.update("update staff_mfa set failures=0,blocked_until=null,replacement=null,replace_until=null,replacement_session=null where user_id=:id::uuid",params);
        jdbc.update("insert into audit_logs(user_id,action,entity,entity_id) values (:id::uuid,'UPDATE','StaffRecoveryLogin',:id::uuid)",params);
        return true;
    }

    @Transactional
    public boolean confirmReplacement(String id, String code, UUID sid) {
        var params=new MapSqlParameterSource("id",id).addValue("sid",sid);
        if (jdbc.queryForList("select user_id from staff_mfa where user_id=:id::uuid and replacement_session=:sid for update",params).isEmpty()
                || !verifyCode(id,code,true)) return false;
        jdbc.update("delete from staff_sessions where user_id=:id::uuid and id<>:sid",params);
        jdbc.update("update staff_sessions set recovered=false where id=:sid and user_id=:id::uuid",params);
        jdbc.update("delete from staff_recovery_codes where user_id=:id::uuid",params);
        return true;
    }

    // Commit failed-attempt counters even when the surrounding login is rejected.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public boolean verify(String id, String code) {
        return verifyCode(id, code, false);
    }

    private boolean verifyCode(String id, String code, boolean replacement) {
        if (code == null || !code.matches("[0-9]{6}")) return false;
        var params = new MapSqlParameterSource("id", id);
        var rows = jdbc.queryForList("""
            select encrypted_secret, replacement, replace_until>now() as valid, last_step from staff_mfa
            where user_id=:id::uuid and (pending_until is null or pending_until>now())
              and (blocked_until is null or blocked_until <= now()) for update
            """, params);
        if (rows.isEmpty()) return false;
        var row = rows.getFirst();
        if (replacement && (!Boolean.TRUE.equals(row.get("valid")) || row.get("replacement")==null)) return false;
        long last = replacement ? -1 : ((Number) row.get("last_step")).longValue();
        long current = System.currentTimeMillis() / 30000;
        try {
            byte[] bytes = Base64.getDecoder().decode((String) row.get(replacement ? "replacement" : "encrypted_secret"));
            var digest = MessageDigest.getInstance("SHA-256");
            byte[] key = digest.digest(("sifex/staff-mfa/v1:" + encryptionKey).getBytes(StandardCharsets.UTF_8));
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"),
                    new GCMParameterSpec(128, Arrays.copyOf(bytes, 12)));
            cipher.updateAAD(id.getBytes(StandardCharsets.UTF_8));
            byte[] secret = cipher.doFinal(bytes, 12, bytes.length - 12);
            for (long step : new long[]{current, current - 1, current + 1}) {
                if (step <= last || !MessageDigest.isEqual(totp(secret, step), code.getBytes(StandardCharsets.US_ASCII))) continue;
                if (replacement) {
                    jdbc.update("update staff_mfa set encrypted_secret=replacement,replacement=null,replace_until=null where user_id=:id::uuid",params);
                    jdbc.update("insert into audit_logs(user_id,action,entity,entity_id) values (:id::uuid,'CHANGE_DEVICE','StaffMfa',:id::uuid)",params);
                }
                jdbc.update("update staff_mfa set pending_until=null, last_step=:step, failures=0, blocked_until=null where user_id=:id::uuid",
                        params.addValue("step", step));
                return true;
            }
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Unable to validate authenticator", ex);
        }
        failed(params);
        return false;
    }

    private void failed(MapSqlParameterSource params) {
        jdbc.update("""
            update staff_mfa set failures=mod(failures+1,5),
              blocked_until=case when failures>=4 then now()+interval '5 minutes' end
            where user_id=:id::uuid
            """, params);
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
