package tz.co.sifex.api.shipment;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.transaction.annotation.Transactional;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;

@RestController
@RequestMapping("/api/v2/house-awbs")
public class HouseAwbController {
    private final NamedParameterJdbcTemplate jdbc;

    public HouseAwbController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private Object json(Object value) {
        if (value == null) return null;
        try {
            if ("org.postgresql.util.PGobject".equals(value.getClass().getName())) {
                Object v = value.getClass().getMethod("getValue").invoke(value);
                if (v == null) return null;
                String str = String.valueOf(v);
                if (str.isBlank()) return null;
                return parseJsonString(str);
            }
        } catch (Exception ignored) {}
        if (value instanceof String str) {
            String t = str.trim();
            if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) return parseJsonString(str);
        }
        return value;
    }
    private Object parseJsonString(String v) {
        try {
            Class<?> omClass = Class.forName("tools.jackson.databind.ObjectMapper");
            Object om = omClass.getDeclaredConstructor().newInstance();
            return omClass.getMethod("readValue", String.class, Class.class).invoke(om, v, Object.class);
        } catch (Exception e) {
            try {
                Class<?> omClass = Class.forName("com.fasterxml.jackson.databind.ObjectMapper");
                Object om = omClass.getDeclaredConstructor().newInstance();
                return omClass.getMethod("readValue", String.class, Class.class).invoke(om, v, Object.class);
            } catch (Exception e2) { return v; }
        }
    }
    private void normalizeJson(Map<String, Object> row, String... keys) {
        if (row == null) return;
        for (String key : keys) { if (row.containsKey(key)) row.put(key, json(row.get(key))); }
    }
    private void normalizeHouseAwb(Map<String, Object> row) {
        normalizeJson(row, "shipper", "receiver", "masterAWB", "billingRecords", "parcels");
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> items = jdbc.queryForList("""
                select h.id::text as id, h.master_awb_id::text as "masterAWBId", h.house_awb_number as "houseAWBNumber", h.tracking_number as "trackingNumber",
                       to_char(h.received_at, 'YYYY-MM-DD') as "receivedAt",
                       to_char(h.expected_arrival_date, 'YYYY-MM-DD') as "expectedArrivalDate",
                       h.order_number as "orderNumber", h.shipper_id::text as "shipperId", h.receiver_id::text as "receiverId",
                       h.description, h.pieces, h.weight, h.volume, h.chargeable_weight as "chargeableWeight", h.volume_weight as "volumeWeight",
                       h.length, h.width, h.height, h.freight, h.freight_rate as "freightRate", h.insurance, h.currency,
                       h.customs_value as "customsValue", h.payment_mode::text as "paymentMode", h.shipment_type::text as "shipmentType",
                       h.cargo_status::text as "cargoStatus", h.workflow_stage::text as "workflowStage", h.workflow_status as "workflowStatus",
                       h.warehouse_status::text as "warehouseStatus", h.billing_status::text as "billingStatus",
                       h.hs_code as "hsCode", h.origin_country as "originCountry", h.destination_country as "destinationCountry",
                       h.created_at as "createdAt", h.updated_at as "updatedAt",
                       coalesce((select jsonb_agg(jsonb_build_object('id', p.id::text, 'barcode', p.barcode,
                           'description', p.description, 'quantity', p.quantity, 'actualWeight', p.actual_weight,
                           'parcelTrackingNumber', p.parcel_tracking_number, 'length', p.length, 'width', p.width, 'height', p.height)
                           order by p.created_at) from parcels p where p.house_awb_id=h.id), '[]'::jsonb) as "parcels",
                       jsonb_build_object('id', s.id::text, 'name', s.name, 'phone', s.phone, 'email', s.email, 'address', s.address, 'city', s.city, 'country', s.country) as "shipper",
                       jsonb_build_object('id', r.id::text, 'name', r.name, 'phone', r.phone, 'email', r.email, 'address', r.address, 'city', r.city, 'country', r.country) as "receiver",
                       case when m.id is null then null else jsonb_build_object('id', m.id::text, 'awbNumber', m.awb_number, 'cargoStatus', m.cargo_status::text, 'workflowStatus', m.workflow_status, 'workflowStage', m.workflow_stage::text,
                           'originStation', jsonb_build_object('code', os.code, 'name', os.name),
                           'destinationStation', jsonb_build_object('code', ds.code, 'name', ds.name)) end as "masterAWB"
                from house_awbs h
                left join customers s on s.id = h.shipper_id
                left join customers r on r.id = h.receiver_id
                left join master_awbs m on m.id = h.master_awb_id
                left join stations os on os.id = m.origin_station_id
                left join stations ds on ds.id = m.destination_station_id
                where h.id = :id::uuid and h.deleted_at is null
                """, new MapSqlParameterSource("id", UUID.fromString(id)));
        if (items.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "House AWB not found"));
        Map<String, Object> row = new LinkedHashMap<>(items.get(0)); normalizeHouseAwb(row); return ResponseEntity.ok(Map.of("success", true, "data", row));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        if (!(body.get("shipmentType") instanceof String shipmentType) || shipmentType.isBlank() ||
                !Boolean.TRUE.equals(jdbc.queryForObject("""
                    select exists(select 1 from awb_types
                      where code = :code and is_active and deleted_at is null
                      and code = any(enum_range(null::"ShipmentType")::text[]))
                    """, new MapSqlParameterSource("code", shipmentType), Boolean.class))) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Select an active AWB Type."));
        }
        LocalDate received;
        LocalDate expected;
        try {
            received = LocalDate.parse(String.valueOf(body.get("dateReceived")));
            expected = LocalDate.parse(String.valueOf(body.get("expectedArrivalDate")));
        } catch (DateTimeParseException invalid) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Select both Date Received and Expected Arrival Date."));
        }
        if (received.getYear() < 1 || expected.getYear() > 9999 || expected.isBefore(received)) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Expected arrival cannot be before receipt."));
        }
        Map<String, Object> prefixes = getPrefixes();
        String houseAWBNumber = asString(body.get("houseAWBNumber"));
        if (houseAWBNumber == null) houseAWBNumber = nextHawbNumber(String.valueOf(prefixes.get("hawbPrefix")));
        String trackingNumber = asString(body.get("trackingNumber"));
        if (trackingNumber == null) {
            // Keep the date because the sequence starts over each day.
            String suffix = houseAWBNumber.replaceFirst("^.*-([0-9]{8}-[0-9]+)$", "$1");
            trackingNumber = prefixes.get("trackingPrefix") + "-HAWB-" + suffix;
        }
        String id = UUID.randomUUID().toString();
        String masterAWBId = asString(body.get("masterAWBId"));
        jdbc.update("""
                insert into house_awbs (received_at, expected_arrival_date, id, master_awb_id, house_awb_number, tracking_number, order_number, shipper_id, receiver_id, description,
                  pieces, weight, volume, chargeable_weight, volume_weight, length, width, height, freight, freight_rate, insurance,
                  currency, customs_value, payment_mode, shipment_type, hs_code, origin_country, destination_country,
                  cargo_status, workflow_stage, workflow_status, warehouse_status, billing_status, created_by_id, created_at, updated_at)
                values (:received,:expected,:id::uuid,:mawb::uuid,:hawb,:trk,:order,:shipper::uuid,:receiver::uuid,:desc,
                  :pieces,:weight,:volume,:chargeable,:volWeight,:length,:width,:height,:freight,:freightRate,:insurance,
                  :currency,:customsValue,cast(:paymentMode as "PaymentMode"),cast(:shipmentType as "ShipmentType"),:hs,:originCountry,:destCountry,
                  cast('INITIATED' as "CargoStatus"),cast('EXPORT' as "WorkflowStage"),'DRAFT',cast('RECEIVED' as "WarehouseStatus"),cast('NOT_BILLED' as "BillingStatus"),:createdBy::uuid,now(),now())
                """, new MapSqlParameterSource()
                .addValue("received", received).addValue("expected", expected)
                .addValue("id", id).addValue("mawb", masterAWBId).addValue("hawb", houseAWBNumber).addValue("trk", trackingNumber).addValue("order", asString(body.get("orderNumber")))
                .addValue("shipper", asString(body.get("shipperId"))).addValue("receiver", asString(body.get("receiverId"))).addValue("desc", asString(body.get("description")))
                .addValue("pieces", asInt(body.get("pieces"))).addValue("weight", asDouble(body.get("weight"))).addValue("volume", asDouble(body.get("volume")))
                .addValue("chargeable", asDouble(body.get("chargeableWeight"))).addValue("volWeight", asDouble(body.get("volumeWeight")))
                .addValue("length", asDouble(body.get("length"))).addValue("width", asDouble(body.get("width"))).addValue("height", asDouble(body.get("height")))
                .addValue("freight", asDouble(body.get("freight"))).addValue("freightRate", asDouble(body.get("freightRate"))).addValue("insurance", asDouble(body.get("insurance")))
                .addValue("currency", asStringOrDefault(body.get("currency"), "USD")).addValue("customsValue", asDouble(body.get("customsValue")))
                .addValue("paymentMode", asStringOrDefault(body.get("paymentMode"), "PP")).addValue("shipmentType", shipmentType)
                .addValue("hs", asStringOrDefault(body.get("hsCode"), "")).addValue("originCountry", asStringOrDefault(body.get("originCountry"), "")).addValue("destCountry", asStringOrDefault(body.get("destinationCountry"), ""))
                .addValue("createdBy", user.userId()));
        if (masterAWBId != null) recalcMasterTotals(masterAWBId);
        return getById(id, authentication);
    }

    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> existing = jdbc.queryForList("select id::text as id, master_awb_id::text as master_awb_id from house_awbs where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (existing.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "House AWB not found"));

        Map<String, String> allowed = new LinkedHashMap<>();
        allowed.put("description","description"); allowed.put("pieces","pieces"); allowed.put("weight","weight"); allowed.put("volume","volume");
        allowed.put("chargeableWeight","chargeable_weight"); allowed.put("volumeWeight","volume_weight"); allowed.put("length","length"); allowed.put("width","width");
        allowed.put("height","height"); allowed.put("freight","freight"); allowed.put("freightRate","freight_rate"); allowed.put("insurance","insurance");
        allowed.put("hsCode","hs_code"); allowed.put("originCountry","origin_country"); allowed.put("destinationCountry","destination_country");
        allowed.put("paymentMode","payment_mode"); allowed.put("shipmentType","shipment_type"); allowed.put("currency","currency"); allowed.put("customsValue","customs_value");
        allowed.put("shipperId","shipper_id"); allowed.put("receiverId","receiver_id");

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", UUID.fromString(id));
        for (var e : allowed.entrySet()) {
            if (!body.containsKey(e.getKey())) continue;
            String col = e.getValue();
            String p = e.getKey();
            Object v = body.get(e.getKey());
            if ("shipperId".equals(p) || "receiverId".equals(p)) {
                sets.add(col + " = :" + p + "::uuid");
                params.addValue(p, asString(v));
            } else if ("paymentMode".equals(p)) {
                sets.add(col + " = cast(:" + p + " as \"PaymentMode\")");
                params.addValue(p, asString(v));
            } else if ("shipmentType".equals(p)) {
                sets.add(col + " = cast(:" + p + " as \"ShipmentType\")");
                params.addValue(p, asString(v));
            } else if (List.of("pieces").contains(p)) {
                sets.add(col + " = :" + p);
                params.addValue(p, asInt(v));
            } else if (List.of("weight","volume","chargeableWeight","volumeWeight","length","width","height","freight","freightRate","insurance","customsValue").contains(p)) {
                sets.add(col + " = :" + p);
                params.addValue(p, asDouble(v));
            } else {
                sets.add(col + " = :" + p);
                params.addValue(p, v == null ? null : String.valueOf(v));
            }
        }
        if (sets.isEmpty()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "No valid fields to update"));
        sets.add("updated_at = now()");
        jdbc.update("update house_awbs set " + String.join(", ", sets) + " where id = :id::uuid", params);

        String masterAwbId = asString(existing.get(0).get("master_awb_id"));
        if (masterAwbId != null && (body.containsKey("pieces") || body.containsKey("weight"))) recalcMasterTotals(masterAwbId);
        return getById(id, authentication);
    }

    @PostMapping("/{id}/ready-for-delivery")
    public ResponseEntity<?> readyForDelivery(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> existing = jdbc.queryForList("select id from house_awbs where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (existing.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "House AWB not found"));
        return ResponseEntity.status(409).body(Map.of("success", false, "error", "Ready-for-delivery is managed by payment confirmation. Confirm the billing record through the Workflow Engine."));
    }

    @PostMapping("/{id}/transfer")
    @Transactional
    public ResponseEntity<?> transfer(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        String destinationStationId = asString(body.get("destinationStationId"));
        if (destinationStationId == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "destinationStationId is required"));

        List<Map<String, Object>> hawbs = jdbc.queryForList("""
                select h.id::text as id, h.master_awb_id::text as master_awb_id, h.weight, h.volume_weight, h.pieces, h.cargo_status::text as cargo_status, h.currency,
                       m.origin_station_id::text as origin_station_id, m.airline_id, m.flight_number, m.departure_time, m.arrival_time, m.sender_name, m.sender_address,
                       m.payment_mode::text as payment_mode, m.currency as mawb_currency
                from house_awbs h left join master_awbs m on m.id = h.master_awb_id
                where h.id=:id::uuid and h.deleted_at is null
                """, new MapSqlParameterSource("id", UUID.fromString(id)));
        if (hawbs.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "House AWB not found"));
        Map<String, Object> hawb = hawbs.get(0);
        String srcMawbId = asString(hawb.get("master_awb_id"));
        if (srcMawbId == null) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "House AWB is not linked to any Master AWB"));

        List<Map<String, Object>> stations = jdbc.queryForList("select id::text as id, code, name from stations where id=:id::uuid", new MapSqlParameterSource("id", UUID.fromString(destinationStationId)));
        if (stations.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Destination station not found"));
        Map<String, Object> destStation = stations.get(0);
        String stationCode = String.valueOf(destStation.get("code"));
        String stationName = String.valueOf(destStation.get("name")).toUpperCase().replaceAll("\\s+", "_");
        String newShipmentType = "HKG".equals(stationCode) ? "HKG_HONGKONG" : (stationCode + "_" + stationName);

        List<Map<String, Object>> rates = jdbc.queryForList("""
                select rate_per_kg, currency from freight_rates
                where shipment_type = cast(:st as "ShipmentType") and is_active = true and deleted_at is null
                order by created_at desc limit 1
                """, new MapSqlParameterSource("st", newShipmentType));
        double ratePerKg = rates.isEmpty() ? 0d : asDouble(rates.get(0).get("rate_per_kg"));
        String rateCurrency = rates.isEmpty() ? asString(hawb.get("currency")) : asString(rates.get(0).get("currency"));
        if (rateCurrency == null) rateCurrency = asString(hawb.get("mawb_currency"));
        double newChargeableWeight = Math.max(asDouble(hawb.get("weight")), asDouble(hawb.get("volume_weight")));
        double newFreight = ratePerKg * newChargeableWeight;

        MapSqlParameterSource findDest = new MapSqlParameterSource()
                .addValue("destinationStationId", UUID.fromString(destinationStationId))
                .addValue("originStationId", UUID.fromString(String.valueOf(hawb.get("origin_station_id"))))
                .addValue("airlineId", hawb.get("airline_id"))
                .addValue("flightNumber", hawb.get("flight_number"))
                .addValue("departureTime", hawb.get("departure_time"));
        List<Map<String, Object>> destMawbs = jdbc.queryForList("""
                select id::text as id from master_awbs
                where destination_station_id=:destinationStationId::uuid and origin_station_id=:originStationId::uuid
                  and airline_id=:airlineId and flight_number=:flightNumber and departure_time=:departureTime
                  and deleted_at is null and cargo_status::text in ('INITIATED','ACCEPTED','RCS')
                order by created_at desc limit 1
                """, findDest);

        String destMawbId;
        if (destMawbs.isEmpty()) {
            destMawbId = UUID.randomUUID().toString();
            String awbNumber = asString(body.get("awbNumber"));
            if (awbNumber == null) awbNumber = "MAWB-HKG-" + System.currentTimeMillis();
            jdbc.update("""
                    insert into master_awbs (id, awb_number, tracking_number, origin_station_id, destination_station_id, airline_id, flight_number, departure_time, arrival_time,
                      sender_name, sender_address, receiver_name, receiver_address, shipment_type, payment_mode, currency, customs_value, awb_pieces, awb_weight,
                      cargo_status, workflow_stage, workflow_status, warehouse_status, billing_status, created_by_id, created_at, updated_at)
                    values (:id::uuid,:awb,:trk,:origin::uuid,:dest::uuid,:airline,:flight,:dep,:arr,
                      :sName,:sAddr,'Hong Kong Transfer','',cast(:shipmentType as "ShipmentType"),cast(:paymentMode as "PaymentMode"),:currency,0,0,0,
                      cast('ACCEPTED' as "CargoStatus"),cast('EXPORT' as "WorkflowStage"),'ACCEPTED',cast('RECEIVED' as "WarehouseStatus"),cast('NOT_BILLED' as "BillingStatus"),:createdBy::uuid,now(),now())
                    """, new MapSqlParameterSource()
                    .addValue("id", destMawbId).addValue("awb", awbNumber).addValue("trk", "TRK-HKG-" + System.currentTimeMillis())
                    .addValue("origin", String.valueOf(hawb.get("origin_station_id"))).addValue("dest", destinationStationId)
                    .addValue("airline", hawb.get("airline_id")).addValue("flight", hawb.get("flight_number"))
                    .addValue("dep", hawb.get("departure_time")).addValue("arr", hawb.get("arrival_time"))
                    .addValue("sName", asStringOrEmpty(hawb.get("sender_name"))).addValue("sAddr", asStringOrEmpty(hawb.get("sender_address")))
                    .addValue("shipmentType", newShipmentType).addValue("paymentMode", asStringOrDefault(hawb.get("payment_mode"), "PP"))
                    .addValue("currency", asStringOrDefault(rateCurrency, "USD")).addValue("createdBy", user.userId()));
        } else {
            destMawbId = String.valueOf(destMawbs.get(0).get("id"));
        }

        jdbc.update("""
                update house_awbs set master_awb_id=:mawb::uuid, shipment_type=cast(:shipmentType as "ShipmentType"),
                  freight_rate=:rate, freight=:freight, chargeable_weight=:cw, currency=:currency, updated_at=now()
                where id=:id::uuid
                """, new MapSqlParameterSource().addValue("id", id).addValue("mawb", destMawbId).addValue("shipmentType", newShipmentType)
                .addValue("rate", ratePerKg).addValue("freight", newFreight).addValue("cw", newChargeableWeight).addValue("currency", asStringOrDefault(rateCurrency, "USD")));

        recalcMasterTotals(srcMawbId);
        recalcMasterTotals(destMawbId);

        jdbc.update("""
                insert into tracking_events (id, entity_type, entity_id, event_type, status, title, user_id, created_at)
                values (:id::uuid, 'HouseAWB', :entityId::uuid, 'TRANSFERRED', :status, :title, :userId::uuid, now())
                """, new MapSqlParameterSource().addValue("id", UUID.randomUUID().toString()).addValue("entityId", id)
                .addValue("status", asStringOrDefault(hawb.get("cargo_status"), "INITIATED"))
                .addValue("title", "Transferred to " + stationCode).addValue("userId", user.userId()));

        return ResponseEntity.ok(Map.of("success", true, "data", Map.of("sourceMasterAwbId", srcMawbId, "destinationMasterAwbId", destMawbId)));
    }

    private void recalcMasterTotals(String masterAWBId) {
        jdbc.update("""
                update master_awbs set
                  awb_pieces = coalesce((select sum(pieces) from house_awbs where master_awb_id = :id::uuid and deleted_at is null),0),
                  awb_weight = coalesce((select sum(weight) from house_awbs where master_awb_id = :id::uuid and deleted_at is null),0),
                  updated_at = now()
                where id = :id::uuid
                """, new MapSqlParameterSource("id", masterAWBId));
    }

    private Map<String, Object> getPrefixes() {
        List<Map<String, Object>> rows = jdbc.queryForList("select mawb_prefix, hawb_prefix, tracking_prefix from system_settings limit 1", new MapSqlParameterSource());
        Map<String, Object> row = rows.isEmpty() ? Map.of() : rows.get(0);
        Map<String, Object> out = new HashMap<>();
        out.put("mawbPrefix", cleanPrefix(row.get("mawb_prefix"), "SFX-MAWB"));
        out.put("hawbPrefix", cleanPrefix(row.get("hawb_prefix"), "SFX-HAWB"));
        out.put("trackingPrefix", cleanPrefix(row.get("tracking_prefix"), "SFXTRK"));
        return out;
    }
    private String cleanPrefix(Object value, String fallback) { String v = value == null ? "" : String.valueOf(value).trim().toUpperCase().replaceAll("[^A-Z0-9-]", "").replaceAll("-+$", ""); return v.isEmpty() ? fallback : v; }
    private String nextHawbNumber(String prefix) { String date = java.time.LocalDate.now().toString().replace("-", ""); String stem = prefix + "-" + date + "-"; Integer count = jdbc.queryForObject("select count(*) from house_awbs where house_awb_number like :stem", new MapSqlParameterSource("stem", stem + "%"), Integer.class); int n = count == null ? 0 : count; return stem + String.format("%06d", n + 1); }
    private String asString(Object v) { return v == null ? null : (String.valueOf(v).trim().isEmpty() ? null : String.valueOf(v).trim()); }
    private String asStringOrEmpty(Object v) { return v == null ? "" : String.valueOf(v); }
    private String asStringOrDefault(Object v, String d) { String s = asString(v); return s == null ? d : s; }
    private double asDouble(Object v) { if (v == null || String.valueOf(v).isBlank()) return 0d; try { return Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return 0d; } }
    private int asInt(Object v) { if (v == null || String.valueOf(v).isBlank()) return 0; try { return (int) Double.parseDouble(String.valueOf(v)); } catch (Exception e) { return 0; } }

    @GetMapping
    public ResponseEntity<?> list(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "10") int limit,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String notStatus,
            @RequestParam(required = false) String masterAWBId,
            @RequestParam(required = false, defaultValue = "false") boolean unassigned,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String scope,
            @RequestParam(required = false) String workflowStatus,
            Authentication authentication
    ) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        page = Math.max(1, page);
        limit = Math.min(100, Math.max(1, limit));
        int offset = (page - 1) * limit;

        StringBuilder where = new StringBuilder(" where h.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("limit", limit).addValue("offset", offset);

        if (status != null && !status.isBlank()) {
            where.append(" and h.cargo_status::text = :status ");
            params.addValue("status", status);
        } else if (notStatus != null && !notStatus.isBlank()) {
            List<String> excluded = Arrays.stream(notStatus.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList();
            if (!excluded.isEmpty()) {
                where.append(" and h.cargo_status::text not in (:notStatus) ");
                params.addValue("notStatus", excluded);
            }
        }
        if ("export".equals(scope)) where.append(" and h.workflow_stage = 'EXPORT' ");
        else if ("import".equals(scope)) where.append(" and h.workflow_stage = 'IMPORT' ");
        else if ("warehouse".equals(scope)) where.append(" and h.workflow_stage = 'WAREHOUSE' ");
        else if ("delivery".equals(scope)) where.append(" and h.workflow_stage = 'DELIVERY' ");

        if (workflowStatus != null && !workflowStatus.isBlank()) {
            where.append(" and h.workflow_status = :workflowStatus ");
            params.addValue("workflowStatus", workflowStatus);
        }

        if (masterAWBId != null && !masterAWBId.isBlank()) {
            where.append(" and h.master_awb_id = :masterAWBId::uuid ");
            params.addValue("masterAWBId", masterAWBId);
        } else if (unassigned) {
            where.append(" and h.master_awb_id is null ");
        }
        if (search != null && !search.isBlank()) {
            where.append(" and (h.house_awb_number ilike :search or h.tracking_number ilike :search) ");
            params.addValue("search", "%" + search + "%");
        }

        String base = " from house_awbs h left join master_awbs m on m.id = h.master_awb_id " + where;
        Integer total = jdbc.queryForObject("select count(*) " + base, params, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select h.id::text as id, h.master_awb_id::text as "masterAWBId", h.house_awb_number as "houseAWBNumber", h.tracking_number as "trackingNumber",
                       to_char(h.received_at, 'YYYY-MM-DD') as "receivedAt",
                       to_char(h.expected_arrival_date, 'YYYY-MM-DD') as "expectedArrivalDate",
                       h.order_number as "orderNumber", h.shipper_id::text as "shipperId", h.receiver_id::text as "receiverId",
                       h.description, h.pieces, h.weight, h.volume, h.chargeable_weight as "chargeableWeight", h.volume_weight as "volumeWeight",
                       h.length, h.width, h.height, h.freight, h.freight_rate as "freightRate", h.insurance, h.currency,
                       h.customs_value as "customsValue", h.payment_mode::text as "paymentMode", h.shipment_type::text as "shipmentType",
                       h.cargo_status::text as "cargoStatus", h.workflow_stage::text as "workflowStage", h.workflow_status as "workflowStatus",
                       h.warehouse_status::text as "warehouseStatus", h.billing_status::text as "billingStatus",
                       h.created_at as "createdAt", h.updated_at as "updatedAt",
                       case when m.id is null then null else jsonb_build_object('awbNumber', m.awb_number) end as "masterAWB"
                """ + base + " order by h.created_at desc limit :limit offset :offset", params);

        int totalCount = total == null ? 0 : total;
        Map<String, Object> meta = new HashMap<>();
        meta.put("page", page);
        meta.put("limit", limit);
        meta.put("total", totalCount);
        meta.put("totalPages", (int) Math.ceil(totalCount / (double) limit));
        List<Map<String, Object>> normalized = new ArrayList<>(); for (Map<String, Object> item : items) { Map<String, Object> m = new LinkedHashMap<>(item); normalizeHouseAwb(m); normalized.add(m); } return ResponseEntity.ok(Map.of("success", true, "data", normalized, "meta", meta));
    }
}
