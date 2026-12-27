package tz.co.sifex.api.warehouse;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2/warehouse")
public class WarehouseController {
    private final NamedParameterJdbcTemplate jdbc;
    public WarehouseController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping("/zones")
    public ResponseEntity<?> listZones(@RequestParam(required = false) String stationId, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        String resolved = stationId;
        if (resolved == null || resolved.isBlank()) {
            List<Map<String, Object>> first = jdbc.queryForList("select station_id::text as station_id from warehouse_zones where deleted_at is null order by created_at asc limit 1", new MapSqlParameterSource());
            if (first.isEmpty()) return ResponseEntity.ok(Map.of("success", true, "data", List.of()));
            resolved = String.valueOf(first.get(0).get("station_id"));
        }
        List<Map<String, Object>> zones = jdbc.queryForList("""
                select id::text as id, station_id::text as "stationId", code, name, type, capacity, is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                from warehouse_zones where station_id=:stationId::uuid and deleted_at is null order by name asc
                """, new MapSqlParameterSource("stationId", UUID.fromString(resolved)));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> z : zones) {
            List<Map<String, Object>> locs = jdbc.queryForList("""
                    select id::text as id, zone_id::text as "zoneId", code, barcode, max_weight as "maxWeight", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                    from storage_locations where zone_id=:zoneId::uuid and deleted_at is null order by code asc
                    """, new MapSqlParameterSource("zoneId", UUID.fromString(String.valueOf(z.get("id")))));
            Map<String, Object> m = new LinkedHashMap<>(z);
            m.put("locations", locs);
            out.add(m);
        }
        return ResponseEntity.ok(Map.of("success", true, "data", out));
    }

    @PostMapping("/zones")
    public ResponseEntity<?> createZone(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("warehouse.create") && !isAdmin(user)) return forbidden();
        String code = s(body.get("code")); String name = s(body.get("name"));
        if (code == null || name == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "code and name are required"));
        String stationId = s(body.get("stationId"));
        if (stationId == null || jdbc.queryForList("select id from stations where id=:station::uuid and is_active and deleted_at is null",new MapSqlParameterSource("station",stationId)).isEmpty())
            return ResponseEntity.badRequest().body(Map.of("error","Choose an active station."));
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into warehouse_zones (id, station_id, code, name, type, capacity, is_active, created_at, updated_at)
                values (:id::uuid,:stationId::uuid,:code,:name,:type,:capacity,true,now(),now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("stationId", stationId).addValue("code", code).addValue("name", name)
                .addValue("type", s(body.get("type"), "STORAGE")).addValue("capacity", i(body.get("capacity"), 0)));
        List<Map<String, Object>> rows = jdbc.queryForList("select id::text as id, station_id::text as \"stationId\", code, name, type, capacity, is_active as \"isActive\" from warehouse_zones where id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", rows.isEmpty() ? Map.of("id", id) : rows.get(0)));
    }

    @GetMapping("/locations")
    public ResponseEntity<?> listLocations(@RequestParam(required = false) String zoneId, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (zoneId == null || zoneId.isBlank()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Query parameter 'zoneId' is required"));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select id::text as id, zone_id::text as "zoneId", code, barcode, max_weight as "maxWeight", is_active as "isActive", created_at as "createdAt", updated_at as "updatedAt"
                from storage_locations where zone_id=:zoneId::uuid and deleted_at is null order by code asc
                """, new MapSqlParameterSource("zoneId", UUID.fromString(zoneId)));
        return ResponseEntity.ok(Map.of("success", true, "data", rows));
    }

    @PostMapping("/locations")
    public ResponseEntity<?> createLocation(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("warehouse.create") && !isAdmin(user)) return forbidden();
        String zoneId = s(body.get("zoneId")); String code = s(body.get("code"));
        if (zoneId == null || code == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "zoneId and code are required"));
        String id = UUID.randomUUID().toString();
        double limit = d(body.get("maxWeight"),0);
        if (!Double.isFinite(limit) || limit < 0) return ResponseEntity.badRequest().body(Map.of("error","Enter a valid shelf weight limit."));
        String barcode = s(body.get("barcode"));
        if (barcode == null) barcode = code + "-" + System.currentTimeMillis();
        jdbc.update("""
                insert into storage_locations (id, zone_id, code, barcode, max_weight, is_active, created_at, updated_at)
                values (:id::uuid,:zoneId::uuid,:code,:barcode,:maxWeight,true,now(),now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("zoneId", zoneId).addValue("code", code).addValue("barcode", barcode).addValue("maxWeight", d(body.get("maxWeight"), 0)));
        List<Map<String, Object>> rows = jdbc.queryForList("select id::text as id, zone_id::text as \"zoneId\", code, barcode, max_weight as \"maxWeight\", is_active as \"isActive\" from storage_locations where id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(id)));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", rows.isEmpty() ? Map.of("id", id) : rows.get(0)));
    }

    @GetMapping("/inventory")
    public ResponseEntity<?> listInventory(@RequestParam(defaultValue = "1") int page,
                                           @RequestParam(defaultValue = "10") int limit,
                                           @RequestParam(required = false) String stationId,
                                           @RequestParam(required = false) String status,
                                           @RequestParam(required = false) String search,
                                           Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit)); int offset = (page - 1) * limit;
        StringBuilder where = new StringBuilder(" where wi.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", offset);
        if (stationId != null && !stationId.isBlank()) { where.append(" and wi.station_id=:stationId::uuid "); params.addValue("stationId", stationId); }
        if (status != null && !status.isBlank()) { where.append(" and wi.status::text=:status "); params.addValue("status", status); }
        if (search != null && !search.isBlank()) { where.append(" and (h.house_awb_number ilike :q or m.awb_number ilike :q) "); params.addValue("q", "%" + search + "%"); }
        Integer total = jdbc.queryForObject("select count(*) from warehouse_inventory wi left join house_awbs h on h.id=wi.house_awb_id left join master_awbs m on m.id=wi.master_awb_id" + where, params, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select wi.id::text as id, wi.station_id::text as "stationId", wi.storage_location_id::text as "storageLocationId",
                       wi.house_awb_id::text as "houseAWBId", wi.master_awb_id::text as "masterAWBId", wi.status::text as status,
                       wi.quantity, wi.weight, wi.volume, wi.received_at as "receivedAt", wi.stored_at as "storedAt", wi.dispatched_at as "dispatchedAt",
                       wi.created_at as "createdAt", wi.updated_at as "updatedAt",
                       case when st.id is null then null else jsonb_build_object('id', st.id::text, 'name', st.name, 'code', st.code) end as station,
                       case when sl.id is null then null else jsonb_build_object('id', sl.id::text, 'code', sl.code, 'zoneId', sl.zone_id::text) end as "storageLocation"
                from warehouse_inventory wi
                left join stations st on st.id = wi.station_id
                left join storage_locations sl on sl.id = wi.storage_location_id
                left join house_awbs h on h.id = wi.house_awb_id
                left join master_awbs m on m.id = wi.master_awb_id
                """ + where + " order by wi.created_at desc limit :limit offset :offset", params);
        int t = total == null ? 0 : total;
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", Map.of("page", page, "limit", limit, "total", t)));
    }

    @PostMapping("/inventory")
    @org.springframework.transaction.annotation.Transactional
    public ResponseEntity<?> createInventory(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauthorized();
        if (!user.hasPermission("warehouse.create") && !isAdmin(user)) return forbidden();
        String stationId = s(body.get("stationId"));
        String operation = s(body.get("operation"));
        if (stationId == null || operation == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "stationId and operation are required"));
        String house = s(body.get("houseAWBId"));
        if (house != null) {
            var p = new MapSqlParameterSource("house",house);
            if (jdbc.queryForList("select id from house_awbs where id=:house::uuid and deleted_at is null for update",p).isEmpty())
                return ResponseEntity.badRequest().body(Map.of("error","House AWB not found."));
            if ("receive".equals(operation) && !jdbc.queryForList("select id from warehouse_inventory where house_awb_id=:house::uuid and deleted_at is null",p).isEmpty())
                return ResponseEntity.status(409).body(Map.of("error","This House AWB is already in inventory."));
        }
        String status;
        switch (operation) {
            case "receive" -> status = "RECEIVED";
            case "store" -> { return ResponseEntity.badRequest().body(Map.of("error","Assign the shipment through the warehouse shelf workflow.")); }
            case "pick" -> status = "PICKED";
            case "dispatch" -> status = "DISPATCHED";
            default -> { return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Unknown operation: " + operation)); }
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into warehouse_inventory (id, station_id, storage_location_id, house_awb_id, master_awb_id, status, quantity, weight, volume, received_at, stored_at, dispatched_at, created_at, updated_at)
                values (:id::uuid,:stationId::uuid,:locationId::uuid,:houseAwbId::uuid,:masterAwbId::uuid,cast(:status as "WarehouseStatus"),:quantity,:weight,:volume,now(),:storedAt::timestamp,:dispatchedAt::timestamp,now(),now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("stationId", stationId).addValue("locationId", s(body.get("storageLocationId")))
                        .addValue("houseAwbId", s(body.get("houseAWBId"))).addValue("masterAwbId", s(body.get("masterAWBId")))
                        .addValue("status", status).addValue("quantity", i(body.get("quantity"), 1)).addValue("weight", d(body.get("weight"), 0)).addValue("volume", d(body.get("volume"), 0))
                        .addValue("storedAt", "store".equals(operation) ? java.time.Instant.now().toString() : null)
                        .addValue("dispatchedAt", "dispatch".equals(operation) ? java.time.Instant.now().toString() : null));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                select wi.id::text as id, wi.station_id::text as "stationId", wi.storage_location_id::text as "storageLocationId", wi.house_awb_id::text as "houseAWBId", wi.master_awb_id::text as "masterAWBId",
                       wi.status::text as status, wi.quantity, wi.weight, wi.volume, wi.received_at as "receivedAt", wi.stored_at as "storedAt", wi.dispatched_at as "dispatchedAt",
                       case when st.id is null then null else jsonb_build_object('id', st.id::text, 'name', st.name, 'code', st.code) end as station,
                       case when sl.id is null then null else jsonb_build_object('id', sl.id::text, 'code', sl.code, 'zoneId', sl.zone_id::text) end as "storageLocation"
                from warehouse_inventory wi left join stations st on st.id=wi.station_id left join storage_locations sl on sl.id=wi.storage_location_id
                where wi.id=:id::uuid
                """, new MapSqlParameterSource("id", UUID.fromString(id)));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", rows.isEmpty() ? Map.of("id", id) : rows.get(0)));
    }

    private AuthenticatedUser user(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser u)) return null;
        return u;
    }
    private boolean isAdmin(AuthenticatedUser u) { return u.roles().contains("SUPER_ADMIN") || u.roles().contains("ADMIN"); }
    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized")); }
    private ResponseEntity<?> forbidden() { return ResponseEntity.status(403).body(Map.of("success", false, "error", "Forbidden")); }
    private String s(Object v) { if (v == null) return null; String t = String.valueOf(v).trim(); return t.isEmpty() ? null : t; }
    private String s(Object v, String d) { String t = s(v); return t == null ? d : t; }
    private double d(Object v, double def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
    private int i(Object v, int def) { if (v == null || String.valueOf(v).isBlank()) return def; try { return (int) Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return def; } }
}
