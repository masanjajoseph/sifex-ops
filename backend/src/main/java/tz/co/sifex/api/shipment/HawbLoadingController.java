package tz.co.sifex.api.shipment;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.audit.AuditService;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

/** Consolidates unassigned HAWBs under a selected MAWB without changing workflow state. */
@RestController
@RequestMapping("/api/v2/hawb-loading")
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class HawbLoadingController {
    private final NamedParameterJdbcTemplate jdbc; private final AuditService audit;
    public HawbLoadingController(NamedParameterJdbcTemplate jdbc,AuditService audit){this.jdbc=jdbc;this.audit=audit;}
    @GetMapping public ResponseEntity<?> list(@RequestParam(required=false)String search,Authentication authentication){
        if(user(authentication)==null)return unauth();MapSqlParameterSource p=new MapSqlParameterSource();String where=" where h.master_awb_id is null and h.deleted_at is null ";if(search!=null&&!search.isBlank()){where+=" and (h.house_awb_number ilike :search or h.tracking_number ilike :search) ";p.addValue("search","%"+search+"%");}
        List<Map<String,Object>>data=jdbc.queryForList("""
                select h.id::text as id,h.house_awb_number as "houseAWBNumber",h.tracking_number as "trackingNumber",h.pieces,h.weight,h.volume,h.description,h.created_at as "createdAt",
                case when s.id is null then null else jsonb_build_object('name',s.name) end as shipper,case when r.id is null then null else jsonb_build_object('name',r.name) end as receiver
                from house_awbs h left join customers s on s.id=h.shipper_id left join customers r on r.id=h.receiver_id
                """+where+" order by h.created_at desc",p);return ResponseEntity.ok(Map.of("success",true,"data",data));}
    @PostMapping @Transactional public ResponseEntity<?> assign(@RequestBody Map<String,Object>body,Authentication authentication){
        AuthenticatedUser actor=user(authentication);if(actor==null)return unauth();List<String>ids=ids(body.get("hawbIds"));String mawb=string(body.get("masterAWBId"));if(ids.isEmpty())return bad("hawbIds array required");if(mawb==null)return bad("masterAWBId required");
        Integer exists=jdbc.queryForObject("select count(*) from master_awbs where id=:id::uuid and deleted_at is null",new MapSqlParameterSource("id",mawb),Integer.class);if(exists==null||exists==0)return ResponseEntity.status(404).body(Map.of("success",false,"error","MAWB not found"));
        List<Map<String,Object>>hawbs=jdbc.queryForList("select id::text as id,house_awb_number as \"houseAWBNumber\",master_awb_id::text as \"masterAWBId\" from house_awbs where id in (:ids) and deleted_at is null",new MapSqlParameterSource("ids",ids.stream().map(UUID::fromString).toList()));if(hawbs.size()!=ids.size())return ResponseEntity.status(404).body(Map.of("success",false,"error","Some HAWBs not found"));
        List<String>assigned=hawbs.stream().filter(h->h.get("masterAWBId")!=null&&!mawb.equals(String.valueOf(h.get("masterAWBId")))).map(h->String.valueOf(h.get("houseAWBNumber"))).toList();if(!assigned.isEmpty())return bad("HAWBs "+String.join(", ",assigned)+" already assigned to another MAWB");
        jdbc.update("update house_awbs set master_awb_id=:mawb::uuid,updated_at=now() where id in (:ids)",new MapSqlParameterSource("mawb",mawb).addValue("ids",ids.stream().map(UUID::fromString).toList()));
        Map<String,Object>totals=jdbc.queryForList("select coalesce(sum(pieces),0) as pieces,coalesce(sum(weight),0) as weight,coalesce(sum(volume),0) as volume,coalesce(sum(chargeable_weight),0) as \"chargeableWeight\" from house_awbs where master_awb_id=:id::uuid and deleted_at is null",new MapSqlParameterSource("id",mawb)).get(0);
        jdbc.update("update master_awbs set awb_pieces=:pieces,awb_weight=:weight,volume=:volume,chargeable_weight=:chargeableWeight,updated_at=now() where id=:id::uuid",new MapSqlParameterSource(totals).addValue("id",mawb));
        audit.record(actor.userId(),"UPDATE","MasterAWB",mawb,actor.departmentId(),Map.of("action","HAWB_ASSIGNED","hawbIds",ids,"assigned",ids.size()));Map<String,Object>out=new LinkedHashMap<>();out.put("assigned",ids.size());out.put("masterAWBId",mawb);out.put("totals",Map.of("pieces",totals.get("pieces"),"weight",totals.get("weight")));return ResponseEntity.ok(Map.of("success",true,"data",out));}
    private AuthenticatedUser user(Authentication a){return a!=null&&a.getPrincipal() instanceof AuthenticatedUser u?u:null;}private ResponseEntity<?>unauth(){return ResponseEntity.status(401).body(Map.of("success",false,"error","Unauthorized"));}private ResponseEntity<?>bad(String m){return ResponseEntity.badRequest().body(Map.of("success",false,"error",m));}private static String string(Object v){if(v==null)return null;String s=String.valueOf(v).trim();return s.isEmpty()?null:s;}private static List<String>ids(Object v){if(!(v instanceof Collection<?>c))return List.of();List<String>out=new ArrayList<>();for(Object o:c){String s=string(o);if(s!=null)try{UUID.fromString(s);out.add(s);}catch(Exception ignored){}}return out;}
}
