package tz.co.sifex.api.auth;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.system.ApiResponse;

import java.util.Map;

@RestController
@RequestMapping("/api/v2/auth")
@ConditionalOnBean(name = "namedParameterJdbcTemplate")
public class AuthController {
    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody LoginRequest request) {
        try {
            return ResponseEntity.ok(ApiResponse.ok(authService.login(request)));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", e.getMessage()));
        }
    }

    @GetMapping("/me")
    public ResponseEntity<?> me(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        return ResponseEntity.ok(ApiResponse.ok(Map.of(
                "userId", user.userId(),
                "email", user.email(),
                "roles", user.roles(),
                "permissions", user.permissions(),
                "departmentId", user.departmentId(),
                "branchId", user.branchId()
        )));
    }
}
