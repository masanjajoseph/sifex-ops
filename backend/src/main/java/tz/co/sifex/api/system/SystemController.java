package tz.co.sifex.api.system;

import java.time.Instant;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v2")
public class SystemController {
    private final String releaseVersion;

    public SystemController(@Value("${sifex.release-version}") String releaseVersion) {
        this.releaseVersion = releaseVersion;
    }

    @GetMapping("/health")
    ResponseEntity<Map<String, Object>> health() {
        return ResponseEntity.ok(Map.of(
            "success", true,
            "data", Map.of("status", "UP", "service", "sifex-api", "timestamp", Instant.now().toString())
        ));
    }

    @GetMapping("/version")
    ResponseEntity<Map<String, Object>> version() {
        return ResponseEntity.ok(Map.of(
            "success", true,
            "data", Map.of("apiVersion", "v2", "releaseVersion", releaseVersion)
        ));
    }
}
