package tz.co.sifex.api.workflow;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.util.UUID;

/** Runs inside the workflow transaction with the master shipment already locked. */
final class WarehouseStorage {
    static void assign(NamedParameterJdbcTemplate db, String type, String id, String location) {
        assign(db,type,id,location,null);
    }
    static void assign(NamedParameterJdbcTemplate db,String type,String id,String location,Integer batch) {
        if (!"MasterAWB".equals(type) || location == null || location.isBlank())
            throw new IllegalArgumentException("Choose a shelf for the master shipment.");
        var p =
                new MapSqlParameterSource("master", UUID.fromString(id)).addValue("batch",batch)
                        .addValue("location", UUID.fromString(location));
        // Serialize competing assignments before computing the weight already on the shelf.
        var shelves =
                db.queryForList(
                        """
select z.station_id, l.max_weight from storage_locations l
join warehouse_zones z on z.id=l.zone_id
join stations s on s.id=z.station_id
join master_awbs m on m.destination_station_id=s.id
where m.id=:master and l.id=:location and l.is_active and z.is_active and s.is_active
  and l.deleted_at is null and z.deleted_at is null and s.deleted_at is null
for update of l for share of z,s
""",
                        p);
        if (shelves.isEmpty())
            throw new IllegalArgumentException(
                    "Select an active shelf at the destination station.");
        p.addValue("station", shelves.getFirst().get("station_id"));
        var houses =
                db.queryForList(
                        """
select id from house_awbs where master_awb_id=:master and (:batch::int is null or release_batch=:batch) and deleted_at is null order by id for update
""",
                        p,
                        UUID.class);
        if (houses.isEmpty()) throw new IllegalArgumentException("No House AWBs to store.");
        p.addValue("houses", houses);
        var conflicts =
                db.queryForList(
                        """
select house_awb_id from warehouse_inventory where house_awb_id in (:houses) and deleted_at is null
group by house_awb_id having count(*)>1 or bool_or(station_id<>:station
  or master_awb_id<>:master or status not in ('RECEIVED','OFFLOADED'))
""",
                        p);
        if (!conflicts.isEmpty())
            throw new IllegalArgumentException(
                    "Check existing inventory for this shipment before assigning a shelf.");
        double limit = ((Number) shelves.getFirst().get("max_weight")).doubleValue();
        if (limit > 0) {
            double weight =
                    db.queryForObject(
                            """
select (select coalesce(sum(weight::numeric),0) from house_awbs where id in (:houses)) +
       (select coalesce(sum(weight::numeric),0) from warehouse_inventory
        where storage_location_id=:location and deleted_at is null and dispatched_at is null
        and status not in ('DISPATCHED','RELEASED','LOADED')
        and (house_awb_id is null or house_awb_id not in (:houses)))
""",
                            p,
                            Double.class);
            if (!Double.isFinite(weight) || weight > limit)
                throw new IllegalArgumentException(
                        "Shelf weight limit exceeded. Choose another shelf.");
        }
        db.update(
                """
update warehouse_inventory i set storage_location_id=:location, master_awb_id=:master,
    status='RACKED',stored_at=now(),quantity=h.pieces,weight=h.weight,volume=h.volume,updated_at=now()
from house_awbs h where i.house_awb_id=h.id and h.id in (:houses) and i.deleted_at is null
""",
                p);
        db.update(
                """
insert into warehouse_inventory(station_id,storage_location_id,house_awb_id,master_awb_id,
    status,quantity,weight,volume,received_at,stored_at,updated_at)
select :station,:location,h.id,:master,'RACKED',h.pieces,h.weight,h.volume,now(),now(),now()
from house_awbs h where h.id in (:houses) and not exists
  (select 1 from warehouse_inventory i where i.house_awb_id=h.id and i.deleted_at is null)
""",
                p);
        db.update("update master_awbs set warehouse_status='RACKED' where id=:master", p);
        db.update("update house_awbs set warehouse_status='RACKED' where id in (:houses)", p);
    }
}
