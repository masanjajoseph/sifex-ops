package tz.co.sifex.api.portal;

import org.springframework.http.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import tools.jackson.databind.ObjectMapper;

import tz.co.sifex.api.billing.BillingController;

import java.util.*;

@RestController
@RequestMapping("/internal/customer")
public class PortalController {
    private final NamedParameterJdbcTemplate db;
    private final CustomerSessions sessions;
    private final BillingController invoices;
    private final ObjectMapper mapper;

    public PortalController(
            NamedParameterJdbcTemplate db,
            CustomerSessions sessions,
            BillingController invoices,
            ObjectMapper mapper) {
        this.db = db;
        this.sessions = sessions;
        this.invoices = invoices;
        this.mapper = mapper;
    }

    public record Query(
            String token, UUID id, String search, String status, Map<String, Object> body) {}

    private MapSqlParameterSource params(Query q) {
        return new MapSqlParameterSource("customer", sessions.require(q.token()).get("id"))
                .addValue("id", q.id())
                .addValue("status", q.status())
                .addValue("search", q.search());
    }

    private List<Map<String, Object>> list(String sql, MapSqlParameterSource p, String... json) {
        var items = db.queryForList(sql, p);
        for (var item : items)
            for (String key : json)
                if (item.get(key) != null)
                    item.put(key, mapper.readValue(item.get(key).toString(), Object.class));
        return items;
    }

    @PostMapping("/stations")
    public Object stations() {
        return Map.of(
                "success",
                true,
                "data",
                db.queryForList(
                        "select id,code,name,city,country,type::text as type from stations where"
                            + " deleted_at is null order by name",
                        Map.of()));
    }

    @PostMapping("/dashboard")
    public Object dashboard(@RequestBody Query q) {
        var p = params(q);
        var data =
                db.queryForMap(
                        """
select count(*) as "totalShipments",count(*) filter(where created_at>=current_date) as "arrivedToday",
  count(*) filter(where workflow_status in ('IN_TRANSIT','DISPATCHED')) as "inTransit",
  count(*) filter(where workflow_status in ('DRAFT','VALIDATED','HAWB_GENERATED','MAWB_ASSIGNED','MANIFEST_CREATED','FLIGHT_ASSIGNED')) as "atOrigin",
  count(*) filter(where workflow_status in ('RECEIVED','VERIFIED','WAREHOUSE_RECEIVING')) as customs,
  count(*) filter(where workflow_status in ('AWAITING_STORAGE','STORED')) as "inStore",
  count(*) filter(where workflow_status in ('WAITING_PAYMENT','PAID','WAITING_ASSIGNMENT','ASSIGNED','STARTED','ARRIVED')) as "outForDelivery",
  count(*) filter(where workflow_status in ('DELIVERED','COMPLETED')) as delivered
from house_awbs where :customer in (receiver_id,shipper_id) and deleted_at is null
""",
                        p);
        data.putAll(
                db.queryForMap(
                        """
select count(*) as "totalInvoices",count(*) filter(where status='WAITING_PAYMENT') as "unpaidInvoices",
 coalesce(sum(remaining_amount) filter(where status='WAITING_PAYMENT'),0) as "totalOutstanding",
 coalesce(sum(total_amount),0) as "totalInvoiced"
from billing_records where customer_id=:customer and deleted_at is null
""",
                        p));
        data.put("outstandingCount", data.get("unpaidInvoices"));
        return Map.of("data", data);
    }

    @PostMapping("/shipments")
    public Object shipments(@RequestBody Query q) {
        var p = params(q);
        var rows =
                list(
                        """
select h.id,h.house_awb_number as "houseAWBNumber",h.tracking_number as "trackingNumber",
 h.master_awb_id as "masterAWBId",h.workflow_status as "workflowStatus",h.pieces,h.weight,h.description,
 h.shipment_type::text as "shipmentType",h.created_at as "createdAt",h.chargeable_weight as "chargeableWeight",
 json_build_object('name',s.name) as shipper,json_build_object('name',r.name) as receiver,
 case when m.id is not null then json_build_object('awbNumber',m.awb_number,'trackingNumber',m.tracking_number,
  'awbPieces',m.awb_pieces,'awbWeight',m.awb_weight,'workflowStatus',m.workflow_status,
  'originStation',json_build_object('name',o.name,'code',o.code),
  'destinationStation',json_build_object('name',d.name,'code',d.code)) end as "masterAWB"
from house_awbs h left join master_awbs m on m.id=h.master_awb_id
 left join stations o on o.id=m.origin_station_id left join stations d on d.id=m.destination_station_id
 join customers s on s.id=h.shipper_id join customers r on r.id=h.receiver_id
where :customer in (h.shipper_id,h.receiver_id) and h.deleted_at is null
  and (:id::uuid is null or h.id=:id)
  and (:status::text is null or h.workflow_status=:status)
  and (:search::text is null or strpos(lower(h.house_awb_number),lower(:search))>0
    or strpos(lower(m.awb_number),lower(:search))>0 or strpos(lower(h.tracking_number),lower(:search))>0)
order by h.created_at desc limit 50
""",
                        p,
                        "masterAWB",
                        "shipper",
                        "receiver");
        if (q.id() == null) return Map.of("data", rows);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        var row = rows.getFirst();
        p.addValue("master", row.get("masterAWBId"));
        row.put(
                "timeline",
                db.queryForList(
                        """
select id,coalesce(new_status,event_type) as "newStatus",event_type as "eventType",created_at as "createdAt"
from shipment_timeline where (aggregate_type='HouseAWB' and aggregate_id=:id
   and (visibility='CUSTOMER' or new_status='ACCEPTED'))
  or (aggregate_type='MasterAWB' and aggregate_id=:master and new_status in
   ('LOADED','MANIFESTED','DEPARTED','IN_TRANSIT','ARRIVED','UNDER_CLEARANCE','RELEASED','WAREHOUSE','STORED'))
order by created_at
""",
                        p));
        row.put(
                "billingRecords",
                db.queryForList(
                        """
select invoice_label(invoice_number) as "invoiceNumber",invoice_version as "invoiceVersion", id,status::text as status,total_amount as "totalAmount",currency,paid_amount as "paidAmount",
 remaining_amount as "remainingAmount",created_at as "createdAt" from billing_records
where customer_id=:customer and house_awb_id=:id and deleted_at is null
""",
                        p));
        var statuses =
                db.queryForList(
                        """
select status::text from delivery_tasks where house_awb_id=:id and deleted_at is null
and status in ('ASSIGNED','STARTED','ARRIVED','DELIVERED','COMPLETED') order by updated_at desc limit 1
""",
                        p,
                        String.class);
        if (!statuses.isEmpty()) row.put("workflowStatus", statuses.getFirst());
        return Map.of("data", row);
    }

    @PostMapping("/invoices")
    public ResponseEntity<?> bills(@RequestBody Query q) {
        var p = params(q);
        if (q.id() != null) return invoices.invoice(q.id(), (UUID) p.getValue("customer"));
        var rows =
                list(
                        """
select invoice_label(b.invoice_number) as "invoiceNumber",b.invoice_version as "invoiceVersion", b.id,b.status::text as status,b.total_amount as "totalAmount",b.currency,b.paid_amount as "paidAmount",
  b.remaining_amount as "remainingAmount",b.created_at as "createdAt",b.signed_at as "signedAt",
  case when h.id is not null then json_build_object('houseAWBNumber',h.house_awb_number) end as "houseAWB",
  coalesce((select json_agg(json_build_object('type',type,'amount',amount,'description',description))
     from billing_charges where billing_record_id=b.id),'[]') as "billingCharges",
  coalesce((select json_agg(json_build_object('amount',amount,'paymentMethod',payment_method,'paymentDate',payment_date))
     from payments where billing_record_id=b.id),'[]') as payments
from billing_records b left join house_awbs h on h.id=b.house_awb_id
where b.customer_id=:customer and b.deleted_at is null and (:status::text is null or b.status::text=:status)
order by b.created_at desc limit 50
""",
                        p,
                        "houseAWB",
                        "payments",
                        "billingCharges");
        return ResponseEntity.ok(Map.of("data", rows));
    }

    @PostMapping("/documents")
    public Object docs(@RequestBody Query q) {
        return Map.of(
                "data",
                list(
                        """
select d.id,d.title,d.document_type::text as "documentType",d.document_number as "documentNumber",
 d.file_url as "fileUrl",d.mime_type as "mimeType",d.created_at as "createdAt",
 json_build_object('houseAWBNumber',h.house_awb_number) as "houseAWB"
from documents d join house_awbs h on d.entity_id=h.id and d.entity_type='HouseAWB'
where d.deleted_at is null and h.deleted_at is null and :customer in (h.shipper_id,h.receiver_id)
order by d.created_at desc limit 100
""",
                        params(q),
                        "houseAWB"));
    }

    @PostMapping("/support")
    public ResponseEntity<?> support(@RequestBody Query q) {
        var p = params(q);
        if (q.body() == null)
            return ResponseEntity.ok(
                    Map.of(
                            "data",
                            db.queryForList(
                                    """
select id,status,message,response,created_at as "createdAt" from support_tickets
where customer_id=:customer order by created_at desc limit 20
""",
                                    p)));
        if (!(q.body().get("message") instanceof String msg)
                || msg.isBlank()
                || msg.length() > 5000)
            return ResponseEntity.badRequest().body(Map.of("error", "Message required"));
        return ResponseEntity.status(201)
                .body(
                        Map.of(
                                "data",
                                db.queryForMap(
                                        """
insert into support_tickets(customer_id,message,status,updated_at) values(:customer,:message,'OPEN',now())
returning id,message,status,created_at as "createdAt"
""",
                                        p.addValue("message", msg))));
    }

    @PostMapping("/quotes")
    public ResponseEntity<?> quotes(@RequestBody Query q) {
        var p = params(q);
        String fields =
                """
id,quote_number as "quoteNumber",status,description,shipment_type::text as "shipmentType",
pieces,weight,volume,total_amount as "totalAmount",currency,created_at as "createdAt",valid_until as "validUntil"
""";
        if (q.body() == null)
            return ResponseEntity.ok(
                    Map.of(
                            "success",
                            true,
                            "data",
                            db.queryForList(
                                    "select "
                                            + fields
                                            + " from quotation_requests where customer_id=:customer"
                                            + " and deleted_at is null order by created_at desc"
                                            + " limit 20",
                                    p)));
        for (String key :
                List.of(
                        "shipperName",
                        "shipperCompany",
                        "shipperAddress",
                        "shipperPhone",
                        "shipperEmail",
                        "shipmentType",
                        "description",
                        "originStationId",
                        "destinationStationId")) {
            Object v = q.body().get(key);
            p.addValue(key, v == null || v.toString().isBlank() ? null : v.toString());
        }
        for (String key :
                List.of(
                        "pieces",
                        "weight",
                        "volume",
                        "chargeableWeight",
                        "length",
                        "width",
                        "height")) {
            try {
                double n = Double.parseDouble(String.valueOf(q.body().getOrDefault(key, 0)));
                if (!Double.isFinite(n)
                        || n < 0
                        || n > 1e9
                        || ("pieces".equals(key) && n != Math.floor(n)))
                    throw new NumberFormatException();
                p.addValue(key, n);
            } catch (NumberFormatException e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            }
        }
        p.addValue(
                "number",
                "QR-" + UUID.randomUUID().toString().substring(0, 12).toUpperCase(Locale.ROOT));
        var quote =
                db.queryForMap(
                        """
insert into quotation_requests(customer_id,quote_number,status,shipper_name,shipper_company,shipper_address,
  shipper_phone,shipper_email,shipment_type,description,pieces,weight,volume,chargeable_weight,length,width,
  height,origin_station_id,destination_station_id,updated_at)
values(:customer,:number,'SUBMITTED',:shipperName,:shipperCompany,:shipperAddress,:shipperPhone,:shipperEmail,
  cast(:shipmentType as "ShipmentType"),:description,:pieces,:weight,:volume,:chargeableWeight,:length,:width,
  :height,:originStationId,:destinationStationId,now()) returning
"""
                                + fields,
                        p);
        return ResponseEntity.status(201).body(Map.of("success", true, "data", quote));
    }

    @PostMapping("/metrics")
    public Object metrics() {
        return Map.of(
                "success",
                true,
                "data",
                db.queryForMap(
                        """
with counts as (
  select (select count(*) from warehouse_inventory where deleted_at is null and status::text<>'DISPATCHED') as stock,
    coalesce(nullif((select sum(capacity) from warehouse_zones where is_active),0),
    (select count(*) from storage_locations where is_active and deleted_at is null)) as capacity
)
select (select count(*) from master_awbs where deleted_at is null and cargo_status::text not in ('DELIVERED','CANCELLED','POD_SIGNED')) as "activeShipments",
  (select count(*) from flights where deleted_at is null and status::text in ('DEPARTED','BOARDING','IN_TRANSIT')) as "flightsInTransit",
  case when capacity>0 then least(100,round(100.0*stock/capacity)) else 0 end as "warehouseCapacity",
  (select coalesce(round(100.0*count(*) filter(where status in ('DELIVERED','COMPLETED'))/nullif(count(*),0),1),0)
   from delivery_tasks where deleted_at is null and status::text<>'CANCELLED') as "deliverySuccess" from counts
""",
                        Map.of()));
    }
}
