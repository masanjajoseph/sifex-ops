package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/internal/push")
public class PushController {
    private final Records store;

    public PushController(Records store) {
        this.store = store;
    }

    record Notice(UUID id, UUID notification) {}

    @PostMapping("/notice")
    public Object notice(@RequestBody Notice n) {
        return store.one(
                """
                select deep_link,title from notifications where user_id=:user and id=:id
                and archived_at is null and read_at is null
                """,
                param("user", n.id()).addValue("id", n.notification()));
    }

    record Devices(List<UUID> ids) {}

    @PostMapping("/devices")
    public Object devices(@RequestBody Devices body) {
        return store.rows(
                """
select n.id,s.* from notifications n join staff_push_subscriptions s on s.user_id=n.user_id
join users u on u.id=s.user_id where n.id in (:ids) and n.archived_at is null
and n.read_at is null and u.status='ACTIVE' and u.deleted_at is null
""",
                param("ids", body.ids()));
    }

    record Subscription(UUID id, String action, String endpoint, String auth, String p256dh) {}

    @PostMapping("/subscription")
    @Transactional
    public Object update(@RequestBody Subscription s) {
        var p =
                param("id", s.id())
                        .addValue("endpoint", s.endpoint())
                        .addValue("auth", s.auth())
                        .addValue("key", s.p256dh());
        String table = "staff_push_subscriptions where user_id=:id and endpoint=:endpoint";
        switch (s.action()) {
            case "remove" -> store.db.update("delete from " + table + " and auth=:auth", p);
            case "check" -> {
                return Map.of("enabled", !store.rows("select 1 from " + table, p).isEmpty());
            }
            case "subscribe" -> {
                store.one(
                        "select id from users where id=:id and status='ACTIVE' and deleted_at is"
                            + " null for update",
                        p);
                if (store.db.queryForObject(
                                "select count(*) from staff_push_subscriptions where user_id=:id"
                                    + " and endpoint<>:endpoint",
                                p,
                                Integer.class)
                        >= 10) return ResponseEntity.status(429).body(Map.of());
                store.db.update(
                        """
insert into staff_push_subscriptions(user_id,endpoint,auth,p256dh) values(:id,:endpoint,:auth,:key)
on conflict(endpoint) do update set user_id=:id,auth=:auth,p256dh=:key,updated_at=now()
""",
                        p);
            }
            default -> require(false);
        }
        return Map.of("ok", true);
    }
}
