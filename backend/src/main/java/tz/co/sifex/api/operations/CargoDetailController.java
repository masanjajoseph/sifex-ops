package tz.co.sifex.api.operations;

import static tz.co.sifex.api.operations.Records.*;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import tz.co.sifex.api.security.AuthenticatedUser;

import java.util.*;

@RestController
@RequestMapping("/api/v2/{resource:airlines|flights|parcels|quotes|deliveries}/{id}")
public class CargoDetailController {
    private final Records store;

    public CargoDetailController(Records store) {
        this.store = store;
    }

    private record Detail(String table, String fields) {}

    private static final Map<String, Detail> TYPES =
            Map.of(
                    "airlines",
                            new Detail(
                                    "airlines",
                                    "name iataCode icaoCode status standardRate premiumRate"),
                    "flights",
                            new Detail(
                                    "flights",
                                    "airlineId flightNumber aircraftType originStationId"
                                        + " destinationStationId departureTime arrivalTime"
                                        + " totalCapacity availableCapacity status"),
                    "parcels",
                            new Detail(
                                    "parcels",
                                    "description quantity actualWeight volumetricWeight length"
                                        + " width height volume value hsCode packageType condition"
                                        + " barcode qrCode serialNumber warehouseLocationId"),
                    "quotes",
                            new Detail(
                                    "quotation_requests",
                                    "status shipmentType description pieces weight volume"
                                        + " chargeableWeight originStationId destinationStationId"
                                        + " freightCost transportCost warehouseCost customsCost"
                                        + " consolidationCost totalAmount currency validUntil"),
                    "deliveries",
                            new Detail(
                                    "delivery_assignments",
                                    "notes deliveryAddress recipientName recipientPhone"));

    private Map<String, Object> fetch(String resource, UUID id, boolean lock) {
        String table = TYPES.get(resource).table();
        return store.one(
                "select * from "
                        + table
                        + " where id=:id"
                        + (resource.equals("parcels") ? "" : " and deleted_at is null")
                        + (lock ? " for update" : ""),
                param("id", id));
    }

    @GetMapping
    public Object get(@PathVariable String resource, @PathVariable UUID id) {
        var row = fetch(resource, id, false);
        switch (resource) {
            case "flights" ->
                    row.put(
                            "manifests",
                            store.rows(
                                    "select * from manifests where flight_id=:id",
                                    param("id", id)));
            case "parcels" -> {
                row.put(
                        "houseAWB",
                        store.one(
                                "select * from house_awbs where id=:id",
                                param("id", row.get("houseAWBId"))));
                row.put(
                        "warehouseLocation",
                        row.get("warehouseLocationId") == null
                                ? null
                                : store.one(
                                        "select * from warehouse_locations where id=:id",
                                        param("id", row.get("warehouseLocationId"))));
            }
            case "quotes" ->
                    row.put(
                            "customer",
                            store.one(
                                    "select id,name,code,phone,email,address,city,country from"
                                        + " customers where id=:id",
                                    param("id", row.get("customerId"))));
            case "deliveries" -> {
                var rider =
                        store.one(
                                "select * from riders where id=:id",
                                param("id", row.get("riderId")));
                rider.put(
                        "user",
                        store.one(
                                "select id,first_name,last_name,phone,email from users where"
                                    + " id=:id",
                                param("id", rider.get("userId"))));
                row.put("rider", rider);
            }
        }
        return ok(row);
    }

    private void authorize(AuthenticatedUser user, String resource, String verb) {
        switch (resource) {
            case "airlines" -> grant(user, "cargo:airline:" + verb);
            case "flights" -> grant(user, "cargo:flight:" + verb);
            case "deliveries" -> grant(user, "delivery:assignment:" + verb);
            default -> grant(user, resource + "." + verb);
        }
    }

    @PatchMapping
    @Transactional
    public Object patch(
            @PathVariable String resource,
            @PathVariable UUID id,
            @RequestBody Map<String, Object> body,
            @AuthenticationPrincipal AuthenticatedUser user) {
        authorize(user, resource, "update");
        var old = fetch(resource, id, true);
        var spec = TYPES.get(resource);
        String fields = spec.fields();
        if (resource.equals("deliveries") && body.containsKey("status")) {
            String status = String.valueOf(body.get("status"));
            if (!status.equals(old.get("status"))) {
                // Never allow generic edits to bypass the driver and recipient PIN checks.
                if (Set.of("DELIVERED", "COMPLETED").contains(String.valueOf(old.get("status")))
                        || !Set.of("PICKED_UP", "FAILED").contains(status))
                    throw new ResponseStatusException(
                            HttpStatus.CONFLICT, "Use the delivery workflow");
                boolean failed = status.equals("FAILED");
                body.put(failed ? "failedAt" : "pickedUpAt", java.time.Instant.now().toString());
                fields += failed ? " status failedAt failureReason" : " status pickedUpAt";
            } else body.remove("status");
        }
        if (!body.isEmpty()) {
            store.write(spec.table(), id, body, fields, true);
            store.audit(user, spec.table(), id, "UPDATE");
        }
        return get(resource, id);
    }

    @DeleteMapping
    @Transactional
    public Object delete(
            @PathVariable String resource,
            @PathVariable UUID id,
            @AuthenticationPrincipal AuthenticatedUser user) {
        authorize(user, resource, "delete");
        fetch(resource, id, true);
        String table = TYPES.get(resource).table();
        store.db.update(
                resource.equals("parcels")
                        ? "delete from parcels where id=:id"
                        : "update " + table + " set deleted_at=now(),updated_at=now() where id=:id",
                param("id", id));
        store.audit(user, table, id, "DELETE");
        return ok(Map.of("deleted", true));
    }
}
