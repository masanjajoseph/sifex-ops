package tz.co.sifex.api.system;

import java.util.Map;

public final class ApiResponse {
    private ApiResponse() {}

    public static Map<String, Object> ok(Object data) {
        return Map.of("success", true, "data", data);
    }

    public static Map<String, Object> error(String message) {
        return Map.of("success", false, "error", message);
    }
}
