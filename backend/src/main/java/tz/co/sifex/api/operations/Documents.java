package tz.co.sifex.api.operations;

import tz.co.sifex.api.security.SigningPin;
import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.time.*;
import java.util.*;

@RestController
@RequestMapping("/api/v2")
public class Documents {
    private static final Map<String, String> PREFIX =
            Map.ofEntries(
                    Map.entry("QUOTE", "QTE"),
                    Map.entry("BOOKING", "BKG"),
                    Map.entry("HAWB", "HAWB"),
                    Map.entry("MAWB", "MAWB"),
                    Map.entry("MANIFEST", "MFT"),
                    Map.entry("COMMERCIAL_INVOICE", "CINV"),
                    Map.entry("CUSTOMER_INVOICE", "INV"),
                    Map.entry("RECEIPT", "RCT"),
                    Map.entry("WAREHOUSE_RECEIPT", "WR"),
                    Map.entry("DELIVERY_NOTE", "DN"),
                    Map.entry("PROOF_OF_DELIVERY", "POD"),
                    Map.entry("CARGO_LABEL", "LBL"),
                    Map.entry("PACKING_LIST", "PKL"),
                    Map.entry("CUSTOM_DOCUMENT", "DOC"),
                    Map.entry("BARCODE_LABEL", "BCL"),
                    Map.entry("QR_LABEL", "QRL"),
                    Map.entry("CONTAINER_MANIFEST", "CMF"),
                    Map.entry("CERTIFICATE_OF_ORIGIN", "COO"),
                    Map.entry("INSURANCE_CERTIFICATE", "INC"));
    private final Records store;

    public Documents(Records store) {
        this.store = store;
    }

    private static final String QUERY =
            """
select d.*,jsonb_build_object('id',g.id,'firstName',g.first_name,'lastName',g.last_name) generated_by,
case when s.id is not null then jsonb_build_object('id',s.id,'firstName',s.first_name,'lastName',s.last_name) end signed_by,
case when t.id is not null then jsonb_build_object('id',t.id,'name',t.name,'code',t.code) end template
from documents d join users g on g.id=d.generated_by_id left join users s on s.id=d.signed_by_id
left join document_templates t on t.id=d.template_id where d.deleted_at is null
""";

    @GetMapping("/documents")
    public Object get(
            @RequestParam Map<String, String> q,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int limit) {
        var p =
                page(page, limit)
                        .addValue("id", q.get("id"))
                        .addValue("entity", q.get("entityType"))
                        .addValue("target", q.get("entityId"))
                        .addValue("type", q.get("documentType"))
                        .addValue("status", q.get("status"))
                        .addValue("cursor", q.get("cursor"));
        if (q.containsKey("id")) return ok(store.one(QUERY + " and d.id=:id::uuid", p));
        if ("templates".equals(q.get("scope")))
            return ok(
                    store.rows(
                            "select * from document_templates where deleted_at is null order by"
                                + " name",
                            p));
        if ("stats".equals(q.get("scope")))
            return ok(
                    Map.of(
                            "total",
                                    store.db.queryForObject(
                                            "select count(*) from documents where deleted_at is"
                                                + " null",
                                            p,
                                            Integer.class),
                            "byType",
                                    store.rows(
                                            "select document_type type,count(*) count from"
                                                + " documents where deleted_at is null group by"
                                                + " document_type",
                                            p),
                            "byStatus",
                                    store.rows(
                                            "select status,count(*) count from documents where"
                                                + " deleted_at is null group by status",
                                            p)));
        String filter =
                " and (:type::text is null or d.document_type::text=:type) and (:status::text is"
                    + " null or d.status::text=:status)";
        if (q.containsKey("entityType") && q.containsKey("entityId"))
            return ok(
                    store.rows(
                            QUERY
                                    + filter
                                    + " and d.entity_type=:entity and d.entity_id=:target::uuid"
                                    + " order by d.created_at desc",
                            p));
        int total =
                store.db.queryForObject(
                        "select count(*) from documents d where d.deleted_at is null" + filter,
                        p,
                        Integer.class);
        int size = (int) p.getValue("limit");
        if (q.containsKey("cursor")) p.addValue("offset", 0);
        var rows =
                store.rows(
                        QUERY
                                + filter
                                + """
 and (:cursor::uuid is null or (d.created_at,d.id)<(select created_at,id from documents where id=:cursor::uuid))
 order by d.created_at desc,d.id desc limit :limit offset :offset
""",
                        p.addValue("limit", size + 1));
        var result = new HashMap<String, Object>();
        result.put("documents", rows.stream().limit(size).toList());
        result.put("total", total);
        result.put("hasMore", rows.size() > size);
        if (rows.size() > size) result.put("nextCursor", rows.get(size - 1).get("id"));
        return ok(result);
    }

    @PostMapping("/documents")
    @Transactional
    public Object update(
            @AuthenticationPrincipal AuthenticatedUser user,
            @RequestBody Map<String, Object> body) {
        var p =
                param("actor", user.userId())
                        .addValue("id", body.get("documentId"))
                        .addValue("type", body.get("documentType"));
        String action = Objects.toString(body.get("action"), "");
        Map<String, Object> doc;
        switch (action) {
            case "generate" -> {
                String type = (String) body.get("documentType");
                require(type != null && PREFIX.containsKey(type));
                store.rows("select pg_advisory_xact_lock(hashtext(:type))", p);
                int serial =
                        store.db.queryForObject(
                                "select count(*)+1 from documents where document_type::text=:type",
                                p,
                                Integer.class);
                var values = new HashMap<>(body);
                values.remove("templateId");
                if (body.get("templateCode") != null)
                    values.put(
                            "templateId",
                            store.one(
                                            "select id from document_templates where deleted_at is"
                                                + " null and code=:code",
                                            param("code", body.get("templateCode")))
                                    .get("id"));
                values.put(
                        "documentNumber",
                        PREFIX.get(type) + "-" + String.format(Locale.ROOT, "%06d", serial));
                values.put("generatedById", user.userId());
                values.put("status", "GENERATED");
                doc =
                        store.write(
                                "documents",
                                null,
                                values,
                                "documentType documentNumber generatedById status templateId"
                                    + " entityType entityId entityNumber contentData",
                                true);
            }
            case "sign" -> {
                grant(user,"documents.update");
                var signature = SigningPin.verify(store.db, UUID.fromString(user.userId()), body.get("pin"));
                if (signature.denial()!=null) return signature.denial();
                doc =
                        store.one(
                                """
update documents set signature=:signature,signed_by_id=:actor::uuid,signed_at=now(),status='SIGNED',updated_at=now()
where id=:id::uuid and deleted_at is null and status='GENERATED' returning *
""",
                                p.addValue("signature", signature.image()));
            }
            case "newVersion" -> {
                doc =
                        store.one(
                                """
update documents set content_data=coalesce(content_data,'{}'::jsonb)||:content::jsonb,
version=version+1,metadata=coalesce(metadata,'{}'::jsonb)||jsonb_build_object('lastVersion',version+1),
generated_by_id=:actor::uuid,generated_at=now(),updated_at=now(),status='GENERATED',
signed_by_id=null,signed_at=null,signature=null where id=:id::uuid and deleted_at is null returning *
""",
                                p.addValue(
                                        "content",
                                        store.mapper.writeValueAsString(
                                                body.getOrDefault("contentData", Map.of()))));
            }
            default -> {
                return ResponseEntity.badRequest().build();
            }
        }
        store.audit(user, "Document", doc.get("id"), action);
        store.db.update(
                """
insert into activity_feed_entries(event_type,title,entity_type,entity_id,entity_number,user_id,user_name,metadata)
select :event,:title,d.entity_type,d.entity_id,coalesce(d.entity_number,d.document_number),u.id,
concat(u.first_name,' ',u.last_name),jsonb_build_object('documentId',d.id,'documentType',d.document_type,'documentNumber',d.document_number)
from documents d,users u where d.id=:doc and u.id=:actor::uuid
""",
                p.addValue(
                                "event",
                                action.equals("sign") ? "DOCUMENT_SIGNED" : "DOCUMENT_GENERATED")
                        .addValue(
                                "title",
                                "Document " + doc.get("documentNumber") + " · " + doc.get("status"))
                        .addValue("doc", doc.get("id")));
        return action.equals("generate")
                ? created(Map.of("id", doc.get("id")))
                : ok(Map.of("success", true));
    }
}
