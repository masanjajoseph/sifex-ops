package tz.co.sifex.api.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Builds the JDBC pool from the same Neon connection string used by the
 * frontend. PostgreSQL JDBC does not accept credentials in the URL authority,
 * so the username and password are split out before creating the pool.
 */
@Configuration
@ConditionalOnProperty(name = "DATABASE_URL")
public class DataSourceConfiguration {

    @Bean
    DataSource dataSource(
        @Value("${DATABASE_URL}") String databaseUrl,
        @Value("${DB_MAX_POOL_SIZE:10}") int maxPoolSize,
        @Value("${DB_MIN_IDLE:2}") int minIdle
    ) {
        ParsedDatabaseUrl parsed = parse(databaseUrl);
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl(parsed.jdbcUrl());
        if (parsed.username() != null) config.setUsername(parsed.username());
        if (parsed.password() != null) config.setPassword(parsed.password());
        config.setMaximumPoolSize(maxPoolSize);
        config.setMinimumIdle(minIdle);
        return new HikariDataSource(config);
    }

    static ParsedDatabaseUrl parse(String raw) {
        String value = raw.trim();
        String uriValue;
        if (value.startsWith("jdbc:postgresql://")) {
            uriValue = value.substring("jdbc:".length());
        } else if (value.startsWith("postgres://") || value.startsWith("postgresql://")) {
            uriValue = value;
        } else {
            throw new IllegalArgumentException(
                "DATABASE_URL must start with postgresql://, postgres://, or jdbc:postgresql://"
            );
        }

        URI uri = URI.create(uriValue);
        String userInfo = uri.getUserInfo();
        String username = null;
        String password = null;
        if (userInfo != null) {
            int separator = userInfo.indexOf(':');
            if (separator >= 0) {
                username = decode(userInfo.substring(0, separator));
                password = decode(userInfo.substring(separator + 1));
            } else {
                username = decode(userInfo);
            }
        }

        StringBuilder jdbcUrl = new StringBuilder("jdbc:postgresql://").append(uri.getHost());
        if (uri.getPort() != -1) jdbcUrl.append(':').append(uri.getPort());
        String path = uri.getRawPath();
        if (path != null && !path.isBlank()) jdbcUrl.append(path);
        if (uri.getRawQuery() != null) jdbcUrl.append('?').append(uri.getRawQuery());

        return new ParsedDatabaseUrl(jdbcUrl.toString(), username, password);
    }

    private static String decode(String value) {
        return URLDecoder.decode(value, StandardCharsets.UTF_8);
    }

    record ParsedDatabaseUrl(String jdbcUrl, String username, String password) {}
}
