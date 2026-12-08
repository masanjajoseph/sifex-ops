package tz.co.sifex.api.operations;

import org.springframework.boot.autoconfigure.condition.ConditionalOnBean;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.audit.AuditService;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.Instant;
import java.util.*;

/** Read-only manifest reconciliation plus customs declaration records. */
@RestController
@ConditionalOnBean(NamedParameterJdbcTemplate.class)
public class ManifestAndCustomsController {
    private static final double WEIGHT_TOLERANCE_KG = 0.5;
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditService audit;

    public ManifestAndCustomsController(NamedParameterJdbcTemplate jdbc, AuditService audit) { this.jdbc = jdbc; this.audit = audit; }

    @GetMapping("/api/v2/manifests")
    public ResponseEntity<?> manifests(@RequestParam(defaultValue="1") int page, @RequestParam(defaultValue="10") int limit,
                                       @RequestParam(required=false) String status, @RequestParam(required=false) String flightId,
                                       Authentication authentication) {
        if (principal(authentication) == null) return unauthorized();
        page=Math.max(1,page); limit=Math.min(100,Math.max(1,limit));
        StringBuilder where=new StringBuilder(" where deleted_at is null ");
        MapSqlParameterSource p=new MapSqlParameterSource().addValue("limit",limit).addValue("offset",(page-1)*limit);
        if (text(status)!=null) { where.append(" and status=:status "); p.addValue("status",status); }
        if (text(flightId)!=null) { where.append(" and flight_id=:flightId::uuid "); p.addValue("flightId",flightId); }
        Integer total=jdbc.queryForObject("select count(*) from manifests"+where,p,Integer.class);
        List<Map<String,Object>> data=jdbc.queryForList("""
                select id::text as id, flight_id::text as "flightId", manifest_number as "manifestNumber", manifest_type::text as "manifestType",
                       status, total_weight as "totalWeight", total_volume as "totalVolume", total_pieces as "totalPieces",
                       master_awb_ids as "masterAWBIds", submitted_at as "submittedAt", departed_at as "departedAt", arrived_at as "arrivedAt",
                       created_at as "createdAt", updated_at as "updatedAt"
                from manifests
                """+where+" order by created_at desc limit :limit offset :offset",p);
        return ok(data,Map.of("page",page,"limit",limit,"total",total==null?0:total));
    }

    @PostMapping("/api/v2/manifests/reconcile")
    public ResponseEntity<?> reconcile(@RequestBody Map<String,Object> body, Authentication authentication) {
        AuthenticatedUser actor=principal(authentication); if(actor==null)return unauthorized();
        if(!actor.hasPermission("manifests.create") && !actor.hasPermission("import.update")) return forbidden();
        Object raw=body.get("rows"); if(!(raw instanceof Collection<?> collection)) return bad("No valid AWB rows found in the uploaded manifest.");
        List<UploadedRow> rows=new ArrayList<>();
        for(Object entry:collection) if(entry instanceof Map<?,?> map) {
            String awb=normalize(map.get("awbNumber")); if(!awb.isEmpty()) rows.add(new UploadedRow(awb,toInteger(map.get("pieces")),toNumber(map.get("weight"))));
        }
        if(rows.isEmpty())return bad("No valid AWB rows found in the uploaded manifest.");
        List<String> identifiers=rows.stream().map(UploadedRow::awbNumber).distinct().toList();
        List<Map<String,Object>> shipments=jdbc.queryForList("""
                select m.id::text as id, m.awb_number as "awbNumber", m.tracking_number as "trackingNumber", m.awb_pieces as "awbPieces",
                       m.awb_weight as "awbWeight", m.workflow_status as "workflowStatus", m.manifest_number as "manifestNumber",
                       s.code as destination
                from master_awbs m left join stations s on s.id=m.destination_station_id
                where m.deleted_at is null and (upper(regexp_replace(m.awb_number, '\\s+', '', 'g')) in (:ids)
                  or upper(regexp_replace(m.tracking_number, '\\s+', '', 'g')) in (:ids))
                """,new MapSqlParameterSource("ids",identifiers));
        Map<String,Map<String,Object>> byNumber=new HashMap<>();
        for(Map<String,Object> shipment:shipments){ byNumber.put(normalize(shipment.get("awbNumber")),shipment); byNumber.put(normalize(shipment.get("trackingNumber")),shipment); }
        Set<String> seen=new HashSet<>(); List<Map<String,Object>> result=new ArrayList<>();
        int matched=0, discrepancies=0, missing=0, duplicates=0;
        for(UploadedRow row:rows){
            Map<String,Object> shipment=byNumber.get(row.awbNumber()); Map<String,Object> r=new LinkedHashMap<>();
            r.put("awbNumber",row.awbNumber()); r.put("uploadedPieces",row.pieces()); r.put("uploadedWeight",row.weight());
            if(!seen.add(row.awbNumber())) { r.put("status","DUPLICATE");r.put("message","This AWB appears more than once in the uploaded file.");r.put("systemPieces",null);r.put("systemWeight",null);r.put("masterAWBId",shipment==null?null:shipment.get("id"));duplicates++; }
            else if(shipment==null) { r.put("status","MISSING_IN_SYSTEM");r.put("message","AWB is not recorded in SIFEX.");r.put("systemPieces",null);r.put("systemWeight",null);r.put("masterAWBId",null);missing++; }
            else {
                int pieces=((Number)shipment.get("awbPieces")).intValue(); double weight=((Number)shipment.get("awbWeight")).doubleValue();
                boolean piecesOk=row.pieces()==null||row.pieces()==pieces, weightOk=row.weight()==null||Math.abs(row.weight()-weight)<=WEIGHT_TOLERANCE_KG;
                String state=piecesOk&&weightOk?"MATCH":!piecesOk&&!weightOk?"MULTIPLE_MISMATCH":!piecesOk?"PIECES_MISMATCH":"WEIGHT_MISMATCH";
                r.put("status",state);r.put("message","MATCH".equals(state)?"Matches the shipment record.":"Uploaded values differ from the shipment record.");
                r.put("systemPieces",pieces);r.put("systemWeight",weight);r.put("masterAWBId",shipment.get("id"));r.put("systemAwbNumber",shipment.get("awbNumber"));r.put("manifestNumber",shipment.get("manifestNumber"));r.put("workflowStatus",shipment.get("workflowStatus"));r.put("destination",shipment.get("destination"));
                if("MATCH".equals(state))matched++;else discrepancies++;
            } result.add(r);
        }
        Map<String,Object> summary=new LinkedHashMap<>();summary.put("total",result.size());summary.put("matched",matched);summary.put("discrepancies",discrepancies);summary.put("missingInSystem",missing);summary.put("duplicates",duplicates);
        audit.record(actor.userId(),"UPDATE","Manifest",null,actor.departmentId(),Map.of("action","MANIFEST_RECONCILIATION","fileName",String.valueOf(body.getOrDefault("fileName","")),"summary",summary));
        Map<String,Object> data=new LinkedHashMap<>();data.put("summary",summary);data.put("rows",result);data.put("reconciledAt",Instant.now().toString());return ok(data);
    }

    @GetMapping("/api/v2/customs")
    public ResponseEntity<?> customs(@RequestParam(defaultValue="1") int page,@RequestParam(defaultValue="10") int limit,
                                     @RequestParam(required=false) String status,@RequestParam(required=false) String dateFrom,@RequestParam(required=false) String dateTo,
                                     Authentication authentication){
        if(principal(authentication)==null)return unauthorized();page=Math.max(1,page);limit=Math.min(100,Math.max(1,limit));
        StringBuilder where=new StringBuilder(" where d.deleted_at is null ");MapSqlParameterSource p=new MapSqlParameterSource().addValue("limit",limit).addValue("offset",(page-1)*limit);
        if(text(status)!=null){where.append(" and d.status::text=:status ");p.addValue("status",status);} if(text(dateFrom)!=null){where.append(" and d.submitted_at>=cast(:from as timestamptz) ");p.addValue("from",dateFrom);}if(text(dateTo)!=null){where.append(" and d.submitted_at<=cast(:to as timestamptz) ");p.addValue("to",dateTo);}
        Integer total=jdbc.queryForObject("select count(*) from customs_declarations d"+where,p,Integer.class);
        List<Map<String,Object>> data=jdbc.queryForList("""
                select d.id::text as id,d.house_awb_id::text as "houseAWBId",d.master_awb_id::text as "masterAWBId",d.declaration_number as "declarationNumber",d.declaration_type as "declarationType",d.status::text as status,d.total_declared_value as "totalDeclaredValue",d.total_declared_weight as "totalDeclaredWeight",d.hs_code as "hsCode",d.origin_country as "originCountry",d.destination_country as "destinationCountry",d.submitted_at as "submittedAt",d.submitted_by as "submittedBy",d.cleared_at as "clearedAt",d.cleared_by as "clearedBy",d.created_at as "createdAt",d.updated_at as "updatedAt",
                       coalesce((select jsonb_agg(jsonb_build_object('id',i.id::text,'description',i.description,'quantity',i.quantity,'weight',i.weight,'value',i.value,'hsCode',i.hs_code)) from customs_items i where i.declaration_id=d.id),'[]'::jsonb) as "customsItems"
                from customs_declarations d
                """+where+" order by d.created_at desc limit :limit offset :offset",p);
        return ok(data,Map.of("page",page,"limit",limit,"total",total==null?0:total));
    }

    @PostMapping("/api/v2/customs") @Transactional
    public ResponseEntity<?> createCustoms(@RequestBody Map<String,Object> body,Authentication authentication){
        AuthenticatedUser actor=principal(authentication);if(actor==null)return unauthorized();if(!actor.hasPermission("cargo:customs:create"))return forbidden();
        String hawb=text(body.get("houseAWBId")),mawb=text(body.get("masterAWBId"));if(hawb==null&&mawb==null)return bad("Either houseAWBId or masterAWBId must be provided");
        if(!(body.get("items") instanceof Collection<?> items)||items.isEmpty())return bad("At least one customs item is required");
        String type=text(body.get("declarationType"));if(!"EXPORT".equals(type)&&!"IMPORT".equals(type))return bad("declarationType must be EXPORT or IMPORT");
        double totalValue=0,totalWeight=0;for(Object raw:items)if(raw instanceof Map<?,?> item){int q=integer(item.get("quantity"),0);totalValue+=number(item.get("value"))*q;totalWeight+=number(item.get("weight"))*q;}
        String id=UUID.randomUUID().toString(),number=("EXPORT".equals(type)?"EXP-":"IMP-")+Long.toString(System.currentTimeMillis(),36).toUpperCase();
        jdbc.update("insert into customs_declarations (id,house_awb_id,master_awb_id,declaration_number,declaration_type,status,total_declared_value,total_declared_weight,hs_code,origin_country,destination_country,submitted_at,submitted_by,created_at,updated_at) " +
                "values (:id::uuid,:hawb::uuid,:mawb::uuid,:number,:type,cast('DECLARED' as \"CustomsStatus\"),:value,:weight,:hs,:origin,:destination,now(),:userId::uuid,now(),now())",new MapSqlParameterSource().addValue("id",id).addValue("hawb",hawb).addValue("mawb",mawb).addValue("number",number).addValue("type",type).addValue("value",totalValue).addValue("weight",totalWeight).addValue("hs",text(body.get("hsCode"))).addValue("origin",text(body.get("originCountry"))).addValue("destination",text(body.get("destinationCountry"))).addValue("userId",actor.userId()));
        for(Object raw:items)if(raw instanceof Map<?,?> item)jdbc.update("insert into customs_items (id,declaration_id,description,quantity,weight,value,hs_code,created_at) values (:id::uuid,:declaration::uuid,:description,:quantity,:weight,:value,:hs,now())",new MapSqlParameterSource().addValue("id",UUID.randomUUID().toString()).addValue("declaration",id).addValue("description",text(item.get("description"))).addValue("quantity",integer(item.get("quantity"),0)).addValue("weight",number(item.get("weight"))).addValue("value",number(item.get("value"))).addValue("hs",text(item.get("hsCode"))));
        audit.record(actor.userId(),"CREATE","CustomsDeclaration",id,actor.departmentId(),Map.of("declarationType",type,"totalDeclaredValue",totalValue,"totalDeclaredWeight",totalWeight,"itemCount",items.size()));
        return ResponseEntity.status(201).body(okBody(Map.of("id",id,"declarationNumber",number,"declarationType",type,"status","DECLARED","totalDeclaredValue",totalValue,"totalDeclaredWeight",totalWeight)));
    }

    private record UploadedRow(String awbNumber,Integer pieces,Double weight){}
    private AuthenticatedUser principal(Authentication a){return a!=null&&a.getPrincipal() instanceof AuthenticatedUser u?u:null;}
    private ResponseEntity<?> ok(Object d){return ResponseEntity.ok(okBody(d));} private ResponseEntity<?> ok(Object d,Map<String,Object> m){Map<String,Object> out=okBody(d);out.put("meta",m);return ResponseEntity.ok(out);} private Map<String,Object> okBody(Object d){Map<String,Object>out=new LinkedHashMap<>();out.put("success",true);out.put("data",d);return out;}
    private ResponseEntity<?> unauthorized(){return ResponseEntity.status(401).body(Map.of("success",false,"error","Unauthorized"));}private ResponseEntity<?> forbidden(){return ResponseEntity.status(403).body(Map.of("success",false,"error","Forbidden"));}private ResponseEntity<?> bad(String m){return ResponseEntity.badRequest().body(Map.of("success",false,"error",m));}
    private static String text(Object v){if(v==null)return null;String s=String.valueOf(v).trim();return s.isEmpty()?null:s;}private static String normalize(Object v){return v==null?"":String.valueOf(v).trim().toUpperCase().replaceAll("\\s+","");}private static Double toNumber(Object v){try{String s=text(v);return s==null?null:Double.parseDouble(s);}catch(Exception e){return null;}}private static Integer toInteger(Object v){Double n=toNumber(v);return n==null?null:n.intValue();}private static double number(Object v){Double n=toNumber(v);return n==null?0d:n;}private static int integer(Object v,int d){Double n=toNumber(v);return n==null?d:n.intValue();}
}
