package tz.co.sifex.api.security;

import java.util.List;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class ModuleAccessTest {
    @Test void viewDoesNotGrantPaymentOrWarehouseAccess() {
        var reader = new AuthenticatedUser("id", "test@example.test", List.of("BILLING"),
                List.of("billing.view"), null, null, null);
        assertTrue(ModuleAccess.permits(reader, "/api/v2/billing", "GET", null));
        assertFalse(ModuleAccess.permits(reader, "/api/v2/billing/id/payment", "POST", null));
        assertFalse(ModuleAccess.permits(reader, "/api/v2/dashboard/warehouse", "GET", null));
        assertFalse(ModuleAccess.permits(reader, "/api/v2/house-awbs", "GET", "warehouse"));
    }

    @Test void sixDigitRfc6238Vector() throws Exception {
        byte[] key = "12345678901234567890".getBytes(StandardCharsets.US_ASCII);
        assertEquals("287082", new String(StaffMfa.totp(key, 1), StandardCharsets.US_ASCII));
    }
}
