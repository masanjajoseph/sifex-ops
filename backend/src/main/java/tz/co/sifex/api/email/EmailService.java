package tz.co.sifex.api.email;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.ObjectMapper;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Sends transactional email through the Resend HTTP API, matching the
 * templates used by the legacy Next.js layer. Sender defaults to Sifex so
 * every outbound message keeps the Sifex identity.
 */
@Service
public class EmailService {
    private static final Logger log = LoggerFactory.getLogger(EmailService.class);

    private final ObjectMapper objectMapper;
    private final RestClient restClient = RestClient.create();

    @Value("${sifex.email.resend-api-key:}")
    private String resendApiKey;

    @Value("${sifex.email.from:Sifex <noreply@sifex.co.tz>}")
    private String from;

    @Value("${sifex.email.app-url:http://localhost:3000}")
    private String appUrl;

    public EmailService(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void send(String to, String subject, String html) {
        if (resendApiKey == null || resendApiKey.isBlank()) {
            log.warn("[EMAIL] RESEND_API_KEY not configured, skipping email to {}", to);
            return;
        }
        try {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("from", from);
            payload.put("to", List.of(to));
            payload.put("subject", subject);
            payload.put("html", html);
            restClient.post()
                    .uri("https://api.resend.com/emails")
                    .header("Authorization", "Bearer " + resendApiKey)
                    .header("Content-Type", "application/json")
                    .body(objectMapper.writeValueAsString(payload))
                    .retrieve()
                    .toBodilessEntity();
        } catch (Exception e) {
            log.error("[EMAIL] Failed to send email to {}: {}", to, e.getMessage());
        }
    }

    public void sendOtp(String to, String code, String purpose) {
        String content = """
                <h2 style="margin:0 0 8px;font-size:18px;color:#111">Verification Code</h2>
                <p style="margin:0 0 4px;color:#555;font-size:14px">Use the code below to %s:</p>
                <div class="code">%s</div>
                <p style="margin:16px 0 0;color:#888;font-size:13px">This code expires in 10 minutes. If you did not request this, please ignore this email.</p>
                <div class="info"><strong>Security Tip:</strong> Never share this code with anyone. Our team will never ask for your verification code.</div>
                """.formatted(purpose, code);
        send(to, "Your SIFEX Verification Code", baseTemplate(content));
    }

    public void sendPinChanged(String to) {
        String content = """
                <h2 style="margin:0 0 8px;font-size:18px;color:#111">Signature PIN Changed</h2>
                <p style="margin:0 0 4px;color:#555;font-size:14px">Your invoice signature PIN was successfully changed.</p>
                <p style="margin:12px 0 0;color:#888;font-size:13px">If you did not make this change, please contact your system administrator immediately.</p>
                """;
        send(to, "Signature PIN Changed", baseTemplate(content));
    }

    public void sendInvitation(String to, String name, String temporaryPassword, String invitationUrl) {
        String content = """
                <h2 style="margin:0 0 8px;font-size:18px;color:#111">Welcome to SIFEX</h2>
                <p style="margin:0 0 4px;color:#555;font-size:14px">Hello %s,</p>
                <p style="margin:12px 0;color:#555;font-size:14px">Your account has been created. Use the credentials below to log in:</p>
                <div class="info"><p><strong>Email:</strong> %s</p><p><strong>Temporary Password:</strong> %s</p></div>
                <p style="color:#555;font-size:14px">You will be required to change your password after first login.</p>
                <div style="margin:24px 0"><a href="%s" class="btn">Accept Invitation</a></div>
                <p style="color:#888;font-size:12px">This invitation expires in 48 hours.</p>
                """.formatted(name, to, temporaryPassword, invitationUrl);
        send(to, "Welcome to SIFEX \u2014 Your Account Credentials", baseTemplate(content));
    }

    public void sendPasswordReset(String to, String name, String resetUrl) {
        String content = """
                <h2 style="margin:0 0 8px;font-size:18px;color:#111">Reset Your Password</h2>
                <p style="margin:0 0 4px;color:#555;font-size:14px">Hello %s,</p>
                <p style="margin:12px 0;color:#555;font-size:14px">Click the button below to reset your password:</p>
                <div style="margin:24px 0"><a href="%s" class="btn" style="color:#ffffff!important;text-decoration:none">Reset Password</a></div>
                <p style="color:#888;font-size:12px">This link expires in 1 hour. If you did not request this, please ignore this email.</p>
                """.formatted(name, resetUrl);
        send(to, "Reset Your Sifex Password", baseTemplate(content));
    }

    private String logoUrl() {
        String base = appUrl == null ? "https://ops.sifex.co.tz" : appUrl.replaceAll("/$", "");
        return base + "/logo.png";
    }

    private String baseTemplate(String content) {
        return """
                <!DOCTYPE html>
                <html>
                <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
                <style>
                  body{margin:0;padding:0;background:#f4f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
                  .container{max-width:600px;margin:0 auto;padding:24px 16px}
                  .header{background:#fff;border:1px solid #e8e8ec;border-bottom:4px solid #d00020;border-radius:12px 12px 0 0;padding:26px 24px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,0.05)}
                  .body{background:#fff;border-radius:0 0 12px 12px;padding:32px 24px;box-shadow:0 1px 3px rgba(0,0,0,0.08)}
                  .footer{text-align:center;padding:20px 16px;font-size:12px;color:#888}
                  .btn{display:inline-block;background:#d00020;color:#fff!important;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:14px;font-weight:600}
                  .code{background:#f4f4f6;border-radius:8px;padding:16px;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;color:#d00020;margin:20px 0}
                  .info{margin:16px 0;padding:12px 16px;background:#fef2f2;border-left:3px solid #d00020;border-radius:4px;font-size:13px;color:#444}
                </style>
                </head>
                <body>
                  <div class="container">
                    <div class="header"><img src="%s" alt="Sifex Air Cargo" width="160" style="display:block;width:160px;height:auto;margin:0 auto"></div>
                    <div class="body">%s</div>
                    <div class="footer"><p>Sifex Air Cargo &bull; This is an automated message, please do not reply.</p></div>
                  </div>
                </body>
                </html>
                """.formatted(logoUrl(), content);
    }
}
