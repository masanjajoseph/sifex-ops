package tz.co.sifex.api.operations;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.OffsetDateTime;
import java.util.*;

/** Operational lookup and creation endpoints migrated from Next API routes. */
@RestController
public class OperationalReferenceController {
    private final NamedParameterJdbcTemplate jdbc;

    public OperationalReferenceController(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    @GetMapping("/api/v2/awb-types")
    public ResponseEntity<?> awbTypes(Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        List<Map<String, Object>> items = jdbc.queryForList("""
                select code, name, label from awb_types
                where deleted_at is null and is_active = true order by sort_order asc
                """, new MapSqlParameterSource());
        return ok(items);
    }

    @GetMapping("/api/v2/flights")
    public ResponseEntity<?> flights(@RequestParam(defaultValue = "1") int page,
                                     @RequestParam(defaultValue = "10") int limit,
                                     @RequestParam(required = false) String status,
                                     @RequestParam(required = false) String airlineId,
                                     @RequestParam(required = false) String dateFrom,
                                     @RequestParam(required = false) String dateTo,
                                     Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit));
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", (page - 1) * limit);
        StringBuilder where = new StringBuilder(" where f.deleted_at is null ");
        if (str(status) != null) { where.append(" and f.status = :status "); p.addValue("status", status); }
        if (str(airlineId) != null) { where.append(" and f.airline_id = :airlineId "); p.addValue("airlineId", airlineId); }
        if (str(dateFrom) != null) { where.append(" and f.departure_time >= cast(:dateFrom as timestamptz) "); p.addValue("dateFrom", dateFrom); }
        if (str(dateTo) != null) { where.append(" and f.departure_time <= cast(:dateTo as timestamptz) "); p.addValue("dateTo", dateTo); }
        Integer total = jdbc.queryForObject("select count(*) from flights f" + where, p, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select f.id::text as id, f.airline_id as "airlineId", f.flight_number as "flightNumber", f.aircraft_type as "aircraftType",
                       f.origin_station_id::text as "originStationId", f.destination_station_id::text as "destinationStationId",
                       f.departure_time as "departureTime", f.arrival_time as "arrivalTime", f.total_capacity as "totalCapacity",
                       f.available_capacity as "availableCapacity", f.status, f.created_at as "createdAt", f.updated_at as "updatedAt",
                       jsonb_build_object('id', os.id::text, 'code', os.code, 'name', os.name) as "originStation",
                       jsonb_build_object('id', ds.id::text, 'code', ds.code, 'name', ds.name) as "destinationStation"
                from flights f join stations os on os.id = f.origin_station_id join stations ds on ds.id = f.destination_station_id
                """ + where + " order by f.departure_time asc limit :limit offset :offset", p);
        return ok(items, Map.of("page", page, "limit", limit, "total", total == null ? 0 : total));
    }

    @PostMapping("/api/v2/flights")
    public ResponseEntity<?> createFlight(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser actor = principal(authentication);
        if (actor == null) return unauthorized();
        if (!actor.hasPermission("flights.create") && !actor.hasPermission("flights.schedule") && !actor.hasPermission("cargo:flight:create")) return forbidden();
        for (String field : List.of("airlineId", "flightNumber", "originStationId", "destinationStationId", "departureTime", "arrivalTime"))
            if (str(body.get(field)) == null) return bad(field + " is required");
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into flights (id, airline_id, flight_number, aircraft_type, origin_station_id, destination_station_id, departure_time,
                  arrival_time, total_capacity, available_capacity, status, created_at, updated_at)
                values (:id::uuid, :airlineId, :flightNumber, :aircraftType, :origin::uuid, :destination::uuid,
                  cast(:departure as timestamptz), cast(:arrival as timestamptz), :totalCapacity, :availableCapacity, :status, now(), now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("airlineId", str(body.get("airlineId")))
                .addValue("flightNumber", str(body.get("flightNumber"))).addValue("aircraftType", str(body.get("aircraftType")))
                .addValue("origin", str(body.get("originStationId"))).addValue("destination", str(body.get("destinationStationId")))
                .addValue("departure", str(body.get("departureTime"))).addValue("arrival", str(body.get("arrivalTime")))
                .addValue("totalCapacity", number(body.get("totalCapacity"))).addValue("availableCapacity", body.containsKey("availableCapacity") ? number(body.get("availableCapacity")) : number(body.get("totalCapacity")))
                .addValue("status", strOr(body.get("status"), "SCHEDULED")));
        List<Map<String, Object>> created = jdbc.queryForList("select id::text as id, flight_number as \"flightNumber\", status from flights where id = :id::uuid", new MapSqlParameterSource("id", id));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", created.get(0)));
    }

    @GetMapping("/api/v2/riders")
    public ResponseEntity<?> riders(@RequestParam(name="page", defaultValue = "1") int page, @RequestParam(name="limit", defaultValue = "50") int limit,
                                    @RequestParam(name="isActive", required = false) String isActive, Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit));
        StringBuilder where = new StringBuilder(" where r.deleted_at is null ");
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", (page - 1) * limit);
        if (isActive != null) { where.append(" and r.is_active = :active "); p.addValue("active", Boolean.parseBoolean(isActive)); }
        Integer total = jdbc.queryForObject("select count(*) from riders r" + where, p, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select r.id::text as id, r.user_id::text as "userId", r."vehicleType" as "vehicleType", r.vehicle_reg as "vehicleReg",
                       r.phone, r.is_active as "isActive", r.created_at as "createdAt", r.updated_at as "updatedAt",
                       u.first_name, u.last_name, u.email, u.phone as user_phone, u.avatar
                from riders r join users u on u.id = r.user_id
                """ + where + " order by r.created_at desc limit :limit offset :offset", p);
        for (Map<String,Object> item : items) {
            Map<String,Object> profile = new LinkedHashMap<>();
            profile.put("id", item.get("userId"));
            profile.put("firstName", item.remove("first_name"));
            profile.put("lastName", item.remove("last_name"));
            profile.put("email", item.remove("email"));
            profile.put("phone", item.remove("user_phone"));
            profile.put("avatar", item.remove("avatar"));
            item.put("user",profile);
        }
        return ok(items, Map.of("page", page, "limit", limit, "total", total == null ? 0 : total));
    }

    @PostMapping("/api/v2/riders")
    public ResponseEntity<?> createRider(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser actor = principal(authentication);
        if (actor == null) return unauthorized();
        if (!actor.hasPermission("delivery.assign")) return forbidden();
        String userId = str(body.get("userId"));
        if (userId == null) return bad("userId is required");
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into riders (id, user_id, "vehicleType", vehicle_reg, phone, is_active, created_at, updated_at)
                values (:id::uuid, :userId::uuid, :vehicleType, :vehicleReg, :phone, :isActive, now(), now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("userId", userId)
                .addValue("vehicleType", strOr(body.get("vehicleType"), "BIKE")).addValue("vehicleReg", str(body.get("vehicleReg")))
                .addValue("phone", str(body.get("phone"))).addValue("isActive", !Boolean.FALSE.equals(body.get("isActive"))));
        List<Map<String, Object>> created = jdbc.queryForList("select id::text as id, user_id::text as \"userId\", \"vehicleType\" as \"vehicleType\", vehicle_reg as \"vehicleReg\", phone, is_active as \"isActive\" from riders where id=:id::uuid", new MapSqlParameterSource("id", id));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", created.get(0)));
    }

    @GetMapping("/api/v2/parcels")
    public ResponseEntity<?> parcels(@RequestParam(required = false) String houseAWBId, @RequestParam(required = false) String barcode,
                                     @RequestParam(required = false) String trackingNumber, @RequestParam(required = false) String search,
                                     Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        StringBuilder where = new StringBuilder(" where 1=1 ");
        MapSqlParameterSource p = new MapSqlParameterSource();
        if (str(houseAWBId) != null) { where.append(" and p.house_awb_id = :hawb::uuid "); p.addValue("hawb", houseAWBId); }
        if (str(barcode) != null) { where.append(" and p.barcode = :barcode "); p.addValue("barcode", barcode); }
        if (str(trackingNumber) != null) { where.append(" and p.parcel_tracking_number = :tracking "); p.addValue("tracking", trackingNumber); }
        if (str(search) != null) { where.append(" and (p.barcode ilike :search or p.parcel_tracking_number ilike :search) "); p.addValue("search", "%" + search + "%"); }
        List<Map<String, Object>> items = jdbc.queryForList("""
                select p.id::text as id, p.house_awb_id::text as "houseAWBId", p.parcel_tracking_number as "parcelTrackingNumber", p.barcode,
                       p.qr_code as "qrCode", p.serial_number as "serialNumber", p.description, p.quantity, p.actual_weight as "actualWeight",
                       p.volumetric_weight as "volumetricWeight", p.length, p.width, p.height, p.volume, p.value, p.hs_code as "hsCode",
                       p.package_type as "packageType", p.condition, p.warehouse_location_id::text as "warehouseLocationId",
                       p.created_at as "createdAt", p.updated_at as "updatedAt",
                       case when wl.id is null then null else jsonb_build_object('id', wl.id::text, 'warehouse', wl.warehouse, 'zone', wl.zone, 'rack', wl.rack, 'shelf', wl.shelf, 'bay', wl.bay, 'bin', wl.bin, 'floor', wl.floor) end as "warehouseLocation",
                       jsonb_build_object('id', h.id::text, 'houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number,
                         'masterAWB', case when m.id is null then null else jsonb_build_object('id', m.id::text, 'awbNumber', m.awb_number) end) as "houseAWB"
                from parcels p join house_awbs h on h.id = p.house_awb_id left join master_awbs m on m.id = h.master_awb_id
                left join warehouse_locations wl on wl.id = p.warehouse_location_id
                """ + where + " order by p.created_at desc", p);
        return ok(items);
    }

    @PostMapping("/api/v2/parcels")
    @Transactional
    public ResponseEntity<?> createParcel(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        String houseAwbId = str(body.get("houseAWBId"));
        String tracking = str(body.get("parcelTrackingNumber"));
        String barcode = str(body.get("barcode"));
        if (houseAwbId == null || tracking == null || barcode == null) return bad("houseAWBId, parcelTrackingNumber, and barcode are required");
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into parcels (id, house_awb_id, parcel_tracking_number, barcode, qr_code, serial_number, description, quantity,
                  actual_weight, volumetric_weight, length, width, height, volume, value, hs_code, package_type, condition, warehouse_location_id, created_at, updated_at)
                values (:id::uuid, :hawb::uuid, :tracking, :barcode, :qr, :serial, :description, :quantity, :actualWeight, :volumetricWeight,
                  :length, :width, :height, :volume, :value, :hsCode, :packageType, :condition, :location::uuid, now(), now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("hawb", houseAwbId).addValue("tracking", tracking).addValue("barcode", barcode)
                .addValue("qr", str(body.get("qrCode"))).addValue("serial", str(body.get("serialNumber"))).addValue("description", strOr(body.get("description"), ""))
                .addValue("quantity", integer(body.get("quantity"), 1)).addValue("actualWeight", number(body.get("actualWeight"))).addValue("volumetricWeight", number(body.get("volumetricWeight")))
                .addValue("length", number(body.get("length"))).addValue("width", number(body.get("width"))).addValue("height", number(body.get("height")))
                .addValue("volume", number(body.get("volume"))).addValue("value", number(body.get("value"))).addValue("hsCode", strOr(body.get("hsCode"), ""))
                .addValue("packageType", strOr(body.get("packageType"), "BOX")).addValue("condition", strOr(body.get("condition"), "GOOD")).addValue("location", str(body.get("warehouseLocationId"))));
        recalcTotals(houseAwbId);
        List<Map<String, Object>> created = jdbc.queryForList("select id::text as id, house_awb_id::text as \"houseAWBId\", parcel_tracking_number as \"parcelTrackingNumber\", barcode from parcels where id=:id::uuid", new MapSqlParameterSource("id", id));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", created.get(0)));
    }

    private void recalcTotals(String hawbId) {
        List<Map<String, Object>> h = jdbc.queryForList("select master_awb_id::text as \"masterAwbId\" from house_awbs where id=:id::uuid", new MapSqlParameterSource("id", hawbId));
        jdbc.update("update house_awbs set pieces=coalesce((select sum(quantity) from parcels where house_awb_id=:id::uuid),0), " +
                "weight=coalesce((select sum(actual_weight) from parcels where house_awb_id=:id::uuid),0), updated_at=now() where id=:id::uuid",
                new MapSqlParameterSource("id", hawbId));
        if (!h.isEmpty() && h.get(0).get("masterAwbId") != null) {
            String mawbId = String.valueOf(h.get(0).get("masterAwbId"));
            jdbc.update("update master_awbs set awb_pieces=coalesce((select sum(pieces) from house_awbs where master_awb_id=:id::uuid and deleted_at is null),0), " +
                    "awb_weight=coalesce((select sum(weight) from house_awbs where master_awb_id=:id::uuid and deleted_at is null),0), updated_at=now() where id=:id::uuid",
                    new MapSqlParameterSource("id", mawbId));
        }
    }

    @GetMapping("/api/v2/quotes")
    public ResponseEntity<?> quotes(@RequestParam(defaultValue = "1") int page, @RequestParam(defaultValue = "10") int limit,
                                    @RequestParam(required = false) String status, @RequestParam(required = false) String customerId,
                                    Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        page = Math.max(1, page); limit = Math.min(100, Math.max(1, limit));
        StringBuilder where = new StringBuilder(" where q.deleted_at is null ");
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", (page - 1) * limit);
        if (str(status) != null) { where.append(" and q.status = :status "); p.addValue("status", status); }
        if (str(customerId) != null) { where.append(" and q.customer_id = :customerId::uuid "); p.addValue("customerId", customerId); }
        Integer total = jdbc.queryForObject("select count(*) from quotation_requests q" + where, p, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select q.id::text as id, q.customer_id::text as "customerId", q.quote_number as "quoteNumber", q.status,
                       q.shipment_type::text as "shipmentType", q.description, q.pieces, q.weight, q.volume,
                       q.chargeable_weight as "chargeableWeight", q.origin_station_id::text as "originStationId",
                       q.destination_station_id::text as "destinationStationId", q.freight_cost as "freightCost",
                       q.transport_cost as "transportCost", q.warehouse_cost as "warehouseCost", q.customs_cost as "customsCost",
                       q.consolidation_cost as "consolidationCost", q.total_amount as "totalAmount", q.currency,
                       q.valid_until as "validUntil", q.created_at as "createdAt", q.updated_at as "updatedAt",
                       jsonb_build_object('id', c.id::text, 'name', c.name, 'code', c.code, 'email', c.email, 'phone', c.phone) as customer
                from quotation_requests q join customers c on c.id = q.customer_id
                """ + where + " order by q.created_at desc limit :limit offset :offset", p);
        int t = total == null ? 0 : total;
        return ok(items, Map.of("page", page, "limit", limit, "total", t, "totalPages", (int) Math.ceil(t / (double) limit)));
    }

    @PostMapping("/api/v2/quotes")
    public ResponseEntity<?> createQuote(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        String customerId = str(body.get("customerId"));
        if (customerId == null) return bad("customerId is required");
        String id = UUID.randomUUID().toString();
        String quoteNumber = "Q-" + (10000 + new Random().nextInt(90000));
        // A collision is exceptionally unlikely, but preserve the unique-number invariant.
        while (Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from quotation_requests where quote_number=:number)", new MapSqlParameterSource("number", quoteNumber), Boolean.class))) {
            quoteNumber = "Q-" + (10000 + new Random().nextInt(90000));
        }
        jdbc.update("""
                insert into quotation_requests (id, customer_id, quote_number, status, shipment_type, description, pieces, weight, volume,
                  chargeable_weight, origin_station_id, destination_station_id, freight_cost, transport_cost, warehouse_cost, customs_cost,
                  consolidation_cost, total_amount, currency, valid_until, created_at, updated_at)
                values (:id::uuid, :customerId::uuid, :quoteNumber, 'DRAFT', cast(:shipmentType as "ShipmentType"), :description,
                  :pieces, :weight, :volume, :chargeableWeight, :origin::uuid, :destination::uuid, :freightCost, :transportCost,
                  :warehouseCost, :customsCost, :consolidationCost, :totalAmount, :currency, cast(:validUntil as timestamptz), now(), now())
                """, new MapSqlParameterSource().addValue("id", id).addValue("customerId", customerId).addValue("quoteNumber", quoteNumber)
                .addValue("shipmentType", str(body.get("shipmentType"))).addValue("description", str(body.get("description")))
                .addValue("pieces", integer(body.get("pieces"), 0)).addValue("weight", number(body.get("weight"))).addValue("volume", number(body.get("volume")))
                .addValue("chargeableWeight", number(body.get("chargeableWeight"))).addValue("origin", str(body.get("originStationId")))
                .addValue("destination", str(body.get("destinationStationId"))).addValue("freightCost", number(body.get("freightCost")))
                .addValue("transportCost", number(body.get("transportCost"))).addValue("warehouseCost", number(body.get("warehouseCost")))
                .addValue("customsCost", number(body.get("customsCost"))).addValue("consolidationCost", number(body.get("consolidationCost")))
                .addValue("totalAmount", number(body.get("totalAmount"))).addValue("currency", strOr(body.get("currency"), "USD"))
                .addValue("validUntil", str(body.get("validUntil"))));
        List<Map<String, Object>> result = jdbc.queryForList("select id::text as id, quote_number as \"quoteNumber\", status, customer_id::text as \"customerId\" from quotation_requests where id=:id::uuid", new MapSqlParameterSource("id", id));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", result.get(0)));
    }

    private AuthenticatedUser principal(Authentication a) { return a != null && a.getPrincipal() instanceof AuthenticatedUser u ? u : null; }
    private ResponseEntity<?> ok(Object data) { return ResponseEntity.ok(Map.of("success", true, "data", data)); }
    private ResponseEntity<?> ok(Object data, Map<String, Object> meta) { return ResponseEntity.ok(Map.of("success", true, "data", data, "meta", meta)); }
    private ResponseEntity<?> unauthorized() { return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized")); }
    private ResponseEntity<?> forbidden() { return ResponseEntity.status(403).body(Map.of("success", false, "error", "Forbidden")); }
    private ResponseEntity<?> bad(String error) { return ResponseEntity.badRequest().body(Map.of("success", false, "error", error)); }
    private static String str(Object v) { if (v == null) return null; String s=String.valueOf(v).trim(); return s.isEmpty()?null:s; }
    private static String strOr(Object v, String d) { String s=str(v); return s == null ? d : s; }
    private static double number(Object v) { try { return v == null ? 0d : Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return 0d; } }
    private static int integer(Object v, int d) { try { return v == null ? d : (int) Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return d; } }
}
