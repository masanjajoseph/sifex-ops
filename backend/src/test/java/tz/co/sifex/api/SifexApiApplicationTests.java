package tz.co.sifex.api;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@SpringBootTest(properties = {
	"sifex.security.jwt-secret=test-only-jwt-secret-for-isolated-spring-test",
	// Keep the smoke test independent of a live database: the datasource and
	// JPA auto-configuration are excluded together so that the shared
	// EntityManager factory is never requested.
	"spring.autoconfigure.exclude="
		+ "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration,"
		+ "org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration,"
		+ "org.springframework.boot.data.jpa.autoconfigure.DataJpaRepositoriesAutoConfiguration,"
		+ "org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration",
	"spring.jpa.open-in-view=false"
})
class SifexApiApplicationTests {
	@MockitoBean
	NamedParameterJdbcTemplate jdbc;

	@Test
	void contextLoads() {
	}

}
