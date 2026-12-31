package tz.co.sifex.api.shipment;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2/master-awbs")
public class MasterAwbController {
    private final NamedParameterJdbcTemplate jdbc;

    public MasterAwbController(NamedParameterJdbcTemplate jdbc) {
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
            if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
                return parseJsonString(str);
            }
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
    private void normalizeMasterAwb(Map<String, Object> row) {
        normalizeJson(row, "originStation", "destinationStation", "currentStation", "houseAWBs", "billingRecords");
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        MapSqlParameterSource params = new MapSqlParameterSource("id", UUID.fromString(id));
        List<Map<String, Object>> items = jdbc.queryForList("""
                select m.id::text as id, m.awb_number as "awbNumber", m.tracking_number as "trackingNumber", m.order_number as "orderNumber",
                       m.sender_name as "senderName", m.sender_address as "senderAddress", m.sender_company as "senderCompany", m.sender_phone as "senderPhone",
                       m.sender_city as "senderCity", m.sender_country as "senderCountry",
                       m.receiver_name as "receiverName", m.receiver_address as "receiverAddress", m.receiver_company as "receiverCompany", m.receiver_phone as "receiverPhone",
                       m.receiver_city as "receiverCity", m.receiver_country as "receiverCountry",
                       m.description, m.freight, m.freight_rate as "freightRate", m.insurance, m.awb_pieces as "awbPieces", m.awb_weight as "awbWeight",
                       m.chargeable_weight as "chargeableWeight", m.volume_weight as "volumeWeight", m.length, m.width, m.height, m.volume,
                       m.currency, m.customs_value as "customsValue", m.payment_mode::text as "paymentMode", m.shipment_type::text as "shipmentType",
                       m.cargo_status::text as "cargoStatus", m.workflow_stage::text as "workflowStage", m.workflow_status as "workflowStatus",
                       (select string_agg(distinct concat(z.code,' / ',l.code), ', ' order by concat(z.code,' / ',l.code))
                        from warehouse_inventory wi join storage_locations l on wi.storage_location_id=l.id
                        join warehouse_zones z on z.id=l.zone_id
                        where wi.master_awb_id=m.id and wi.deleted_at is null and wi.status='RACKED') as "storageLabel",
                       m.warehouse_status::text as "warehouseStatus", m.billing_status::text as "billingStatus",
                       m.origin_station_id::text as "originStationId", m.destination_station_id::text as "destinationStationId", m.current_station_id::text as "currentStationId",
                       m.airline_id as "airlineId", m.flight_number as "flightNumber", m.departure_time as "departureTime", m.arrival_time as "arrivalTime",
                       m.manifest_id::text as "manifestId", m.manifest_number as "manifestNumber", m.created_at as "createdAt", m.updated_at as "updatedAt",
                       jsonb_build_object('id', os.id::text, 'code', os.code, 'name', os.name) as "originStation",
                       jsonb_build_object('id', ds.id::text, 'code', ds.code, 'name', ds.name) as "destinationStation",
                       jsonb_build_object('id', cs.id::text, 'code', cs.code, 'name', cs.name) as "currentStation",
                       coalesce((select jsonb_agg(jsonb_build_object('id', h.id::text, 'houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number,
                           'storageLabel',(select concat(z.code,' / ',l.code) from warehouse_inventory wi
                              join storage_locations l on wi.storage_location_id=l.id join warehouse_zones z on z.id=l.zone_id
                              where wi.house_awb_id=h.id and wi.deleted_at is null and wi.status='RACKED' limit 1),
                           'releaseBatch',h.release_batch,'releasedAt',h.released_at,'releasedBy', (select concat(first_name,' ',last_name) from users where id=h.released_by),
                           'workflowStatus', h.workflow_status, 'workflowStage', h.workflow_stage::text, 'cargoStatus', h.cargo_status::text,
                           'shipmentType', h.shipment_type::text,
                           'parcels', coalesce((select jsonb_agg(jsonb_build_object('id', p.id::text, 'barcode', p.barcode))
                               from parcels p where p.house_awb_id=h.id), '[]'::jsonb),
                           'billingStatus', h.billing_status::text, 'warehouseStatus', h.warehouse_status::text,
                           'pieces', h.pieces, 'weight', h.weight, 'chargeableWeight', h.chargeable_weight, 'description', h.description,
                           'shipperId', h.shipper_id::text, 'receiverId', h.receiver_id::text))
                           from house_awbs h where h.master_awb_id = m.id and h.deleted_at is null), '[]'::jsonb) as "houseAWBs",
                       coalesce((select jsonb_agg(to_jsonb(b)) from (select id::text as id, status::text as status, total_amount as "totalAmount", currency from billing_records br where br.master_awb_id = m.id and br.deleted_at is null) b), '[]'::jsonb) as "billingRecords"
                from master_awbs m
                left join stations os on os.id = m.origin_station_id
                left join stations ds on ds.id = m.destination_station_id
                left join stations cs on cs.id = m.current_station_id
                where m.id = :id::uuid and m.deleted_at is null
                """, params);
        if (items.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Master AWB not found"));
        Map<String, Object> row = new LinkedHashMap<>(items.get(0));
        normalizeMasterAwb(row);
        return ResponseEntity.ok(Map.of("success", true, "data", row));
    }

    @PostMapping
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser user)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        String originStationId = asString(body.get("originStationId"));
        String destinationStationId = asString(body.get("destinationStationId"));
        if (originStationId == null || destinationStationId == null) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "originStationId and destinationStationId are required"));
        }
        Map<String, Object> origin = jdbc.queryForMap("select code, is_active from stations where id = :id::uuid", new MapSqlParameterSource("id", UUID.fromString(originStationId)));
        Map<String, Object> dest = jdbc.queryForMap("select is_active from stations where id = :id::uuid", new MapSqlParameterSource("id", UUID.fromString(destinationStationId)));
        if (!Boolean.TRUE.equals(origin.get("is_active")) || !Boolean.TRUE.equals(dest.get("is_active"))) {
            return ResponseEntity.badRequest().body(Map.of("success", false, "error", "Origin or destination station is not active"));
        }
        Map<String, Object> prefixes = getPrefixes();
        String stationCode = String.valueOf(origin.get("code")).toUpperCase();
        String awbNumber = asString(body.get("awbNumber"));
        if (awbNumber == null) awbNumber = nextMawbNumber(String.valueOf(prefixes.get("mawbPrefix")), stationCode);
        String trackingNumber = asString(body.get("trackingNumber"));
        if (trackingNumber == null) {
            // Keep the date because the sequence starts over each day.
            String suffix = awbNumber.replaceFirst("^.*-([0-9]{8}-[0-9]+)$", "$1");
            trackingNumber = prefixes.get("trackingPrefix") + "-MAWB-" + stationCode + "-" + suffix;
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("""
                insert into master_awbs (id, awb_number, tracking_number, order_number, sender_name, sender_address, sender_company, sender_phone, sender_city, sender_country,
                  receiver_name, receiver_address, receiver_company, receiver_phone, receiver_city, receiver_country,
                  description, freight, freight_rate, insurance, awb_pieces, awb_weight, chargeable_weight, volume_weight, length, width, height, volume,
                  currency, customs_value, payment_mode, shipment_type, cargo_status, workflow_stage, workflow_status, warehouse_status, billing_status,
                  origin_station_id, destination_station_id, airline_id, flight_number, departure_time, arrival_time, created_by_id, created_at, updated_at)
                values (:id::uuid,:awb,:trk,:order,:sName,:sAddr,:sComp,:sPhone,:sCity,:sCountry,
                  :rName,:rAddr,:rComp,:rPhone,:rCity,:rCountry,
                  :desc,:freight,:freightRate,:insurance,:pieces,:weight,:chargeable,:volWeight,:length,:width,:height,:volume,
                  :currency,:customsValue,cast(:paymentMode as "PaymentMode"),cast(:shipmentType as "ShipmentType"),cast('ACCEPTED' as "CargoStatus"),cast('EXPORT' as "WorkflowStage"),'ACCEPTED',cast('RECEIVED' as "WarehouseStatus"),cast('NOT_BILLED' as "BillingStatus"),
                  :origin::uuid,:dest::uuid,:airline,:flight,cast(:dep as timestamp),cast(:arr as timestamp),:createdBy::uuid,now(),now())
                """, new MapSqlParameterSource()
                .addValue("id", id).addValue("awb", awbNumber).addValue("trk", trackingNumber).addValue("order", asString(body.get("orderNumber")))
                .addValue("sName", asStringOrEmpty(body.get("senderName"))).addValue("sAddr", asStringOrEmpty(body.get("senderAddress"))).addValue("sComp", asString(body.get("senderCompany"))).addValue("sPhone", asString(body.get("senderPhone"))).addValue("sCity", asString(body.get("senderCity"))).addValue("sCountry", asString(body.get("senderCountry")))
                .addValue("rName", asStringOrEmpty(body.get("receiverName"))).addValue("rAddr", asStringOrEmpty(body.get("receiverAddress"))).addValue("rComp", asString(body.get("receiverCompany"))).addValue("rPhone", asString(body.get("receiverPhone"))).addValue("rCity", asString(body.get("receiverCity"))).addValue("rCountry", asString(body.get("receiverCountry")))
                .addValue("desc", asString(body.get("description"))).addValue("freight", asDouble(body.get("freight"))).addValue("freightRate", asDouble(body.get("freightRate"))).addValue("insurance", asDouble(body.get("insurance")))
                .addValue("pieces", asInt(body.get("awbPieces"))).addValue("weight", asDouble(body.get("awbWeight"))).addValue("chargeable", asDouble(body.get("chargeableWeight"))).addValue("volWeight", asDouble(body.get("volumeWeight")))
                .addValue("length", asDouble(body.get("length"))).addValue("width", asDouble(body.get("width"))).addValue("height", asDouble(body.get("height"))).addValue("volume", asDouble(body.get("volume")))
                .addValue("currency", asStringOrDefault(body.get("currency"), "USD")).addValue("customsValue", asDouble(body.get("customsValue")))
                .addValue("paymentMode", asStringOrDefault(body.get("paymentMode"), "PP")).addValue("shipmentType", "HKG".equals(stationCode) ? "HKG_HONGKONG" : asStringOrDefault(body.get("shipmentType"), "CAN_GUANGZHOU"))
                .addValue("origin", originStationId).addValue("dest", destinationStationId)
                .addValue("airline", asStringOrEmpty(body.get("airlineId"))).addValue("flight", asStringOrEmpty(body.get("flightNumber")))
                .addValue("dep", asStringOrDefault(body.get("departureTime"), java.time.Instant.now().toString()))
                .addValue("arr", asStringOrDefault(body.get("arrivalTime"), java.time.Instant.now().plusSeconds(6 * 3600).toString()))
                .addValue("createdBy", user.userId()));
        return getById(id, authentication);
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

    private String cleanPrefix(Object value, String fallback) {
        String v = value == null ? "" : String.valueOf(value).trim().toUpperCase().replaceAll("[^A-Z0-9-]", "").replaceAll("-+$", "");
        return v.isEmpty() ? fallback : v;
    }

    private String nextMawbNumber(String prefix, String stationCode) {
        String date = java.time.LocalDate.now().toString().replace("-", "");
        String stem = prefix + "-" + stationCode.toUpperCase() + "-" + date + "-";
        Integer count = jdbc.queryForObject("select count(*) from master_awbs where awb_number like :stem", new MapSqlParameterSource("stem", stem + "%"), Integer.class);
        int n = count == null ? 0 : count;
        return stem + String.format("%04d", n + 1);
    }



    @PatchMapping("/{id}")
    public ResponseEntity<?> patch(@PathVariable String id, @RequestBody Map<String, Object> body, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> existing = jdbc.queryForList("select id::text as id, cargo_status::text as cargo_status, workflow_status from master_awbs where id=:id::uuid and deleted_at is null", new MapSqlParameterSource("id", UUID.fromString(id)));
        if (existing.isEmpty()) return ResponseEntity.status(404).body(Map.of("success", false, "error", "Master AWB not found"));
        if (body.containsKey("cargoStatus")) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "cargoStatus is managed by the Workflow Engine. Use /api/v2/workflow with an allowed action."));
        if (body.containsKey("workflowStatus") || body.containsKey("workflowStage")) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "workflowStatus/workflowStage are managed by the Workflow Engine. Use /api/v2/workflow with an allowed action."));

        Map<String, String> allowed = new LinkedHashMap<>();
        allowed.put("airlineId","airline_id"); allowed.put("flightNumber","flight_number"); allowed.put("departureTime","departure_time"); allowed.put("arrivalTime","arrival_time");
        allowed.put("currentStationId","current_station_id"); allowed.put("awbPieces","awb_pieces"); allowed.put("awbWeight","awb_weight"); allowed.put("volume","volume");
        allowed.put("chargeableWeight","chargeable_weight"); allowed.put("description","description"); allowed.put("orderNumber","order_number");
        allowed.put("senderName","sender_name"); allowed.put("senderAddress","sender_address"); allowed.put("senderCompany","sender_company"); allowed.put("senderPhone","sender_phone");
        allowed.put("receiverName","receiver_name"); allowed.put("receiverAddress","receiver_address"); allowed.put("receiverCompany","receiver_company"); allowed.put("receiverPhone","receiver_phone");
        allowed.put("manifestId","manifest_id"); allowed.put("manifestNumber","manifest_number"); allowed.put("customsDeclarationId","customs_declaration_id"); allowed.put("customsStatus","customs_status");
        allowed.put("warehouseStatus","warehouse_status"); allowed.put("billingStatus","billing_status");

        List<String> sets = new ArrayList<>();
        MapSqlParameterSource params = new MapSqlParameterSource("id", UUID.fromString(id));
        for (var e : allowed.entrySet()) {
            if (!body.containsKey(e.getKey())) continue;
            String p = e.getKey(); String col = e.getValue(); Object v = body.get(e.getKey());
            if (List.of("currentStationId","manifestId").contains(p)) { sets.add(col+" = :"+p+"::uuid"); params.addValue(p, asString(v)); }
            else if (List.of("departureTime","arrivalTime").contains(p)) { sets.add(col+" = cast(:"+p+" as timestamp)"); params.addValue(p, asString(v)); }
            else if ("awbPieces".equals(p)) { sets.add(col+" = :"+p); params.addValue(p, asInt(v)); }
            else if (List.of("awbWeight","volume","chargeableWeight").contains(p)) { sets.add(col+" = :"+p); params.addValue(p, asDouble(v)); }
            else if ("warehouseStatus".equals(p)) { sets.add(col+" = cast(:"+p+" as \"WarehouseStatus\")"); params.addValue(p, asString(v)); }
            else if ("billingStatus".equals(p)) { sets.add(col+" = cast(:"+p+" as \"BillingStatus\")"); params.addValue(p, asString(v)); }
            else { sets.add(col+" = :"+p); params.addValue(p, v == null ? null : String.valueOf(v)); }
        }
        if (sets.isEmpty()) return ResponseEntity.badRequest().body(Map.of("success", false, "error", "No valid fields to update"));
        sets.add("updated_at = now()");
        jdbc.update("update master_awbs set " + String.join(", ", sets) + " where id=:id::uuid", params);
        return getById(id, authentication);
    }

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
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String scope,
            Authentication authentication
    ) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        page = Math.max(1, page);
        limit = Math.min(100, Math.max(1, limit));
        int offset = (page - 1) * limit;

        StringBuilder where = new StringBuilder(" where m.deleted_at is null ");
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("limit", limit)
                .addValue("offset", offset);

        if (status != null && !status.isBlank()) {
            where.append(" and m.workflow_status = :status ");
            params.addValue("status", status);
        }
        if (search != null && !search.isBlank()) {
            where.append(" and (m.awb_number ilike :search or m.tracking_number ilike :search or m.sender_name ilike :search or m.receiver_name ilike :search) ");
            params.addValue("search", "%" + search + "%");
        }
        if ("export".equals(scope)) {
            where.append(" and m.workflow_stage = 'EXPORT' ");
        } else if ("warehouse".equals(scope)) {
            where.append(" and (m.workflow_stage = 'WAREHOUSE' or exists(select 1 from house_awbs h where h.master_awb_id=m.id and h.deleted_at is null and h.release_batch is not null and h.workflow_stage='WAREHOUSE')) ");
        } else if ("delivery".equals(scope)) {
            where.append(" and m.workflow_stage = 'DELIVERY' ");
        } else if ("import".equals(scope)) {
            where.append(" and (m.workflow_stage = 'IMPORT' or m.workflow_status in ('DISPATCHED','IN_TRANSIT','PRE_ARRIVAL','ARRIVED','UNDER_CLEARANCE','RELEASED','WAREHOUSE','DELIVERY','TERMINAL_ARRIVED','MANIFEST_VERIFIED','MAWB_RECEIVED','RECEIVED','DOCUMENTS_VERIFIED','PIECES_VERIFIED','WEIGHT_VERIFIED','DAMAGE_INSPECTED','CUSTOMS_SUBMITTED','CUSTOMS_ASSESSED','CUSTOMS_PAID','CUSTOMS_INSPECTION','CUSTOMS_CLEARED','WAREHOUSE_RECEIVING','EXCEPTION')) ");
        }

        String base = """
                from master_awbs m
                left join stations os on os.id = m.origin_station_id
                left join stations ds on ds.id = m.destination_station_id
                """ + where;

        Integer total = jdbc.queryForObject("select count(*) " + base, params, Integer.class);
        List<Map<String, Object>> items = jdbc.queryForList("""
                select m.id::text as id, m.awb_number as "awbNumber", m.tracking_number as "trackingNumber", m.order_number as "orderNumber",
                       m.sender_name as "senderName", m.sender_address as "senderAddress", m.sender_company as "senderCompany", m.sender_phone as "senderPhone",
                       m.sender_city as "senderCity", m.sender_country as "senderCountry",
                       m.receiver_name as "receiverName", m.receiver_address as "receiverAddress", m.receiver_company as "receiverCompany", m.receiver_phone as "receiverPhone",
                       m.receiver_city as "receiverCity", m.receiver_country as "receiverCountry",
                       m.description, m.freight, m.freight_rate as "freightRate", m.insurance, m.awb_pieces as "awbPieces", m.awb_weight as "awbWeight",
                       m.chargeable_weight as "chargeableWeight", m.volume_weight as "volumeWeight", m.length, m.width, m.height, m.volume,
                       m.currency, m.customs_value as "customsValue", m.payment_mode::text as "paymentMode", m.shipment_type::text as "shipmentType",
                       m.cargo_status::text as "cargoStatus", m.workflow_stage::text as "workflowStage", m.workflow_status as "workflowStatus",
                       (select string_agg(distinct concat(z.code,' / ',l.code), ', ' order by concat(z.code,' / ',l.code))
                        from warehouse_inventory wi join storage_locations l on wi.storage_location_id=l.id
                        join warehouse_zones z on z.id=l.zone_id
                        where wi.master_awb_id=m.id and wi.deleted_at is null and wi.status='RACKED') as "storageLabel",
                       m.warehouse_status::text as "warehouseStatus", m.billing_status::text as "billingStatus",
                       m.origin_station_id::text as "originStationId", m.destination_station_id::text as "destinationStationId",
                       m.airline_id as "airlineId", m.flight_number as "flightNumber", m.departure_time as "departureTime", m.arrival_time as "arrivalTime",
                       m.manifest_id::text as "manifestId", m.manifest_number as "manifestNumber", m.created_at as "createdAt", m.updated_at as "updatedAt",
                       jsonb_build_object('id', os.id::text, 'code', os.code, 'name', os.name) as "originStation",
                       jsonb_build_object('id', ds.id::text, 'code', ds.code, 'name', ds.name) as "destinationStation",
                       coalesce((select jsonb_agg(jsonb_build_object('id', h.id::text, 'houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number,
                           'storageLabel',(select concat(z.code,' / ',l.code) from warehouse_inventory wi
                              join storage_locations l on wi.storage_location_id=l.id join warehouse_zones z on z.id=l.zone_id
                              where wi.house_awb_id=h.id and wi.deleted_at is null and wi.status='RACKED' limit 1),
                           'releaseBatch',h.release_batch,'releasedAt',h.released_at,'releasedBy', (select concat(first_name,' ',last_name) from users where id=h.released_by),
                           'workflowStatus', h.workflow_status, 'workflowStage', h.workflow_stage::text, 'cargoStatus', h.cargo_status::text,
                           'billingStatus', h.billing_status::text, 'warehouseStatus', h.warehouse_status::text,
                           'pieces', h.pieces, 'weight', h.weight, 'chargeableWeight', h.chargeable_weight, 'description', h.description,
                           'shipperId', h.shipper_id::text, 'receiverId', h.receiver_id::text))
                           from house_awbs h where h.master_awb_id = m.id and h.deleted_at is null), '[]'::jsonb) as "houseAWBs"
                """ + base + " order by m.created_at desc limit :limit offset :offset", params);

        int totalCount = total == null ? 0 : total;
        Map<String, Object> meta = new HashMap<>();
        meta.put("page", page);
        meta.put("limit", limit);
        meta.put("total", totalCount);
        meta.put("totalPages", (int) Math.ceil(totalCount / (double) limit));
        List<Map<String, Object>> normalized = new ArrayList<>();
        for (Map<String, Object> item : items) { Map<String, Object> m = new LinkedHashMap<>(item); normalizeMasterAwb(m); normalized.add(m); }
        return ResponseEntity.ok(Map.of("success", true, "data", normalized, "meta", meta));
    }
}
