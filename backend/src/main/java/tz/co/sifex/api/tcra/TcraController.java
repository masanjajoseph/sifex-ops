package tz.co.sifex.api.tcra;

import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import tz.co.sifex.api.security.AuthenticatedUser;

import org.springframework.transaction.annotation.Transactional;
import tz.co.sifex.api.audit.AuditService;
import java.util.*;

/** TCRA audit/outbox visibility. Transmission stays in the TCRA worker until its signed client is moved as one unit. */
@RestController
@RequestMapping("/api/v2/tcra")
public class TcraController {
    private static final Set<String> OUTBOX_STATUSES=Set.of("PENDING","PROCESSING","SENT","FAILED");
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditService audit;

    public TcraController(NamedParameterJdbcTemplate jdbc, AuditService audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @PostMapping("/outbox")
    @Transactional
    public ResponseEntity<?> retry(@RequestBody Map<String, Object> body, Authentication authentication) {
        AuthenticatedUser user = user(authentication);
        if (user == null) return unauth();
        if (!user.hasPermission("tcra.retry")) return forbidden();
        if (!"retry".equals(body.get("action"))) {
            return ResponseEntity.badRequest().body(Map.of("error", "Invalid action"));
        }
        UUID id = null;
        if (body.containsKey("id")) {
            try {
                id = UUID.fromString(String.valueOf(body.get("id")));
            } catch (IllegalArgumentException invalid) {
                return ResponseEntity.badRequest().body(Map.of("error", "Invalid outbox ID"));
            }
        }
        var ids = jdbc.queryForList("""
                update tcra_outbox set status='PENDING', error=null, attempts=0, updated_at=now()
                where status='FAILED' and (:id::uuid is null or id=:id::uuid)
                returning id::text
                """, new MapSqlParameterSource("id", id), String.class);
        for (String item : ids) {
            audit.record(user.userId(), "RETRY", "TcraOutbox", item, user.departmentId(), Map.of());
        }
        return ResponseEntity.ok(Map.of("queued", ids.size()));
    }

    @GetMapping("/outbox") public ResponseEntity<?> outbox(@RequestParam(required=false)String status,@RequestParam(defaultValue="1")int page,@RequestParam(defaultValue="50")int limit,Authentication authentication){
        AuthenticatedUser user=user(authentication);if(user==null)return unauth();if(!user.hasPermission("tcra.view"))return forbidden();
        page=Math.max(1,page);limit=Math.min(200,Math.max(1,limit));StringBuilder where=new StringBuilder(" where 1=1 ");MapSqlParameterSource p=new MapSqlParameterSource().addValue("limit",limit).addValue("offset",(page-1)*limit);
        if(status!=null&&OUTBOX_STATUSES.contains(status)){where.append(" and status=:status ");p.addValue("status",status);}
        Integer total=jdbc.queryForObject("select count(*) from tcra_outbox"+where,p,Integer.class);
        List<Map<String,Object>>items=jdbc.queryForList("""
                select id::text as id,house_awb_id::text as "houseAWBId",tracking_number as "trackingNumber",event_type as "eventType",payload,status,response,error,attempts,sent_at as "sentAt",created_at as "createdAt",updated_at as "updatedAt"
                from tcra_outbox
                """+where+" order by created_at desc limit :limit offset :offset",p);
        List<Map<String,Object>>groups=jdbc.queryForList("select status,count(*)::int as count from tcra_outbox group by status",new MapSqlParameterSource());Map<String,Object>counts=new LinkedHashMap<>();for(Map<String,Object>g:groups)counts.put(String.valueOf(g.get("status")),g.get("count"));
        Map<String,Object>out=new LinkedHashMap<>();out.put("items",items);out.put("total",total==null?0:total);out.put("page",page);out.put("limit",limit);out.put("counts",counts);return ResponseEntity.ok(out);
    }
    @GetMapping("/snapshot") public ResponseEntity<?> snapshots(@RequestParam(required=false)String operation,@RequestParam(defaultValue="1")int page,@RequestParam(defaultValue="50")int limit,Authentication authentication){
        AuthenticatedUser user=user(authentication);if(user==null)return unauth();if(!user.hasPermission("tcra.view"))return forbidden();page=Math.max(1,page);limit=Math.min(200,Math.max(1,limit));StringBuilder where=new StringBuilder(" where 1=1 ");MapSqlParameterSource p=new MapSqlParameterSource().addValue("limit",limit).addValue("offset",(page-1)*limit);if(operation!=null&&operation.matches("OT0[1-5]")){where.append(" and operation=:operation ");p.addValue("operation",operation);}Integer total=jdbc.queryForObject("select count(*) from tcra_snapshot_logs"+where,p,Integer.class);List<Map<String,Object>>items=jdbc.queryForList("""
                select id::text as id,operation,date_from as "dateFrom",date_to as "dateTo",total_events as "totalEvents",response,status,error,sent_at as "sentAt",created_at as "createdAt"
                from tcra_snapshot_logs
                """+where+" order by created_at desc limit :limit offset :offset",p);return ResponseEntity.ok(Map.of("items",items,"total",total==null?0:total,"page",page,"limit",limit));}
    private AuthenticatedUser user(Authentication a){return a!=null&&a.getPrincipal() instanceof AuthenticatedUser u?u:null;}private ResponseEntity<?>unauth(){return ResponseEntity.status(401).body(Map.of("error","Unauthorized"));}private ResponseEntity<?>forbidden(){return ResponseEntity.status(403).body(Map.of("error","Forbidden"));}
}
