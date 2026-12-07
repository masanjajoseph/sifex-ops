package tz.co.sifex.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class DataSourceConfigurationTest {

    @Test
    void parsesPlainPostgresUrl() {
        var parsed = DataSourceConfiguration.parse(
            "postgresql://neondb_owner:secret@example.neon.tech/neondb?sslmode=require"
        );

        assertThat(parsed.jdbcUrl())
            .isEqualTo("jdbc:postgresql://example.neon.tech/neondb?sslmode=require");
        assertThat(parsed.username()).isEqualTo("neondb_owner");
        assertThat(parsed.password()).isEqualTo("secret");
    }

    @Test
    void parsesJdbcPostgresUrlAndStripsCredentials() {
        var parsed = DataSourceConfiguration.parse(
            "jdbc:postgresql://neondb_owner:secret@example.neon.tech:5432/neondb?sslmode=require"
        );

        assertThat(parsed.jdbcUrl())
            .isEqualTo("jdbc:postgresql://example.neon.tech:5432/neondb?sslmode=require");
        assertThat(parsed.username()).isEqualTo("neondb_owner");
        assertThat(parsed.password()).isEqualTo("secret");
    }

    @Test
    void decodesUrlEncodedCredentials() {
        var parsed = DataSourceConfiguration.parse(
            "postgres://user%40tenant:p%40ss%2Fword@example.neon.tech/neondb"
        );

        assertThat(parsed.username()).isEqualTo("user@tenant");
        assertThat(parsed.password()).isEqualTo("p@ss/word");
    }

    @Test
    void rejectsUnsupportedScheme() {
        assertThatThrownBy(() -> DataSourceConfiguration.parse("mysql://user:pass@host/db"))
            .isInstanceOf(IllegalArgumentException.class);
    }
}
