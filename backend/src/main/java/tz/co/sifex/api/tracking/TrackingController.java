package tz.co.sifex.api.tracking;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;
import java.util.*;

/** Public number/barcode tracking and authenticated event history. */
@RestController @RequestMapping("/api/v2/tracking") @ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class TrackingController {
    private final NamedParameterJdbcTemplate jdbc; public TrackingController(NamedParameterJdbcTemplate jdbc){this.jdbc=jdbc;}
    @GetMapping public ResponseEntity<?> lookup(@RequestParam(required=false)String number,@RequestParam(required=false)String barcode){
        String query=string(barcode)!=null?string(barcode):string(number);if(query==null)return bad("Query parameter 'number' or 'barcode' is required");
        Map<String,Object> entity=null;String type=null,id=null,parentHawb=null;
        List<Map<String,Object>>parcel=jdbc.queryForList("select p.id::text as id,p.house_awb_id::text as \"houseAWBId\",p.parcel_tracking_number as \"parcelTrackingNumber\",p.barcode,p.description,p.quantity,p.actual_weight as \"actualWeight\",p.created_at as \"createdAt\" from parcels p where lower(p.barcode)=lower(:q) or lower(p.parcel_tracking_number)=lower(:q) limit 1",new MapSqlParameterSource("q",query));
        if(!parcel.isEmpty()){entity=parcel.get(0);type="Parcel";id=String.valueOf(entity.get("id"));parentHawb=String.valueOf(entity.get("houseAWBId"));}
        if(entity==null){List<Map<String,Object>>m=jdbc.queryForList("select id::text as id,awb_number as \"awbNumber\",tracking_number as \"trackingNumber\",cargo_status::text as \"cargoStatus\",workflow_status as \"workflowStatus\",workflow_stage::text as \"workflowStage\",awb_pieces as \"awbPieces\",awb_weight as \"awbWeight\",created_at as \"createdAt\" from master_awbs where deleted_at is null and (lower(awb_number)=lower(:q) or lower(tracking_number)=lower(:q)) limit 1",new MapSqlParameterSource("q",query));if(!m.isEmpty()){entity=m.get(0);type="MasterAWB";id=String.valueOf(entity.get("id"));}}
        if(entity==null){List<Map<String,Object>>h=jdbc.queryForList("select id::text as id,house_awb_number as \"houseAWBNumber\",tracking_number as \"trackingNumber\",cargo_status::text as \"cargoStatus\",workflow_status as \"workflowStatus\",workflow_stage::text as \"workflowStage\",pieces,weight,created_at as \"createdAt\" from house_awbs where deleted_at is null and (lower(house_awb_number)=lower(:q) or lower(tracking_number)=lower(:q)) limit 1",new MapSqlParameterSource("q",query));if(!h.isEmpty()){entity=h.get(0);type="HouseAWB";id=String.valueOf(entity.get("id"));}}
        if(entity==null)return ResponseEntity.status(404).body(Map.of("success",false,"error","Shipment not found"));
        MapSqlParameterSource p=new MapSqlParameterSource().addValue("type",type).addValue("id",id);String where="(entity_type=:type and entity_id=:id::uuid)";if(parentHawb!=null){where+=" or (entity_type='HouseAWB' and entity_id=:hawb::uuid)";p.addValue("hawb",parentHawb);}List<Map<String,Object>>timeline=events(where+" and visible_to_customer=true",p);Map<String,Object>data=new LinkedHashMap<>();data.put("entityType",type);data.put("entity",entity);data.put("timeline",timeline);return ResponseEntity.ok(Map.of("success",true,"data",data));
    }
    @GetMapping("/{entityType}/{entityId}") public ResponseEntity<?> history(@PathVariable String entityType,@PathVariable String entityId,Authentication authentication){if(!(authentication!=null&&authentication.getPrincipal() instanceof AuthenticatedUser))return ResponseEntity.status(401).body(Map.of("success",false,"error","Unauthorized"));if(!Set.of("MasterAWB","HouseAWB","Parcel").contains(entityType))return bad("Invalid entity type. Must be MasterAWB, HouseAWB, or Parcel");List<Map<String,Object>>data=events("entity_type=:type and entity_id=:id::uuid",new MapSqlParameterSource().addValue("type",entityType).addValue("id",entityId));if(data.isEmpty())return ResponseEntity.status(404).body(Map.of("success",false,"error","Tracking events not found"));return ResponseEntity.ok(Map.of("success",true,"data",data));}
    private List<Map<String,Object>>events(String where,MapSqlParameterSource p){return jdbc.queryForList("select id::text as id,entity_type as \"entityType\",entity_id::text as \"entityId\",event_type as \"eventType\",status,title,description,user_id::text as \"userId\",station_id::text as \"stationId\",scan_source as \"scanSource\",remarks,latitude,longitude,address,metadata,visible_to_customer as \"visibleToCustomer\",created_at as \"createdAt\" from tracking_events where "+where+" order by created_at desc",p);}private ResponseEntity<?>bad(String e){return ResponseEntity.badRequest().body(Map.of("success",false,"error",e));}private static String string(String v){return v==null||v.trim().isEmpty()?null:v.trim();}
}
