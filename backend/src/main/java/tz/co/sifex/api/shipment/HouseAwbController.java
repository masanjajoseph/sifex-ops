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
@RequestMapping("/api/v2/house-awbs")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class HouseAwbController {
    private final NamedParameterJdbcTemplate jdbc;

    public HouseAwbController(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/{id}")
    public ResponseEntity<?> getById(@PathVariable String id, Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof AuthenticatedUser)) {
            return ResponseEntity.status(401).body(Map.of("success", false, "error", "Unauthorized"));
        }
        List<Map<String, Object>> items = jdbc.queryForList("""
                select h.id::text as id, h.master_awb_id::text as "masterAWBId", h.house_awb_number as "houseAWBNumber", h.tracking_number as "trackingNumber",
                       h.order_number as "orderNumber", h.shipper_id::text as "shipperId", h.receiver_id::text as "receiverId",
                       h.description, h.pieces, h.weight, h.volume, h.chargeable_weight as "chargeableWeight", h.volume_weight as "volumeWeight",
                       h.length, h.width, h.height, h.freight, h.freight_rate as "freightRate", h.insurance, h.currency,
                       h.customs_value as "customsValue", h.payment_mode::text as "paymentMode", h.shipment_type::text as "shipmentType",
                       h.cargo_status::text as "cargoStatus", h.workflow_stage::text as "workflowStage", h.workflow_status as "workflowStatus",
                       h.warehouse_status::text as "warehouseStatus", h.billing_status::text as "billingStatus",
                       h.hs_code as "hsCode", h.origin_country as "originCountry", h.destination_country as "destinationCountry",
                       h.created_at as "createdAt", h.updated_at as "updatedAt",
                       jsonb_build_object('id', s.id::text, 'name', s.name, 'phone', s.phone, 'email', s.email) as "shipper",
                       jsonb_build_object('id', r.id::text, 'name', r.name, 'phone', r.phone, 'email', r.email) as "receiver",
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
        return ResponseEntity.ok(Map.of("success", true, "data", items.get(0)));
    }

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
        return ResponseEntity.ok(Map.of("success", true, "data", items, "meta", meta));
    }
}
