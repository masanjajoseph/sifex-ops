package tz.co.sifex.api.workflow;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@Service
public class WorkflowService {
    private final NamedParameterJdbcTemplate jdbc;

    public WorkflowService(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Map<String, Object> getActions(String entityType, String entityId, AuthenticatedUser user) {
        EntityState state = loadState(entityType, entityId, false);
        List<Map<String, Object>> actions = new ArrayList<>();
        for (WorkflowTransitionDef t : WorkflowDefinitions.findFrom(state.status())) {
            if ("RECEIVE_PAYMENT".equals(t.action()) || state.requiresHandoff(t.action())) continue;
            if (user.hasPermission(t.requiredPermission())) {
                actions.add(Map.of(
                        "action", t.action(),
                        "label", labelFor(t.action()),
                        "to", t.to(),
                        "requiresPermission", t.requiredPermission()
                ));
            }
        }
        return Map.of("status", state.status(), "actions", actions);
    }

    @Transactional
    public Map<String, Object> execute(String entityType, String entityId, String action, AuthenticatedUser user, Map<String, Object> metadata) {
        return execute(entityType, entityId, action, user, metadata, null);
    }

    @Transactional
    public Map<String, Object> execute(String entityType, String entityId, String action,
            AuthenticatedUser user, Map<String, Object> metadata, UUID requestId) {
        if ("RECEIVE_PAYMENT".equals(action))
            throw new SecurityException("Use the billing payment endpoint with a signing PIN.");
        return transition(entityType,entityId,action,user,metadata,requestId);
    }

    /** Only invoked after the billing transaction has persisted the payment. */
    @Transactional
    public void recordPayment(String masterId,String billId,String method,AuthenticatedUser user) {
        var p=new MapSqlParameterSource("bill",billId).addValue("master",masterId);
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
            select exists(select 1 from billing_records where id=:bill::uuid and master_awb_id=:master::uuid
            and status='PAID' and remaining_amount=0 and signed_by_id is not null and deleted_at is null)
            """,p,Boolean.class))) throw new SecurityException("Confirmed payment required.");
        transition("MasterAWB",masterId,"RECEIVE_PAYMENT",user,Map.of("billingRecordId",billId,"paymentMethod",method),null);
    }

    // The audit row commits atomically with the transition. Only acknowledge the same
    // actor, record and action, even when the response to the first attempt was lost.
    Optional<Map<String,Object>> receipt(UUID requestId, String type, String id, String action, AuthenticatedUser user) {
        if (requestId == null) return Optional.empty();
        var params = new MapSqlParameterSource("id", requestId).addValue("actor", user.userId())
                .addValue("entity", type).addValue("record", id).addValue("action", action);
        var rows = jdbc.queryForList("""
                select old_status as "fromStatus", new_status as "newStatus", workflow_stage as "newWorkflowStage",
                       user_id=:actor::uuid and entity=:entity and entity_id=:record::uuid
                       and metadata->>'action'=:action as matches
                from audit_logs where id=:id
                """,params);
        if (rows.isEmpty()) return Optional.empty();
        var result = new LinkedHashMap<>(rows.getFirst());
        if (!Boolean.TRUE.equals(result.remove("matches"))) throw new IllegalArgumentException("Request ID already used");
        result.put("success", true);
        result.put("replayed", true);
        result.put("entityType", type);
        result.put("entityId", id);
        result.put("auditLogId", requestId.toString());
        return Optional.of(result);
    }

    private static final Set<String> RELEASES = Set.of("RELEASE_CLEARANCE","CUSTOMS_RELEASED","RESOLVE_HOLD");
    private static final Set<String> STORAGE = Set.of("RECEIVE_INTO_WAREHOUSE","ASSIGN_SHELF","ASSIGN_BIN");

    // Master lock is held. Scope each transition to the exact membership displayed to the operator.
    private Map<String,Object> batchTransition(String master, String action, EntityState state,
          AuthenticatedUser user, Map<String,Object> metadata, UUID requestId) {
        var p=new MapSqlParameterSource("id",UUID.fromString(master)).addValue("actor",UUID.fromString(user.userId()));
        var houses=jdbc.queryForList("""
            select id,release_batch,workflow_status from house_awbs
            where master_awb_id=:id and deleted_at is null order by id for update
            """,p);
        int last=houses.stream().mapToInt(h->h.get("release_batch")==null?0:(int)h.get("release_batch")).max().orElse(0);
        boolean release=RELEASES.contains(action);
        if(!release && last==0) return null; // Pre-migration warehouse inventory.
        if(!release && !STORAGE.contains(action)){
            if("SEND_TO_DELIVERY".equals(action))throw new IllegalArgumentException("Assign released cargo through warehouse and billing.");
            if("REPORT_HOLD".equals(action))throw new IllegalArgumentException("Finish the remaining clearance before changing the shipment.");
            return null;
        }
        String from=state.status();
        List<UUID> selected;
        int batch;
        if(release){
            if(!(metadata.get("houseIds") instanceof List<?> ids) || ids.isEmpty())
                throw new IllegalArgumentException("Select the House AWBs to release.");
            selected=ids.stream().map(v->UUID.fromString(v.toString())).toList();
            var requested=new HashSet<>(selected);
            if(requested.size()!=selected.size() || houses.stream().filter(h->requested.contains(h.get("id"))
                  && h.get("release_batch")==null && state.status().equals(h.get("workflow_status"))).count()!=selected.size())
                throw new IllegalArgumentException("Selection changed or already released. Refresh the shipment.");
            batch=last+1;
        }else{
            if(metadata.get("batch") == null && last>1) throw new IllegalArgumentException("Select a release batch.");
            batch=metadata.get("batch")==null?1:Integer.parseInt(metadata.get("batch").toString());
            var members=houses.stream().filter(h->Objects.equals(h.get("release_batch"),batch)).toList();
            if(members.isEmpty() || members.stream().map(h->h.get("workflow_status")).distinct().count()!=1)
                throw new IllegalArgumentException("Check the batch status.");
            from=members.getFirst().get("workflow_status").toString();
            selected=members.stream().map(h->(UUID)h.get("id")).toList();
        }
        var step=WorkflowDefinitions.find(from,action).orElseThrow(()->new IllegalArgumentException("Refresh the shipment. This step is no longer available."));
        if(!user.hasPermission(step.requiredPermission()))throw new SecurityException("Missing permission: "+step.requiredPermission());
        String next=step.to(),stage=step.nextStage()!=null?step.nextStage():stageFor(next);
        p.addValue("batch",batch).addValue("houses",selected).addValue("status",next)
            .addValue("stage",stage).addValue("cargo",cargoStatusFor(next,action,from));
        if(release) jdbc.update("update house_awbs set release_batch=:batch,released_at=now(),released_by=:actor where id in (:houses)",p);
        if(action.startsWith("ASSIGN_")) WarehouseStorage.assign(jdbc,"MasterAWB",master,asString(metadata.get("locationId")),batch);
        jdbc.update("""
            update house_awbs set workflow_status=:status,workflow_stage=:stage::"WorkflowStage",
            cargo_status=:cargo::"CargoStatus",updated_at=now() where id in (:houses)
            """,p);
        // Keep the original master at the earliest outstanding step. Never cascade this rollup.
        var rollup=jdbc.queryForMap("""
            select workflow_status,workflow_stage,cargo_status from house_awbs where master_awb_id=:id and deleted_at is null
            order by case when release_batch is null then 0 when workflow_status in ('RELEASED','CUSTOMS_CLEARED') then 1
              when workflow_status in ('WAREHOUSE','WAREHOUSE_RECEIVING','AWAITING_STORAGE') then 2 else 3 end,id limit 1
            """,p);
        jdbc.update("""
            update master_awbs set workflow_status=:workflow_status,workflow_stage=:workflow_stage::"WorkflowStage",
                cargo_status=:cargo_status::"CargoStatus",updated_at=now() where id=:id
            """,new MapSqlParameterSource(rollup).addValue("id",UUID.fromString(master)));
        var old=new EntityState(from,stageFor(from),false);
        String audit=insertAudit("MasterAWB",master,action,step,old,user,metadata,stage,requestId);
        jdbc.update("update audit_logs set metadata=metadata||jsonb_build_object('batch',:batch::int,'houseIds',to_jsonb(array[:houses]::uuid[])) where id=:audit::uuid",p.addValue("audit",audit));
        for(UUID id:selected)insertTimeline("HouseAWB",id.toString(),action,step,old,user,stage);
        if(!state.status().equals(rollup.get("workflow_status")))insertTimeline("MasterAWB",master,action,step,old,user,stage);
        return Map.of("success",true,"entityType","MasterAWB","entityId",master,"newStatus",rollup.get("workflow_status"),
              "newWorkflowStage",rollup.get("workflow_stage"),"batch",batch,"auditLogId",audit);
    }

    private Map<String,Object> transition(String entityType,String entityId,String action,AuthenticatedUser user,Map<String,Object> metadata, UUID requestId) {
        EntityState state = loadState(entityType, entityId, true);
        var prior = receipt(requestId, entityType, entityId, action, user);
        if (prior.isPresent()) return prior.get();
        if(RELEASES.contains(action) || STORAGE.contains(action) || action.equals("REPORT_HOLD") || action.equals("SEND_TO_DELIVERY")){
            if(entityType.equals("MasterAWB")){
                var scoped=batchTransition(entityId,action,state,user,metadata==null?Map.of():metadata,requestId);
                if(scoped!=null)return scoped;
            }else if(entityType.equals("HouseAWB") && Boolean.TRUE.equals(jdbc.queryForObject("select master_awb_id is not null from house_awbs where id=:id::uuid",Map.of("id",entityId),Boolean.class)))
                throw new IllegalArgumentException("Use the master shipment batch.");
        }
        if (state.requiresHandoff(action)) throw new SecurityException("Driver and recipient PINs required.");
        WorkflowTransitionDef transition = WorkflowDefinitions.find(state.status(), action)
                .orElseThrow(() -> new IllegalArgumentException("No valid transition for status " + state.status() + " and action " + action));

        if (!user.hasPermission(transition.requiredPermission())) {
            throw new SecurityException("Missing permission: " + transition.requiredPermission());
        }

        Map<String, Object> actionMetadata = metadata == null ? new HashMap<>() : new HashMap<>(metadata);
        if ("ASSIGN_FLIGHT".equals(action) && "MasterAWB".equals(entityType) && asString(actionMetadata.get("flightId")) == null) {
            String resolvedFlight = resolveFlightId(entityId, actionMetadata);
            if (resolvedFlight != null) actionMetadata.put("flightId", resolvedFlight);
        }

        if ("ACCEPT_HAWB".equals(action) && (!"HouseAWB".equals(entityType) ||
                !Boolean.TRUE.equals(jdbc.queryForObject("""
                    select exists(select 1 from parcels p join house_awbs h on h.id=p.house_awb_id
                      where h.id=:id::uuid and h.master_awb_id is null and h.created_by_id=:actor::uuid
                      and p.actual_weight>0 and p.quantity>0)
                    """, new MapSqlParameterSource("id", entityId).addValue("actor", user.userId()), Boolean.class)))) {
            throw new IllegalArgumentException("A standalone House AWB with a parcel is required.");
        }
        handleSpecialPrechecks(entityType, entityId, action, state, actionMetadata);

        String newStatus = transition.to();
        String newStage = transition.nextStage() != null ? transition.nextStage() : stageFor(newStatus);

        if ("ASSIGN_HAWB".equals(action) && "MasterAWB".equals(entityType)) {
            assignHawbsToMaster(entityId, actionMetadata);
        }

        if ("DeliveryTask".equals(entityType) && "ASSIGN_RIDER".equals(action)) {
            String rider = asString(actionMetadata.get("riderId"));
            int changed = jdbc.update("""
                update delivery_tasks t set assigned_rider_id=r.id, assigned_by_id=:actor::uuid, assigned_at=now()
                from riders r join users u on u.id=r.user_id
                where t.id=:id::uuid and t.status='WAITING_ASSIGNMENT' and t.deleted_at is null
                  and r.id=:rider::uuid and r.is_active and r.deleted_at is null
                  and u.status='ACTIVE' and u.deleted_at is null
                """,new MapSqlParameterSource("actor",user.userId()).addValue("id",entityId).addValue("rider",rider));
            if(changed!=1) throw new IllegalArgumentException("Check assignment and active rider.");
        }
        if ("ASSIGN_SHELF".equals(action) || "ASSIGN_BIN".equals(action)) {
            WarehouseStorage.assign(jdbc, entityType, entityId, asString(actionMetadata.get("locationId")));
        }
        updateStatus(entityType, entityId, newStatus, newStage, transition.hawbToStatus(), action, state.status());
        String auditId = insertAudit(entityType, entityId, action, transition, state, user, actionMetadata, newStage, requestId);
        insertTimeline(entityType, entityId, action, transition, state, user, newStage);

        String manifestNumber = null;
        if ("MasterAWB".equals(entityType)) {
            switch (action) {
                case "GENERATE_MANIFEST" -> manifestNumber = applyManifestSideEffects(entityId, state.status(), actionMetadata);
                case "DEPART_FLIGHT" -> applyDepartureSideEffects(entityId);
                case "ASSIGN_FLIGHT" -> applyFlightToMaster(entityId, actionMetadata);
                default -> { }
            }
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("success", true);
        result.put("entityType", entityType);
        result.put("entityId", entityId);
        result.put("fromStatus", state.status());
        result.put("newStatus", newStatus);
        result.put("newWorkflowStage", newStage);
        result.put("auditLogId", auditId);
        if (manifestNumber != null) result.put("manifestNumber", manifestNumber);
        return result;
    }

    private void handleSpecialPrechecks(String entityType, String entityId, String action, EntityState state, Map<String, Object> metadata) {
        if (!"MasterAWB".equals(entityType)) return;
        switch (action) {
            case "ASSIGN_HAWB" -> {
                List<String> hawbIds = extractStringList(metadata, "hawbIds");
                if (hawbIds.isEmpty()) throw new IllegalArgumentException("Select at least one accepted House AWB to load.");
                List<Map<String, Object>> hawbs = jdbc.queryForList("""
                        select id::text as id, master_awb_id::text as master_awb_id
                        from house_awbs where id in (:ids) and deleted_at is null
                        """, new MapSqlParameterSource("ids", hawbIds.stream().map(UUID::fromString).toList()));
                if (hawbs.isEmpty()) throw new IllegalArgumentException("No matching House AWBs found.");
                long attachedElsewhere = hawbs.stream().filter(h -> h.get("master_awb_id") != null && !entityId.equals(String.valueOf(h.get("master_awb_id")))).count();
                if (attachedElsewhere > 0) throw new IllegalArgumentException(attachedElsewhere + " selected House AWB(s) already belong to another Master AWB.");
            }
            case "ASSIGN_MAWB" -> {
                Integer count = jdbc.queryForObject("""
                        select count(*) from house_awbs
                        where master_awb_id = :id::uuid and deleted_at is null
                          and workflow_status not in ('READY_FOR_MANIFEST','MANIFESTED')
                        """, new MapSqlParameterSource("id", entityId), Integer.class);
                if (count == null || count == 0) {
                    Integer attached = jdbc.queryForObject("select count(*) from house_awbs where master_awb_id = :id::uuid and deleted_at is null",
                            new MapSqlParameterSource("id", entityId), Integer.class);
                    if (attached == null || attached == 0) throw new IllegalArgumentException("No House AWBs attached to this Master AWB. Generate HAWBs first.");
                    throw new IllegalArgumentException("All House AWBs are already assigned to the manifest.");
                }
            }
            case "GENERATE_MANIFEST" -> {
                if (!List.of("LOADED", "MAWB_ASSIGNED").contains(state.status())) {
                    throw new IllegalArgumentException("Load all House AWBs before manifesting this shipment.");
                }
                List<Map<String, Object>> hawbs = jdbc.queryForList("select workflow_status from house_awbs where master_awb_id = :id::uuid and deleted_at is null",
                        new MapSqlParameterSource("id", entityId));
                if (hawbs.isEmpty()) throw new IllegalArgumentException("No House AWBs attached. Load House AWBs before manifesting.");
                List<String> ready = List.of("LOADED", "MANIFESTED", "READY_FOR_MANIFEST");
                boolean notReady = hawbs.stream().anyMatch(h -> !ready.contains(String.valueOf(h.get("workflow_status"))));
                if (notReady) throw new IllegalArgumentException("Load all House AWBs before manifesting this shipment.");
            }
            case "DEPART_FLIGHT" -> {
                if (!List.of("MANIFESTED", "MANIFEST_CREATED", "FLIGHT_ASSIGNED").contains(state.status())) {
                    throw new IllegalArgumentException("Manifest all House AWBs before the shipment can depart.");
                }
                Map<String, Object> mawb = jdbc.queryForMap("select manifest_number from master_awbs where id = :id::uuid",
                        new MapSqlParameterSource("id", entityId));
                String manifestNumber = asString(mawb.get("manifest_number"));
                if (manifestNumber == null) {
                    throw new IllegalArgumentException("Manifest this shipment before it can depart.");
                }
            }
            case "ASSIGN_FLIGHT" -> {
                // flight resolution is simplified; require flightId in metadata or existing flight number
                String flightId = metadata == null ? null : asString(metadata.get("flightId"));
                if (flightId == null || flightId.isBlank()) {
                    // allow if MAWB already has a flight number; full resolution can be added later
                    Map<String, Object> mawb = jdbc.queryForMap("select flight_number from master_awbs where id = :id::uuid",
                            new MapSqlParameterSource("id", entityId));
                    Object fn = mawb.get("flight_number");
                    if (fn == null || String.valueOf(fn).isBlank()) {
                        throw new IllegalArgumentException("No flight found for this Master AWB. Assign a flight number first.");
                    }
                }
            }
            default -> { }
        }
    }

    private void assignHawbsToMaster(String entityId, Map<String, Object> metadata) {
        List<String> hawbIds = extractStringList(metadata, "hawbIds");
        if (hawbIds.isEmpty()) return;
        int loaded = jdbc.update("""
                update house_awbs
                set master_awb_id = :mawbId::uuid, workflow_status = 'LOADED', workflow_stage = cast('EXPORT' as "WorkflowStage"), updated_at = now()
                where id in (:ids) and deleted_at is null and master_awb_id is null
                  and workflow_status='ACCEPTED' and workflow_stage='EXPORT'
                  and shipment_type=(select shipment_type from master_awbs where id=:mawbId::uuid)
                """, new MapSqlParameterSource()
                .addValue("mawbId", entityId)
                .addValue("ids", hawbIds.stream().map(UUID::fromString).toList()));
        if (loaded != hawbIds.size()) throw new IllegalArgumentException("Choose unassigned accepted HAWBs of the same AWB Type.");
        jdbc.update("""
                update master_awbs set awb_pieces=t.pieces, awb_weight=t.weight, volume=t.volume, chargeable_weight=t.chargeable
                from (select sum(pieces) pieces, sum(weight) weight, sum(volume) volume, sum(chargeable_weight) chargeable from house_awbs
                      where master_awb_id=:id::uuid and deleted_at is null) t
                where id=:id::uuid
                """, new MapSqlParameterSource("id", entityId));
    }

    private void applyFlightToMaster(String entityId, Map<String, Object> metadata) {
        String flightId = metadata == null ? null : asString(metadata.get("flightId"));
        if (flightId == null || flightId.isBlank()) return;
        List<Map<String, Object>> flights = jdbc.queryForList("""
                select flight_number, airline_id from flights where id = :id::uuid limit 1
                """, new MapSqlParameterSource("id", flightId));
        if (flights.isEmpty()) return;
        Map<String, Object> flight = flights.get(0);
        jdbc.update("""
                update master_awbs set flight_number = :flightNumber, airline_id = :airlineId, updated_at = now() where id = :id::uuid
                """, new MapSqlParameterSource()
                .addValue("id", entityId)
                .addValue("flightNumber", flight.get("flight_number"))
                .addValue("airlineId", flight.get("airline_id")));
    }

    private String applyManifestSideEffects(String entityId, String fromStatus, Map<String, Object> metadata) {
        MapSqlParameterSource params = new MapSqlParameterSource("id", entityId);
        List<Map<String, Object>> existing = jdbc.queryForList("""
                select id::text as id, manifest_number from manifests
                where deleted_at is null and master_awb_ids @> ARRAY[:id]::text[]
                  and status not in ('CLOSED', 'CANCELLED')
                order by created_at desc limit 1
                """, params);

        String manifestId;
        String manifestNumber;
        if (!existing.isEmpty()) {
            manifestId = asString(existing.get(0).get("id"));
            manifestNumber = asString(existing.get(0).get("manifest_number"));
        } else {
            String flightId = resolveFlightId(entityId, metadata);
            if (flightId == null) {
                throw new IllegalArgumentException("No flight found for this Master AWB. Assign a flight number first.");
            }
            manifestId = UUID.randomUUID().toString();
            manifestNumber = nextManifestNumber();

            Map<String, Object> totals = jdbc.queryForMap("""
                    select coalesce(sum(pieces), 0)::int as pieces,
                           coalesce(sum(weight), 0)::double precision as weight,
                           coalesce(sum(volume), 0)::double precision as volume
                    from house_awbs where master_awb_id = :id::uuid and deleted_at is null
                    """, params);

            jdbc.update("""
                    insert into manifests
                    (id, flight_id, manifest_number, manifest_type, status, total_weight, total_volume,
                     total_pieces, master_awb_ids, created_at, updated_at)
                    values (:id::uuid, :flightId::uuid, :manifestNumber, cast('EXPORT' as "ManifestType"),
                            'CREATED', :weight, :volume, :pieces, ARRAY[:mawbId]::text[], now(), now())
                    """, new MapSqlParameterSource()
                    .addValue("id", manifestId)
                    .addValue("flightId", flightId)
                    .addValue("manifestNumber", manifestNumber)
                    .addValue("weight", totals.get("weight"))
                    .addValue("volume", totals.get("volume"))
                    .addValue("pieces", totals.get("pieces"))
                    .addValue("mawbId", entityId));
        }

        jdbc.update("""
                update master_awbs
                set manifest_id = :manifestId::uuid,
                    manifest_number = :manifestNumber,
                    manifested_at = coalesce(manifested_at, now()),
                    updated_at = now()
                where id = :id::uuid and deleted_at is null
                """, new MapSqlParameterSource()
                .addValue("id", entityId)
                .addValue("manifestId", manifestId)
                .addValue("manifestNumber", manifestNumber));
        return manifestNumber;
    }

    private String nextManifestNumber() {
        Integer count = jdbc.queryForObject("select count(*) from manifests where deleted_at is null", new MapSqlParameterSource(), Integer.class);
        int next = (count == null ? 0 : count) + 1;
        return String.format("MFT-%06d", next);
    }

    private String resolveFlightId(String entityId, Map<String, Object> metadata) {
        String provided = metadata == null ? null : asString(metadata.get("flightId"));
        if (provided != null && !jdbc.queryForList("select id from flights where id = :id::uuid and deleted_at is null",
                new MapSqlParameterSource("id", provided)).isEmpty()) {
            return provided;
        }

        Map<String, Object> mawb = jdbc.queryForMap("""
                select flight_number, airline_id,
                       origin_station_id::text as origin_station_id,
                       destination_station_id::text as destination_station_id,
                       departure_time, arrival_time
                from master_awbs where id = :id::uuid
                """, new MapSqlParameterSource("id", entityId));
        String flightNumber = asString(mawb.get("flight_number"));
        String airlineId = asString(mawb.get("airline_id"));

        if (flightNumber != null && airlineId != null) {
            List<Map<String, Object>> match = jdbc.queryForList("""
                    select id::text as id from flights
                    where flight_number = :flightNumber and airline_id = :airlineId and deleted_at is null
                    order by departure_time limit 1
                    """, new MapSqlParameterSource()
                    .addValue("flightNumber", flightNumber)
                    .addValue("airlineId", airlineId));
            if (!match.isEmpty()) return asString(match.get(0).get("id"));
        }

        List<Map<String, Object>> routeMatch = jdbc.queryForList("""
                select id::text as id from flights
                where origin_station_id = :origin::uuid and destination_station_id = :destination::uuid and deleted_at is null
                order by departure_time desc limit 1
                """, new MapSqlParameterSource()
                .addValue("origin", asString(mawb.get("origin_station_id")))
                .addValue("destination", asString(mawb.get("destination_station_id"))));
        if (!routeMatch.isEmpty()) return asString(routeMatch.get(0).get("id"));

        List<Map<String, Object>> fallback = jdbc.queryForList("""
                select id::text as id from flights where deleted_at is null order by departure_time desc limit 1
                """, new MapSqlParameterSource());
        return fallback.isEmpty() ? null : asString(fallback.get(0).get("id"));
    }

    private void applyDepartureSideEffects(String entityId) {
        MapSqlParameterSource params = new MapSqlParameterSource("id", entityId);
        jdbc.update("update master_awbs set departed_at = now(), updated_at = now() where id = :id::uuid and deleted_at is null", params);
        jdbc.update("""
                update manifests set departed_at = now(), updated_at = now()
                where deleted_at is null and master_awb_ids @> ARRAY[:id]::text[]
                """, params);
    }

    private String cargoStatusFor(String status, String action, String fromStatus) {
        // Manifesting after physical loading must preserve LOADED for departure checks.
        if ("GENERATE_MANIFEST".equals(action) && "LOADED".equals(fromStatus)) return "LOADED";
        return switch (status) {
            case "ACCEPTED", "VALIDATED" -> "ACCEPTED";
            case "HAWB_GENERATED", "MAWB_ASSIGNED", "READY_FOR_MANIFEST" -> "RCS";
            case "LOADING", "LOADED", "FLIGHT_ASSIGNED" -> "LOADED";
            case "MANIFEST_CREATED", "MANIFESTED" -> "MANIFESTED";
            case "DISPATCHED" -> "DEPARTED";
            case "DEPARTED" -> "DEPARTED";
            case "IN_TRANSIT", "PRE_ARRIVAL" -> "IN_TRANSIT";
            case "ARRIVED", "TERMINAL_ARRIVED", "MANIFEST_VERIFIED", "MAWB_RECEIVED", "RECEIVED" -> "ARRIVED";
            case "DOCUMENTS_VERIFIED", "PIECES_VERIFIED", "WEIGHT_VERIFIED", "DAMAGE_INSPECTED",
                 "CUSTOMS_SUBMITTED", "CUSTOMS_ASSESSED", "CUSTOMS_PAID", "CUSTOMS_INSPECTION" -> "UNDER_CLEARANCE";
            case "CUSTOMS_HOLD" -> "CUSTOMS_HOLD";
            case "EXCEPTION" -> "CUSTOMS_QUERY";
            case "UNDER_CLEARANCE" -> "UNDER_CLEARANCE";
            case "WAREHOUSE", "RELEASED", "CUSTOMS_CLEARED", "VERIFIED", "WAREHOUSE_RECEIVING", "AWAITING_STORAGE", "STORED" -> "RELEASED";
            case "INVOICE_GENERATED", "WAITING_PAYMENT", "PAID", "WAITING_DELIVERY", "RIDER_ASSIGNED",
                 "WAITING_ASSIGNMENT" -> "AWAITING_DELIVERY";
            case "STARTED", "OUT_FOR_DELIVERY" -> "OUT_FOR_DELIVERY";
            case "DELIVERED" -> "DELIVERED";
            case "COMPLETED" -> "POD_SIGNED";
            case "CANCELLED" -> "CANCELLED";
            default -> "INITIATED";
        };
    }

    private String stageFor(String status) {
        return switch (status) {
            case "ARRIVED", "UNDER_CLEARANCE", "RELEASED", "IN_TRANSIT", "PRE_ARRIVAL", "TERMINAL_ARRIVED",
                 "MANIFEST_VERIFIED", "MAWB_RECEIVED", "RECEIVED", "VERIFIED", "DOCUMENTS_VERIFIED",
                 "PIECES_VERIFIED", "WEIGHT_VERIFIED", "DAMAGE_INSPECTED", "CUSTOMS_SUBMITTED", "CUSTOMS_ASSESSED",
                 "CUSTOMS_PAID", "CUSTOMS_INSPECTION", "CUSTOMS_HOLD", "CUSTOMS_CLEARED", "EXCEPTION" -> "IMPORT";
            case "WAREHOUSE", "WAREHOUSE_RECEIVING", "AWAITING_STORAGE", "STORED", "INVOICE_GENERATED",
                 "WAITING_PAYMENT" -> "WAREHOUSE";
            case "PAID", "WAITING_DELIVERY", "WAITING_ASSIGNMENT", "RIDER_ASSIGNED", "STARTED",
                 "OUT_FOR_DELIVERY", "CANCELLED" -> "DELIVERY";
            case "DELIVERED", "COMPLETED" -> "COMPLETED";
            default -> "EXPORT";
        };
    }

    @SuppressWarnings("unchecked")
    private List<String> extractStringList(Map<String, Object> metadata, String key) {
        if (metadata == null) return List.of();
        Object v = metadata.get(key);
        if (!(v instanceof List<?> list)) return List.of();
        List<String> out = new ArrayList<>();
        for (Object item : list) {
            if (item != null) {
                String s = String.valueOf(item).trim();
                if (!s.isEmpty()) out.add(s);
            }
        }
        return out;
    }

    private String asString(Object value) {
        if (value == null) return null;
        String s = String.valueOf(value).trim();
        return s.isEmpty() ? null : s;
    }

    private EntityState loadState(String entityType, String entityId, boolean lock) {
        String sql = switch (entityType) {
            case "MasterAWB" -> "select workflow_status as status, workflow_stage::text as workflow_stage from master_awbs where id = :id::uuid and deleted_at is null";
            case "HouseAWB" -> "select workflow_status as status, workflow_stage::text as workflow_stage from house_awbs where id = :id::uuid and deleted_at is null";
            case "BillingRecord" -> "select status::text as status, 'BILLING' as workflow_stage from billing_records where id = :id::uuid and deleted_at is null";
            case "DeliveryAssignment" -> "select house_awb_id,status as status, 'DELIVERY' as workflow_stage from delivery_assignments where id = :id::uuid and deleted_at is null";
            case "DeliveryTask" -> "select house_awb_id,status::text as status, 'DELIVERY' as workflow_stage from delivery_tasks where id = :id::uuid and deleted_at is null";
            default -> throw new IllegalArgumentException("Unsupported entityType: " + entityType);
        };
        List<Map<String, Object>> rows = jdbc.queryForList(sql + (lock ? " for update" : ""), new MapSqlParameterSource("id", entityId));
        if (rows.isEmpty()) throw new NoSuchElementException(entityType + " not found");
        Map<String, Object> row = rows.get(0);
        String status = Objects.toString(row.get("status"), null);
        if (status == null || status.isBlank()) {
            status = switch (entityType) {
                case "BillingRecord" -> "WAITING_PAYMENT";
                case "DeliveryAssignment" -> "WAITING_DELIVERY";
                case "DeliveryTask" -> "WAITING_ASSIGNMENT";
                default -> "DRAFT";
            };
        }
        String stage = Objects.toString(row.get("workflow_stage"), null);
        return new EntityState(status, stage, entityType.equals("HouseAWB") || row.get("house_awb_id")!=null);
    }

    private void updateStatus(String entityType, String entityId, String newStatus, String newStage, String hawbToStatus,
                              String action, String fromStatus) {
        String cargoStatus = cargoStatusFor(newStatus, action, fromStatus);
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", entityId)
                .addValue("status", newStatus)
                .addValue("stage", newStage)
                .addValue("cargoStatus", cargoStatus);
        switch (entityType) {
            case "MasterAWB" -> {
                jdbc.update("""
                        update master_awbs
                        set workflow_status = :status,
                            workflow_stage = cast(:stage as "WorkflowStage"),
                            cargo_status = cast(:cargoStatus as "CargoStatus"),
                            updated_at = now()
                        where id = :id::uuid and deleted_at is null
                        """, params);
                // cascade to attached HAWBs (default: same status; or explicit hawbToStatus)
                String target = (hawbToStatus != null && !hawbToStatus.isBlank()) ? hawbToStatus : newStatus;
                MapSqlParameterSource hawbParams = new MapSqlParameterSource()
                        .addValue("mawbId", entityId)
                        .addValue("status", target)
                        .addValue("stage", newStage)
                        .addValue("cargoStatus", cargoStatus);
                jdbc.update("""
                        update house_awbs
                        set workflow_status = :status,
                            workflow_stage = cast(:stage as "WorkflowStage"),
                            cargo_status = cast(:cargoStatus as "CargoStatus"),
                            updated_at = now()
                        where master_awb_id = :mawbId::uuid and deleted_at is null
                        """, hawbParams);
            }
            case "HouseAWB" -> jdbc.update("""
                    update house_awbs
                    set workflow_status = :status,
                        workflow_stage = cast(:stage as "WorkflowStage"),
                        cargo_status = cast(:cargoStatus as "CargoStatus"),
                        updated_at = now()
                    where id = :id::uuid and deleted_at is null
                    """, params);
            case "BillingRecord" -> jdbc.update("""
                    update billing_records
                    set status = cast(:status as "BillingStatus"), updated_at = now()
                    where id = :id::uuid and deleted_at is null
                    """, params);
            case "DeliveryAssignment" -> jdbc.update("update delivery_assignments set status = :status, updated_at = now() where id = :id::uuid and deleted_at is null", params);
            case "DeliveryTask" -> jdbc.update("""
                    update delivery_tasks
                    set status = cast(:status as "DeliveryTaskStatus"), updated_at = now()
                    where id = :id::uuid and deleted_at is null
                    """, params);
            default -> throw new IllegalArgumentException("Unsupported entityType: " + entityType);
        }
    }

    private String insertAudit(String entityType, String entityId, String action, WorkflowTransitionDef transition, EntityState state,
                               AuthenticatedUser user, Map<String, Object> metadata, String newStage, UUID requestId) {
        String id = (requestId == null ? UUID.randomUUID() : requestId).toString();
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("userId", user.userId())
                .addValue("action", "UPDATE")
                .addValue("entity", entityType)
                .addValue("entityId", entityId)
                .addValue("metadata", jsonb(metadata, action, transition))
                .addValue("departmentId", user.departmentId())
                .addValue("workflowStage", newStage)
                .addValue("oldStatus", state.status())
                .addValue("newStatus", transition.to());
        jdbc.update("""
                insert into audit_logs (id, user_id, action, entity, entity_id, metadata, department_id, workflow_stage, old_status, new_status, created_at)
                values (:id::uuid, :userId::uuid, :action, :entity, :entityId::uuid, cast(:metadata as jsonb), :departmentId::uuid, :workflowStage, :oldStatus, :newStatus, now())
                """, params);
        return id;
    }

    private void insertTimeline(String entityType, String entityId, String action, WorkflowTransitionDef transition, EntityState state,
                                AuthenticatedUser user, String newStage) {
        String eventType = transition.auditEvent() != null ? transition.auditEvent() : action;
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("id", UUID.randomUUID().toString())
                .addValue("aggregateId", entityId)
                .addValue("aggregateType", entityType)
                .addValue("eventType", eventType)
                .addValue("title", labelFor(action))
                .addValue("description", "Status changed from " + state.status() + " to " + transition.to())
                .addValue("userId", user.userId())
                .addValue("workflowStage", newStage)
                .addValue("oldStatus", state.status())
                .addValue("newStatus", transition.to())
                .addValue("action", action)
                .addValue("departmentId", user.departmentId())
                .addValue("branchId", user.branchId());
        jdbc.update("""
                insert into shipment_timeline
                (id, aggregate_id, aggregate_type, event_type, title, description, user_id, workflow_stage, old_status, new_status, action, department_id, branch_id, visibility, created_at)
                values (:id::uuid, :aggregateId::uuid, :aggregateType, :eventType, :title, :description, :userId::uuid,
                        :workflowStage, :oldStatus, :newStatus, :action, :departmentId::uuid, :branchId::uuid, 'INTERNAL', now())
                """, params);
    }

    private String jsonb(Map<String, Object> metadata, String action, WorkflowTransitionDef transition) {
        // minimal JSON without adding a mapper dependency here
        String meta = metadata == null || metadata.isEmpty() ? "{}" : "{\"note\":\"metadata_present\"}";
        if ("ASSIGN_SHELF".equals(action) || "ASSIGN_BIN".equals(action))
            meta = "{\"locationId\":\"" + UUID.fromString(asString(metadata.get("locationId"))) + "\"}";
        return "{\"action\":\"" + escape(action) + "\",\"auditEvent\":\"" + escape(transition.auditEvent()) + "\",\"metadata\":" + meta + "}";
    }

    private String escape(String v) {
        if (v == null) return "";
        return v.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private String labelFor(String action) {
        return switch (action) {
            case "ASSIGN_HAWB" -> "Start Load";
            case "GENERATE_MANIFEST" -> "Manifested";
            case "DEPART_FLIGHT" -> "Departed";
            case "MARK_IN_TRANSIT" -> "In Transit";
            case "COMPLETE_LOADING" -> "Complete Loading";
            default -> Arrays.stream(action.toLowerCase(Locale.ROOT).split("_"))
                .filter(s -> !s.isBlank())
                .map(s -> Character.toUpperCase(s.charAt(0)) + s.substring(1))
                .reduce((a, b) -> a + " " + b)
                .orElse(action);
        };
    }

    private record EntityState(String status, String workflowStage, boolean handoffRequired) {
        boolean requiresHandoff(String action) {
            return handoffRequired && ("CONFIRM_DELIVERY".equals(action) || "COMPLETE_DELIVERY".equals(action));
        }
    }
}
