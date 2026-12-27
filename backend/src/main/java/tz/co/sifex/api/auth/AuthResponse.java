package tz.co.sifex.api.auth;

import java.util.List;

public record AuthResponse(
        String token,
        String sessionId,
        String userId,
        String email,
        String firstName,
        String lastName,
        List<String> roles,
        List<String> permissions,
        String departmentId,
        String branchId
) {}
