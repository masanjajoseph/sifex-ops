package tz.co.sifex.api.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import tz.co.sifex.api.security.JwtAuthFilter;

@Configuration
public class SecurityConfiguration {

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, JwtAuthFilter jwtAuthFilter) throws Exception {
        http
                .csrf((csrf) -> csrf.disable())
                .cors(Customizer.withDefaults())
                .sessionManagement((session) -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests((authorize) -> authorize
                        .requestMatchers(HttpMethod.POST, "/api/v2/auth/login").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v2/users/accept-invite").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v2/tracking").permitAll()
                        .requestMatchers("/api/v2/health", "/api/v2/version", "/actuator/health", "/actuator/info", "/error").permitAll()
                        .requestMatchers("/internal/**").hasAuthority("SIFEX_INTERNAL")
                        .requestMatchers("/api/v2/**").authenticated()
                        .anyRequest().denyAll())
                .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }
}
