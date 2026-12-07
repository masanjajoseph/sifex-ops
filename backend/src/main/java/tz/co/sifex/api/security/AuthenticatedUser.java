package tz.co.sifex.api.security;

import java.util.List;

public record AuthenticatedUser(
        String userId,
        String email,
        List<String> roles,
        List<String> permissions,
        String departmentId,
        String branchId,
        String stationId
) {
    public boolean hasPermission(String permission) {
        if (permission == null || permission.isBlank()) return true;
        if (roles != null && roles.stream().anyMatch(r -> "SUPER_ADMIN".equalsIgnoreCase(r) || "ADMIN".equalsIgnoreCase(r))) {
            return true;
        }
        return permissions != null && permissions.contains(permission);
    }
}
