package tz.co.sifex.api.operations;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.ObjectMapper;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@EnabledIfEnvironmentVariable(named = "SIFEX_TEST_JDBC_URL", matches = "jdbc:postgresql:.*")
class MigratedRoutesTest {
    private final DriverManagerDataSource source =
            new DriverManagerDataSource(System.getenv("SIFEX_TEST_JDBC_URL"));
    private final JdbcTemplate db = new JdbcTemplate(source);
    private final Records store =
            new Records(new NamedParameterJdbcTemplate(source), new ObjectMapper());
    private final UUID driver = UUID.randomUUID(),
            receiver = UUID.randomUUID(),
            house = UUID.randomUUID();
    private final AuthenticatedUser user =
            new AuthenticatedUser(
                    driver.toString(), "test@example.test", List.of(), List.of(), null, null, null);

    private void fixture(Runnable test) {
        new TransactionTemplate(new DataSourceTransactionManager(source))
                .executeWithoutResult(
                        tx -> {
                            tx.setRollbackOnly();
                            db.update(
                                    "insert into"
                                        + " users(id,email,password,first_name,last_name,updated_at)"
                                        + " values(?,?,'unused','Test','User',now())",
                                    driver,
                                    driver + "@example.test");
                            db.update(
                                    "insert into customers(id,name,code,updated_at)"
                                        + " values(?,'Receiver',?,now())",
                                    receiver,
                                    receiver.toString());
                            db.update(
                                    """
insert into house_awbs(id,house_awb_number,tracking_number,shipper_id,receiver_id,payment_mode,
shipment_type,hs_code,origin_country,destination_country,updated_at)
values(?,?,?,?,?,'CC','HKG_HONGKONG','test','HK','TZ',now())
""",
                                    house,
                                    house.toString(),
                                    house.toString(),
                                    receiver,
                                    receiver);
                            test.run();
                        });
    }

    @Test
    void paymentRejectsWrongAmountAndIgnoresDuplicate() {
        fixture(
                () -> {
                    var service = new Providers(store);
                    UUID id = UUID.randomUUID();
                    db.update(
                            """
insert into billing_records(id,customer_id,house_awb_id,status,total_amount,paid_amount,remaining_amount,currency,updated_at)
values(?,?,?,'PARTIAL_PAID',100,30,70,'TZS',now())
""",
                            id,
                            receiver,
                            house);
                    var wrong = new Providers.Payment(id, id.toString(), "CARD", 100);
                    assertEquals(
                            409,
                            ((ResponseEntity<?>) service.receive(wrong)).getStatusCode().value());
                    var valid = new Providers.Payment(id, id.toString(), "CARD", 70);
                    assertEquals(Map.of("status", "ok"), service.receive(valid));
                    assertEquals(Map.of("status", "ok"), service.receive(valid));
                    assertEquals(
                            1,
                            db.queryForObject(
                                    "select count(*) from payments where billing_record_id=?",
                                    Integer.class,
                                    id));
                    assertEquals(
                            "PAID",
                            db.queryForObject(
                                    "select billing_status from house_awbs where id=?",
                                    String.class,
                                    house));
                });
    }

    @Test
    void lostResponseDoesNotRepeatTransition() {
        fixture(() -> {
            UUID task = UUID.randomUUID(), key = UUID.randomUUID();
            db.update("insert into delivery_tasks(id,task_number,house_awb_id,created_by_id,status,updated_at) values(?,?,?,?,'STARTED',now())",
                    task,task.toString(),house,driver);
            var service = new tz.co.sifex.api.workflow.WorkflowService(store.db);
            var actor = new AuthenticatedUser(driver.toString(),"test@example.test",List.of(),List.of("delivery.update"),null,null,null);
            for (int attempt = 0; attempt < 2; attempt++) {
                var result = service.execute("DeliveryTask", task.toString(), "ARRIVE_AT_DESTINATION", actor, Map.of(), key);
                assertEquals("ARRIVED",result.get("newStatus"));
                assertEquals(key.toString(),result.get("auditLogId"));
                assertEquals(attempt == 1,Boolean.TRUE.equals(result.get("replayed")));
            }
            assertThrows(IllegalArgumentException.class, () -> service.execute("DeliveryTask", task.toString(), "START_DELIVERY", actor, Map.of(), key));
            assertEquals(1,db.queryForObject("select count(*) from audit_logs where entity_id=?",Integer.class,task));
        });
    }

    @Test
    void onlyAssignedPartiesSeeTheirOwnPinInSequence() {
        fixture(
                () -> {
                    UUID task = UUID.randomUUID(), rider = UUID.randomUUID();
                    db.update(
                            "insert into riders(id,user_id,updated_at) values(?,?,now())",
                            rider,
                            driver);
                    db.update(
                            "insert into"
                                + " delivery_tasks(id,task_number,house_awb_id,assigned_rider_id,created_by_id,status,updated_at)"
                                + " values(?,?,?,?,?,'ARRIVED',now())",
                            task,
                            task.toString(),
                            house,
                            rider,
                            driver);
                    var workflow=new tz.co.sifex.api.workflow.WorkflowService(store.db);
                    var manager=new AuthenticatedUser(driver.toString(),"test@example.test",List.of("ADMIN"),List.of(),null,null,null);
                    var auth=new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(manager,null,List.of());
                    var tasks=new tz.co.sifex.api.delivery.DeliveryTaskController(store.db,workflow);
                    for (String status:List.of("DELIVERED","COMPLETED")){
                        assertEquals(403,tasks.patch(task.toString(),Map.of("status",status),auth).getStatusCode().value());
                    }
                    assertThrows(SecurityException.class,()->workflow.execute("DeliveryTask",task.toString(),"CONFIRM_DELIVERY",manager,Map.of()));
                    assertThrows(SecurityException.class,()->workflow.execute("BillingRecord",house.toString(),"RECEIVE_PAYMENT",manager,Map.of()));
                    assertEquals("ARRIVED",db.queryForObject("select status from delivery_tasks where id=?",String.class,task));
                    var service = new Handoff(store, null);
                    var issue = new Handoff.Request(house, "issue", null, null);
                    assertEquals(
                            403,
                            ((ResponseEntity<?>)
                                            service.handle(
                                                    issue, true, UUID.randomUUID().toString()))
                                    .getStatusCode()
                                    .value());
                    var qr = (Map<?, ?>) service.handle(issue, true, receiver.toString());
                    var scan = new Handoff.Request(task, "scan", "sifex:" + qr.get("token"), null);
                    var first = (Map<?, ?>) service.handle(scan, false, driver.toString());
                    assertEquals("driver", first.get("stage"));
                    assertEquals(
                            409,
                            ((ResponseEntity<?>) service.handle(scan, false, driver.toString()))
                                    .getStatusCode()
                                    .value());
                    var read = new Handoff.Request(house, "status", null, null);
                    assertNull(
                            ((Map<?, ?>) service.handle(read, true, receiver.toString()))
                                    .get("pin"));
                    service.handle(
                            new Handoff.Request(task, "confirm", (String) first.get("pin"), null),
                            false,
                            driver.toString());
                    assertNull(
                            ((Map<?, ?>)
                                            service.handle(
                                                    new Handoff.Request(task, "status", null, null),
                                                    false,
                                                    driver.toString()))
                                    .get("pin"));
                    var second = (Map<?, ?>) service.handle(read, true, receiver.toString());
                    assertEquals("receiver", second.get("stage"));
                    assertEquals(
                            Map.of("stage", "done"),
                            service.handle(
                                    new Handoff.Request(
                                            house, "confirm", (String) second.get("pin"), null),
                                    true,
                                    receiver.toString()));
                    assertEquals(
                            "DELIVERED",
                            db.queryForObject(
                                    "select status from delivery_tasks where id=?",
                                    String.class,
                                    task));
                });
    }

    @Test
    void documentAndJobLifecycle() {
        fixture(
                () -> {
                    var docs = new Documents(store);
                    var cmd =
                            new HashMap<String, Object>(
                                    Map.of(
                                            "action",
                                            "generate",
                                            "documentType",
                                            "HAWB",
                                            "entityType",
                                            "HouseAWB",
                                            "entityId",
                                            house));
                    docs.update(user, cmd);
                    UUID id =
                            db.queryForObject(
                                    "select id from documents where entity_id=?",
                                    UUID.class,
                                    house);
                    var signer=new AuthenticatedUser(driver.toString(),"test@example.test",List.of(),List.of("documents.update"),null,null,null);
                    var sign=Map.<String,Object>of("action","sign","documentId",id,"signature","forged","pin","0123");
                    assertEquals(403,assertThrows(org.springframework.web.server.ResponseStatusException.class,()->docs.update(user,sign)).getStatusCode().value());
                    assertEquals(400,((ResponseEntity<?>)docs.update(signer,Map.of("action","sign","documentId",id,"signature","forged"))).getStatusCode().value());
                    assertEquals(403,((ResponseEntity<?>)docs.update(signer,sign)).getStatusCode().value());
                    db.update("update users set status='ACTIVE',signature_pin=?,signature_image='stored' where id=?",new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder(4).encode("0123"),driver);
                    db.update("insert into staff_mfa(user_id,encrypted_secret) values(?,'test')",driver);
                    docs.update(signer,sign);
                    assertEquals("stored",db.queryForObject("select signature from documents where id=?",String.class,id));
                    assertEquals(driver,db.queryForObject("select signed_by_id from documents where id=?",UUID.class,id));
                    docs.update(
                            user,
                            Map.of(
                                    "action",
                                    "newVersion",
                                    "documentId",
                                    id,
                                    "contentData",
                                    Map.of("revision", 2)));
                    assertEquals(
                            2,
                            db.queryForObject(
                                    "select version from documents where id=? and signature is"
                                        + " null",
                                    Integer.class,
                                    id));
                    var work = new WorkController(store);
                    work.job(
                            user,
                            new HashMap<>(
                                    Map.of(
                                            "action",
                                            "create",
                                            "queueName",
                                            house.toString(),
                                            "jobType",
                                            "SLA_CHECK")));
                    work.job(user, Map.of("action", "process", "queueName", house.toString()));
                    assertEquals(
                            "COMPLETED",
                            db.queryForObject(
                                    "select status from background_jobs where queue_name=?",
                                    String.class,
                                    house.toString()));
                });
    }

    @Test
    void acceptsOneMasterHouseAndParcelAndPreventsInvalidDates() {
        fixture(
                () -> {
                    db.update(
                            "insert into branches(id,name,code,updated_at) values(?,?,?,now())",
                            house,
                            house.toString(),
                            house.toString());
                    for (String code : List.of("HKG", "DAR")) {
                        db.update(
                                """
insert into stations(name,code,type,branch_id,updated_at) values(?,?::"StationCode",'AIRPORT',?,now())
on conflict(code) do update set is_active=true,deleted_at=null
""",
                                code,
                                code,
                                house);
                    }
                    db.update("update system_settings set operational_stations='{}'");
                    db.update(
                            """
insert into awb_types(code,name,label,updated_at) values('HKG_HONGKONG','Test','Test',now())
on conflict(code) do update set is_active=true,deleted_at=null
""");
                    var cmd = new HashMap<String, Object>();
                    cmd.put("shipmentType", "HKG_HONGKONG");
                    cmd.put(
                            "originStationId",
                            db.queryForObject(
                                    "select id::text from stations where code='HKG'",
                                    String.class));
                    cmd.put(
                            "destinationStationId",
                            db.queryForObject(
                                    "select id::text from stations where code='DAR'",
                                    String.class));
                    cmd.put("dateReceived", "2026-01-05");
                    cmd.put("expectedArrivalDate", "2026-01-01");
                    cmd.put("hsCode", "test");
                    cmd.put("originCountry", "HK");
                    cmd.put("destinationCountry", "TZ");
                    cmd.put("paymentMode", "CC");
                    cmd.put("customsValue", 20);
                    cmd.put("sender", Map.of("name", "Sender", "address", "Test"));
                    cmd.put("receiver", Map.of("name", "Receiver", "address", "Test"));
                    cmd.put(
                            "parcels",
                            List.of(
                                    new HashMap<>(
                                            Map.of(
                                                    "quantity",
                                                    2,
                                                    "description",
                                                    "Sample",
                                                    "length",
                                                    30,
                                                    "width",
                                                    20,
                                                    "height",
                                                    10,
                                                    "actualWeight",
                                                    1,
                                                    "hsCode",
                                                    "sample",
                                                    "packageType",
                                                    "Box"))));
                    var intake = new Intake(store);
                    assertThrows(
                            org.springframework.web.server.ResponseStatusException.class,
                            () -> intake.accept(user, cmd));
                    cmd.put("expectedArrivalDate", "2026-01-06");
                    var response = (ResponseEntity<?>) intake.accept(user, cmd);
                    assertEquals(201, response.getStatusCode().value());
                    assertEquals(
                            1,
                            db.queryForObject(
                                    """
select count(*) from master_awbs m join house_awbs h on h.master_awb_id=m.id
join parcels p on p.house_awb_id=h.id where m.created_by_id=? and h.pieces=2 and h.chargeable_weight=2
""",
                                    Integer.class,
                                    driver));
                    verifyWarehouseStorage();
                    verifyBatches(db.queryForObject("select id from master_awbs where created_by_id=?",UUID.class,driver));
                });
    }

    private void verifyBatches(UUID master) {
        var service = new tz.co.sifex.api.workflow.WorkflowService(store.db);
        var customs = new AuthenticatedUser(driver.toString(),"test@example.test",List.of(),List.of("customs.update","warehouse.receive"),null,null,null);
        var first=db.queryForObject("select id from house_awbs where master_awb_id=?",UUID.class,master);
        db.update("update master_awbs set workflow_status='UNDER_CLEARANCE', workflow_stage='IMPORT' where id=?",master);
        db.update("update house_awbs set master_awb_id=?,workflow_status='UNDER_CLEARANCE',workflow_stage='IMPORT' where id in (?,?)",master,first,house);
        var cmd=Map.<String,Object>of("houseIds",List.of(first.toString()));
        var id=master.toString();
        assertThrows(IllegalArgumentException.class,()->service.execute("MasterAWB",id,"RELEASE_CLEARANCE",customs,Map.of()));
        assertThrows(SecurityException.class,()->service.execute("MasterAWB",id,"RELEASE_CLEARANCE",user,cmd));
        service.execute("MasterAWB",id,"RELEASE_CLEARANCE",customs,cmd);
        assertThrows(IllegalArgumentException.class,()->service.execute("MasterAWB",id,"RELEASE_CLEARANCE",customs,cmd));
        service.execute("MasterAWB",id,"RECEIVE_INTO_WAREHOUSE",customs,Map.of("batch",1));
        assertEquals("UNDER_CLEARANCE",db.queryForObject("select workflow_status from master_awbs where id=?",String.class,master));
        assertEquals("UNDER_CLEARANCE",db.queryForObject("select workflow_status from house_awbs where id=?",String.class,house));
        service.execute("MasterAWB",id,"RELEASE_CLEARANCE",customs,Map.of("houseIds",List.of(house.toString())));
        assertEquals("WAREHOUSE",db.queryForObject("select workflow_status from house_awbs where id=?",String.class,first));
        assertEquals("RELEASED",db.queryForObject("select workflow_status from master_awbs where id=?",String.class,master));
        service.execute("MasterAWB",id,"RECEIVE_INTO_WAREHOUSE",customs,Map.of("batch",2));
        assertEquals("WAREHOUSE",db.queryForObject("select workflow_status from master_awbs where id=?",String.class,master));
    }

    private void verifyWarehouseStorage() {
        UUID master = db.queryForObject("select id from master_awbs where created_by_id=?",UUID.class,driver);
        UUID zone = UUID.randomUUID(), shelf = UUID.randomUUID(), request = UUID.randomUUID();
        db.update("update master_awbs set workflow_status='WAREHOUSE', workflow_stage='WAREHOUSE' where id=?",master);
        db.update("insert into warehouse_zones(id,station_id,code,name,type,updated_at) select ?,origin_station_id,?,'Test','STORAGE',now() from master_awbs where id=?",zone,zone.toString(),master);
        db.update("insert into storage_locations(id,zone_id,code,barcode,max_weight,updated_at) values(?,?,'S1',?,0.01,now())",shelf,zone,shelf.toString());
        var service = new tz.co.sifex.api.workflow.WorkflowService(store.db);
        var controller = new tz.co.sifex.api.workflow.WorkflowController(service);
        var staff = new AuthenticatedUser(driver.toString(),"staff@example.invalid",List.of(),List.of("warehouse.view","warehouse.update"),null,null,null);
        var auth = new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(staff,null,List.of());
        var input = new HashMap<String,Object>();
        input.put("entityType","MasterAWB");
        input.put("entityId",master.toString());
        input.put("action","ASSIGN_SHELF");
        input.put("requestId",request.toString());
        assertEquals(400, controller.handle(input,auth).getStatusCode().value());
        input.put("locationId",shelf.toString());
        assertEquals(400, controller.handle(input,auth).getStatusCode().value());
        db.update("update warehouse_zones set station_id=(select destination_station_id from master_awbs where id=?) where id=?", master,zone);
        assertEquals(400, controller.handle(input,auth).getStatusCode().value());
        assertEquals("WAREHOUSE",db.queryForObject("select workflow_status from master_awbs where id=?",String.class,master));
        db.update("update storage_locations set max_weight=100 where id=?",shelf);
        assertEquals(200,controller.handle(input,auth).getStatusCode().value());
        assertEquals(200,controller.handle(input,auth).getStatusCode().value());
        assertEquals(1, db.queryForObject("""
                select count(*) from warehouse_inventory i join house_awbs h on i.house_awb_id=h.id
                where i.master_awb_id=? and i.storage_location_id=? and i.status='RACKED' and h.workflow_status='STORED'
                and i.quantity=h.pieces and i.weight=h.weight and i.volume=h.volume
                """,Integer.class,master,shelf));
        assertEquals(shelf.toString(),db.queryForObject("select metadata->'metadata'->>'locationId' from audit_logs where id=?",String.class,request));
    }

    @Test
    void integrationQueuesUseSpringAndDoNotContactProviders() {
        fixture(
                () -> {
                    var sms = new Messaging(store);
                    var created =
                            (Map<?, ?>)
                                    sms.create(
                                            new HashMap<>(
                                                    Map.of(
                                                            "userId",
                                                            driver,
                                                            "message",
                                                            "Test",
                                                            "phoneNumber",
                                                            "123456789")));
                    UUID id = (UUID) created.get("id");
                    var claim = new Messaging.Claim(id);
                    assertEquals(1, ((List<?>) sms.claim(claim)).size());
                    assertTrue(((List<?>) sms.claim(claim)).isEmpty());
                    sms.result(Map.of("id", id, "status", "SENT", "messageId", "test"));
                    assertEquals(
                            "SENT",
                            db.queryForObject(
                                    "select status from sms_history where id=?", String.class, id));
                    var queue = new Outbox(store);
                    var data =
                            Map.<String, Object>of(
                                    "houseAWBId",
                                    house,
                                    "trackingNumber",
                                    house.toString(),
                                    "eventType",
                                    "ACCEPTED",
                                    "operation",
                                    "OT01",
                                    "payload",
                                    Map.of(
                                            "eventsList",
                                            List.of(
                                                    Map.of(
                                                            "msgInfo",
                                                            Map.of(
                                                                    "operationCode",
                                                                    "OT01",
                                                                    "msgId",
                                                                    house.toString())))));
                    queue.enqueue(data);
                    assertEquals(Map.of("duplicate", true), queue.enqueue(data));
                    assertEquals(
                            1,
                            ((List<?>) queue.shipments(new Outbox.Batch(List.of(house), false)))
                                    .size());
                    assertEquals(
                            1,
                            ((List<?>) queue.payloads(new Outbox.Lookup(house, null, null, null)))
                                    .size());
                });
    }
}
