package tz.co.sifex.api.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfiguration {

    @Bean
    SecurityFilterChain apiSecurity(HttpSecurity http) throws Exception {
        return http
            .csrf(csrf -> csrf.disable())
            .authorizeHttpRequests(authorize -> authorize
                .requestMatchers("/api/v2/health", "/api/v2/version", "/actuator/health/**").permitAll()
                // Migrated modules explicitly replace this deny rule with JWT/RBAC policies.
                .anyRequest().denyAll())
            .build();
    }
}
