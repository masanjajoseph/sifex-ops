package tz.co.sifex.api.delivery;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.audit.AuditService;
import tz.co.sifex.api.security.AuthenticatedUser;
import tz.co.sifex.api.security.SigningPin;

import java.util.*;

/** Legacy delivery assignments and delivery-proof records. Shipment and task status changes remain WorkflowService actions. */
@RestController
public class DeliveryRecordsController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditService audit;
    public DeliveryRecordsController(NamedParameterJdbcTemplate jdbc, AuditService audit) { this.jdbc=jdbc; this.audit=audit; }

    @GetMapping("/api/v2/deliveries")
    public ResponseEntity<?> deliveries(@RequestParam(defaultValue="1") int page, @RequestParam(defaultValue="10") int limit,
                                        @RequestParam(required=false) String status, @RequestParam(required=false) String riderId,
                                        @RequestParam(defaultValue="false") boolean includeUnassigned, Authentication authentication) {
        if (user(authentication)==null) return unauthorized();
        page=Math.max(1,page); limit=Math.min(100,Math.max(1,limit));
        StringBuilder where=new StringBuilder(" where d.deleted_at is null ");
        MapSqlParameterSource p=new MapSqlParameterSource().addValue("limit",limit).addValue("offset",(page-1)*limit);
        if (s(status)!=null) { where.append(" and d.status=:status "); p.addValue("status",status); }
        if (s(riderId)!=null) { where.append(" and d.rider_id=:riderId::uuid "); p.addValue("riderId",riderId); }
        Integer total=jdbc.queryForObject("select count(*) from delivery_assignments d"+where,p,Integer.class);
        List<Map<String,Object>> assigned=jdbc.queryForList("""
                select d.id::text as id,d.house_awb_id::text as "houseAWBId",d.master_awb_id::text as "masterAWBId",d.rider_id::text as "riderId",d.status,d.pickup_address as "pickupAddress",d.delivery_address as "deliveryAddress",d.recipient_name as "recipientName",d.recipient_phone as "recipientPhone",d.notes,d.assigned_at as "assignedAt",d.picked_up_at as "pickedUpAt",d.delivered_at as "deliveredAt",d.failed_at as "failedAt",d.failure_reason as "failureReason",d.created_at as "createdAt",d.updated_at as "updatedAt",
                jsonb_build_object('id',r.id::text,'user',case when u.id is null then null else jsonb_build_object('id',u.id::text,'firstName',u.first_name,'lastName',u.last_name,'email',u.email,'phone',u.phone) end) as rider,
                case when h.id is null then null else jsonb_build_object('houseAWBNumber',h.house_awb_number,'trackingNumber',h.tracking_number,'pieces',h.pieces,'cargoStatus',h.cargo_status::text) end as "houseAWB"
                from delivery_assignments d join riders r on r.id=d.rider_id left join users u on u.id=r.user_id left join house_awbs h on h.id=d.house_awb_id
                """+where+" order by d.created_at desc limit :limit offset :offset",p);
        List<Map<String,Object>> unassigned=List.of();
        if(includeUnassigned) unassigned=jdbc.queryForList("""
                select h.id::text as id,h.house_awb_number as "houseAWBNumber",h.tracking_number as "trackingNumber",h.pieces,h.weight,h.cargo_status::text as "cargoStatus",
                case when sh.id is null then null else jsonb_build_object('name',sh.name,'phone',sh.phone) end as shipper,
                case when rc.id is null then null else jsonb_build_object('name',rc.name,'phone',rc.phone,'address',rc.address) end as receiver
                from house_awbs h left join customers sh on sh.id=h.shipper_id left join customers rc on rc.id=h.receiver_id
                where h.deleted_at is null and h.cargo_status=cast('AWAITING_DELIVERY' as "CargoStatus") and not exists (select 1 from delivery_assignments d where d.house_awb_id=h.id and d.deleted_at is null) order by h.created_at desc
                """,new MapSqlParameterSource());
        int t=total==null?0:total; Object data=includeUnassigned?Map.of("assigned",assigned,"unassigned",unassigned):assigned;
        return ResponseEntity.ok(Map.of("success",true,"data",data,"meta",Map.of("page",page,"limit",limit,"total",t)));
    }

    @PostMapping("/api/v2/deliveries") @Transactional
    public ResponseEntity<?> createDelivery(@RequestBody Map<String,Object> body, Authentication authentication) {
        AuthenticatedUser actor=user(authentication); if(actor==null)return unauthorized();
        if(!actor.hasPermission("delivery.assign")) return forbidden();
        String riderId=s(body.get("riderId")); if(riderId==null)return bad("riderId is required");
        String id=UUID.randomUUID().toString();
        jdbc.update("insert into delivery_assignments (id,house_awb_id,master_awb_id,rider_id,status,pickup_address,delivery_address,recipient_name,recipient_phone,notes,assigned_at,created_at,updated_at) values (:id::uuid,:hawb::uuid,:mawb::uuid,:rider::uuid,'ASSIGNED',:pickup,:delivery,:recipient,:phone,:notes,now(),now(),now())",
                new MapSqlParameterSource().addValue("id",id).addValue("hawb",s(body.get("houseAWBId"))).addValue("mawb",s(body.get("masterAWBId"))).addValue("rider",riderId).addValue("pickup",s(body.get("pickupAddress"))).addValue("delivery",s(body.get("deliveryAddress"))).addValue("recipient",s(body.get("recipientName"))).addValue("phone",s(body.get("recipientPhone"))).addValue("notes",s(body.get("notes"))));
        Map<String,Object> assignmentAudit=new LinkedHashMap<>(); assignmentAudit.put("riderId",riderId); assignmentAudit.put("houseAWBId",s(body.get("houseAWBId"))); assignmentAudit.put("masterAWBId",s(body.get("masterAWBId"))); audit.record(actor.userId(),"CREATE","DeliveryAssignment",id,actor.departmentId(),assignmentAudit);
        List<Map<String,Object>> row=jdbc.queryForList("select d.id::text as id,d.house_awb_id::text as \"houseAWBId\",d.master_awb_id::text as \"masterAWBId\",d.rider_id::text as \"riderId\",d.status,d.pickup_address as \"pickupAddress\",d.delivery_address as \"deliveryAddress\",d.recipient_name as \"recipientName\",d.recipient_phone as \"recipientPhone\",d.notes,d.assigned_at as \"assignedAt\",d.created_at as \"createdAt\",jsonb_build_object('id',r.id::text,'user',case when u.id is null then null else jsonb_build_object('id',u.id::text,'firstName',u.first_name,'lastName',u.last_name,'email',u.email) end) as rider from delivery_assignments d join riders r on r.id=d.rider_id left join users u on u.id=r.user_id where d.id=:id::uuid",new MapSqlParameterSource("id",id));
        return ResponseEntity.status(201).body(Map.of("success",true,"data",row.get(0)));
    }

    @GetMapping("/api/v2/delivery-notes")
    public ResponseEntity<?> notes(@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="10") int limit,@RequestParam(required=false) String status,@RequestParam(required=false) String houseAWBId,Authentication authentication){
        if(user(authentication)==null)return unauthorized();page=Math.max(1,page);limit=Math.min(100,Math.max(1,limit));StringBuilder where=new StringBuilder(" where 1=1 ");MapSqlParameterSource p=new MapSqlParameterSource().addValue("limit",limit).addValue("offset",(page-1)*limit);if(s(status)!=null){where.append(" and n.status=:status ");p.addValue("status",status);}if(s(houseAWBId)!=null){where.append(" and n.house_awb_id=:hawb::uuid ");p.addValue("hawb",houseAWBId);}Integer total=jdbc.queryForObject("select count(*) from delivery_notes n"+where,p,Integer.class);String select="select n.id::text as id,n.house_awb_id::text as \"houseAWBId\",n.delivery_type as \"deliveryType\",n.status,n.recipient_name as \"recipientName\",n.recipient_phone as \"recipientPhone\",n.recipient_id_type as \"recipientIdType\",n.recipient_id_number as \"recipientIdNumber\",n.relation,n.representative_name as \"representativeName\",n.signature,n.signed_at as \"signedAt\",n.notes,n.created_by_id::text as \"createdById\",n.created_at as \"createdAt\",n.updated_at as \"updatedAt\",jsonb_build_object('houseAWBNumber',h.house_awb_number,'trackingNumber',h.tracking_number,'pieces',h.pieces,'weight',h.weight,'cargoStatus',h.cargo_status::text) as \"houseAWB\",jsonb_build_object('firstName',u.first_name,'lastName',u.last_name) as \"createdBy\" from delivery_notes n join house_awbs h on h.id=n.house_awb_id join users u on u.id=n.created_by_id";List<Map<String,Object>>items=jdbc.queryForList(select+where+" order by n.created_at desc limit :limit offset :offset",p);int t=total==null?0:total;return ResponseEntity.ok(Map.of("success",true,"data",items,"meta",Map.of("page",page,"limit",limit,"total",t,"totalPages",(int)Math.ceil(t/(double)limit))));
    }

    @PostMapping("/api/v2/delivery-notes")
    @Transactional
    public ResponseEntity<?> createNote(
            @RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser actor = user(authentication);
        if (actor == null) return unauthorized();
        String hawb = s(body.get("houseAWBId")), recipient = s(body.get("recipientName"));
        if (hawb == null) return bad("houseAWBId is required");
        if (recipient == null) return bad("recipientName is required");
        Integer exists =
                jdbc.queryForObject(
                        "select count(*) from house_awbs where id=:id::uuid and deleted_at is null",
                        new MapSqlParameterSource("id", hawb),
                        Integer.class);
        if (exists == null || exists == 0)
            return ResponseEntity.status(404)
                    .body(Map.of("success", false, "error", "House AWB not found"));
        String id = UUID.randomUUID().toString();
        boolean signed = body.containsKey("pin") || s(body.get("signature")) != null;
        String image = null;
        if (signed) {
            var signature =
                    SigningPin.verify(jdbc, UUID.fromString(actor.userId()), body.get("pin"));
            if (signature.denial() != null) return signature.denial();
            image = signature.image();
        }
        jdbc.update(
                "insert into delivery_notes"
                    + " (id,house_awb_id,delivery_type,status,recipient_name,recipient_phone,recipient_id_type,recipient_id_number,relation,representative_name,signature,signed_at,notes,created_by_id,created_at,updated_at)"
                    + " values"
                    + " (:id::uuid,:hawb::uuid,:type,:status,:recipient,:phone,:idType,:idNumber,:relation,:representative,:signature,case"
                    + " when :signed then now() else null end,:notes,:createdBy::uuid,now(),now())",
                new MapSqlParameterSource()
                        .addValue("id", id)
                        .addValue("hawb", hawb)
                        .addValue("type", s(body.get("deliveryType"), "DELIVERY"))
                        .addValue("status", signed ? "SIGNED" : "PENDING")
                        .addValue("recipient", recipient)
                        .addValue("phone", s(body.get("recipientPhone")))
                        .addValue("idType", s(body.get("recipientIdType")))
                        .addValue("idNumber", s(body.get("recipientIdNumber")))
                        .addValue("relation", s(body.get("relation"), "SELF"))
                        .addValue("representative", s(body.get("representativeName")))
                        .addValue("signature", image)
                        .addValue("signed", signed)
                        .addValue("notes", s(body.get("notes")))
                        .addValue("createdBy", actor.userId()));
        audit.record(
                actor.userId(),
                "CREATE",
                "DeliveryNote",
                id,
                actor.departmentId(),
                Map.of(
                        "houseAWBId",
                        hawb,
                        "deliveryType",
                        s(body.get("deliveryType"), "DELIVERY"),
                        "signed",
                        signed,
                        "recipientName",
                        recipient));
        List<Map<String, Object>> created =
                jdbc.queryForList(
                        "select n.id::text as id,n.house_awb_id::text as"
                            + " \"houseAWBId\",n.delivery_type as"
                            + " \"deliveryType\",n.status,n.recipient_name as"
                            + " \"recipientName\",n.recipient_phone as"
                            + " \"recipientPhone\",n.signature,n.signed_at as"
                            + " \"signedAt\",n.notes,n.created_at as"
                            + " \"createdAt\",jsonb_build_object('houseAWBNumber',h.house_awb_number,'trackingNumber',h.tracking_number)"
                            + " as \"houseAWB\",jsonb_build_object('firstName',u.first_name,'lastName',u.last_name)"
                            + " as \"createdBy\" from delivery_notes n join house_awbs h on"
                            + " h.id=n.house_awb_id join users u on u.id=n.created_by_id where"
                            + " n.id=:id::uuid",
                        new MapSqlParameterSource("id", id));
        return ResponseEntity.status(201).body(Map.of("success", true, "data", created.get(0)));
    }

    private AuthenticatedUser user(Authentication a){return a!=null&&a.getPrincipal() instanceof AuthenticatedUser u?u:null;} private ResponseEntity<?> unauthorized(){return ResponseEntity.status(401).body(Map.of("success",false,"error","Unauthorized"));}private ResponseEntity<?> forbidden(){return ResponseEntity.status(403).body(Map.of("success",false,"error","Forbidden"));}private ResponseEntity<?> bad(String e){return ResponseEntity.badRequest().body(Map.of("success",false,"error",e));}private String s(Object v){if(v==null)return null;String x=String.valueOf(v).trim();return x.isEmpty()?null:x;}private String s(Object v,String d){String x=s(v);return x==null?d:x;}
}
