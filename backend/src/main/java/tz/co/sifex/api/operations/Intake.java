package tz.co.sifex.api.operations;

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
public class Intake {
    private final Records store;

    public Intake(Records store) {
        this.store = store;
    }

    private String number(String type, String prefix) {
        return type
                + "-"
                + prefix
                + "-"
                + UUID.randomUUID().toString().substring(0, 8).toUpperCase(Locale.ROOT);
    }

    private double positive(Map<?, ?> input, String key) {
        require(input.get(key) instanceof Number);
        double n = ((Number) input.get(key)).doubleValue();
        require(n > 0 && Double.isFinite(n));
        return n;
    }

    private Object customer(Map<String, Object> data, String party, String prefix) {
        require(data.get(party) instanceof Map<?, ?>);
        var contact = new HashMap<String, Object>();
        for (var key : List.of("name", "address", "city", "phone", "country", "company")) {
            var value = ((Map<?, ?>) data.get(party)).get(key);
            if (value != null) require(value instanceof String);
            data.put(party + Character.toUpperCase(key.charAt(0)) + key.substring(1), value);
            contact.put(key, value);
        }
        for (var k : List.of("name", "address"))
            require(!Objects.toString(contact.get(k), "").isBlank());
        contact.put("code", number(party.equals("sender") ? "S" : "R", prefix));
        contact.put("type", "COMPANY");
        return store.write(
                        "customers",
                        null,
                        contact,
                        "code type name address city phone country",
                        true)
                .get("id");
    }

    @PostMapping("/accept")
    @Transactional
    @SuppressWarnings("unchecked")
    public Object accept(
            @AuthenticationPrincipal AuthenticatedUser actor,
            @RequestBody Map<String, Object> data) {
        require(
                data.get("parcels") instanceof List<?> items
                        && !items.isEmpty()
                        && items.size() <= 1000);
        for (var k :
                List.of(
                        "originStationId",
                        "destinationStationId",
                        "dateReceived",
                        "expectedArrivalDate",
                        "shipmentType",
                        "hsCode",
                        "originCountry",
                        "destinationCountry",
                        "paymentMode")) require(data.get(k) instanceof String v && !v.isBlank());
        require(data.get("customsValue") instanceof Number n && n.doubleValue() >= 0);
        try {
            var received = LocalDate.parse((String) data.get("dateReceived"));
            require(
                    received.getYear() > 0
                            && !LocalDate.parse((String) data.get("expectedArrivalDate"))
                                    .isBefore(received));
        } catch (java.time.format.DateTimeParseException e) {
            require(false);
        }
        var p =
                param("type", data.get("shipmentType"))
                        .addValue("origin", data.get("originStationId"))
                        .addValue("dest", data.get("destinationStationId"));
        require(
                !store.rows(
                                "select id from awb_types where code=:type and is_active and"
                                    + " deleted_at is null for share",
                                p)
                        .isEmpty());
        require(
                store.rows(
                                        """
select id from stations where id in (:origin::uuid,:dest::uuid) and is_active and deleted_at is null
""",
                                        p)
                                .size()
                        == 2);
        var settings =
                store.rows(
                        """
select tracking_prefix,coalesce(cardinality(operational_stations),0)=0 or
(:origin=any(operational_stations) and :dest=any(operational_stations)) as allowed from system_settings limit 1
""",
                        p);
        require(settings.isEmpty() || Boolean.TRUE.equals(settings.getFirst().get("allowed")));
        String prefix =
                settings.isEmpty()
                        ? "SFX"
                        : Objects.toString(settings.getFirst().get("trackingPrefix"), "SFX");
        var items = (List<Map<String, Object>>) data.get("parcels");
        double weight = 0, volume = 0, pieces = 0;
        for (var item : items) {
            double count = positive(item, "quantity");
            require(count == Math.floor(count));
            pieces += count;
            weight += positive(item, "actualWeight");
            double size =
                    positive(item, "length") * positive(item, "width") * positive(item, "height");
            volume += size * count;
            item.put("volume", size);
            item.put("volumetricWeight", size / 6000);
            item.putIfAbsent("value", 0);
            require(item.get("value") instanceof Number value && value.doubleValue() >= 0);
            for (var k : List.of("description", "packageType", "hsCode"))
                require(item.get(k) instanceof String v && !v.isBlank());
        }
        require(pieces <= Integer.MAX_VALUE && Double.isFinite(volume + weight));
        data.put("shipperId", customer(data, "sender", prefix));
        data.put("receiverId", customer(data, "receiver", prefix));
        data.put("volume", volume);
        data.put("volumeWeight", volume / 6000);
        data.put("chargeableWeight", Math.max(weight, volume / 6000));
        data.put("receivedAt", data.get("dateReceived"));
        data.put("createdById", actor.userId());
        data.put("cargoStatus", "ACCEPTED");
        data.putIfAbsent("currency", "USD");
        data.put("awbNumber", number("MAWB", prefix));
        data.put("trackingNumber", number("MTRK", prefix));
        data.put("awbPieces", (int) pieces);
        data.put("awbWeight", weight);
        data.put("airlineId", "");
        data.put("flightNumber", "");
        data.put("departureTime", Instant.now().toString());
        data.put("arrivalTime", data.get("expectedArrivalDate"));
        String common =
                "shipmentType paymentMode currency customsValue volume volumeWeight"
                    + " chargeableWeight description cargoStatus receivedAt expectedArrivalDate"
                    + " trackingNumber ";
        var master =
                store.write(
                        "master_awbs",
                        null,
                        data,
                        common
                                + "awbNumber originStationId destinationStationId senderName"
                                + " senderAddress senderCompany senderPhone senderCity"
                                + " senderCountry receiverName receiverAddress receiverCompany"
                                + " receiverPhone receiverCity receiverCountry awbPieces awbWeight"
                                + " orderNumber airlineId flightNumber departureTime arrivalTime"
                                + " createdById",
                        true);
        data.put("masterAWBId", master.get("id"));
        data.put("houseAWBNumber", number("HAWB", prefix));
        data.put("trackingNumber", number("HTRK", prefix));
        data.put("pieces", (int) pieces);
        data.put("weight", weight);
        var house =
                store.write(
                        "house_awbs",
                        null,
                        data,
                        common
                                + "masterAWBId houseAWBNumber shipperId receiverId pieces weight"
                                + " hsCode originCountry destinationCountry",
                        true);
        var parcels = new ArrayList<Object>();
        for (var item : items) {
            item.put("houseAWBId", house.get("id"));
            item.put("parcelTrackingNumber", number("PK", prefix));
            item.put("barcode", number("BAR", prefix));
            item.put("condition", "GOOD");
            parcels.add(
                    store.write(
                            "parcels",
                            null,
                            item,
                            "houseAWBId parcelTrackingNumber barcode description quantity"
                                + " actualWeight length width height volume volumetricWeight value"
                                + " hsCode packageType condition",
                            true));
        }
        for (var event :
                Map.of("MasterAWB", master.get("id"), "HouseAWB", house.get("id")).entrySet()) {
            store.write(
                    "tracking_events",
                    null,
                    Map.of(
                            "entityType",
                            event.getKey(),
                            "entityId",
                            event.getValue(),
                            "eventType",
                            "ACCEPTED",
                            "status",
                            "ACCEPTED",
                            "title",
                            "Shipment Accepted",
                            "description",
                            "Shipment accepted into system",
                            "userId",
                            actor.userId()),
                    "entityType entityId eventType status title description userId",
                    false);
            store.audit(actor, event.getKey(), event.getValue(), "ACCEPT");
        }
        return created(Map.of("masterAWB", master, "houseAWB", house, "parcels", parcels));
    }
}
