package tz.co.sifex.api.shipment;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2/master-awbs")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class MasterAwbController {
    private final NamedParameterJdbcTemplate jdbc;

    public MasterAwbController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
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
                       m.warehouse_status::text as "warehouseStatus", m.billing_status::text as "billingStatus",
                       m.origin_station_id::text as "originStationId", m.destination_station_id::text as "destinationStationId", m.current_station_id::text as "currentStationId",
                       m.airline_id as "airlineId", m.flight_number as "flightNumber", m.departure_time as "departureTime", m.arrival_time as "arrivalTime",
                       m.manifest_id::text as "manifestId", m.manifest_number as "manifestNumber", m.created_at as "createdAt", m.updated_at as "updatedAt",
                       jsonb_build_object('id', os.id::text, 'code', os.code, 'name', os.name) as "originStation",
                       jsonb_build_object('id', ds.id::text, 'code', ds.code, 'name', ds.name) as "destinationStation",
                       jsonb_build_object('id', cs.id::text, 'code', cs.code, 'name', cs.name) as "currentStation",
                       coalesce((select jsonb_agg(jsonb_build_object('id', h.id::text, 'houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number,
                           'workflowStatus', h.workflow_status, 'workflowStage', h.workflow_stage::text, 'cargoStatus', h.cargo_status::text,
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
        return ResponseEntity.ok(Map.of("success", true, "data", items.get(0)));
    }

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
            where.append(" and m.workflow_stage = 'WAREHOUSE' ");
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
                       m.warehouse_status::text as "warehouseStatus", m.billing_status::text as "billingStatus",
                       m.origin_station_id::text as "originStationId", m.destination_station_id::text as "destinationStationId",
                       m.airline_id as "airlineId", m.flight_number as "flightNumber", m.departure_time as "departureTime", m.arrival_time as "arrivalTime",
                       m.manifest_id::text as "manifestId", m.manifest_number as "manifestNumber", m.created_at as "createdAt", m.updated_at as "updatedAt",
                       jsonb_build_object('id', os.id::text, 'code', os.code, 'name', os.name) as "originStation",
                       jsonb_build_object('id', ds.id::text, 'code', ds.code, 'name', ds.name) as "destinationStation",
                       coalesce((select jsonb_agg(jsonb_build_object('id', h.id::text, 'houseAWBNumber', h.house_awb_number, 'trackingNumber', h.tracking_number,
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
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", meta));
    }
}
