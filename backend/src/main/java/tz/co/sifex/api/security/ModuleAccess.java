package tz.co.sifex.api.security;

import java.util.Set;

final class ModuleAccess {
    private ModuleAccess() {}

    static boolean permits(AuthenticatedUser user, String path, String method, String scope) {
        if (user.roles() != null && user.roles().stream().anyMatch(r -> "ADMIN".equals(r) || "SUPER_ADMIN".equals(r))) return true;
        String[] parts = path.substring("/api/v2/".length()).split("/");
        String resource = parts[0];
        String id = parts.length > 1 ? parts[1] : "";
        boolean read = "GET".equals(method) || "HEAD".equals(method);
        if (resource.equals("recycle")) return read || method.equals("POST");
        if (resource.equals("rules")) return read && user.hasPermission("settings.view");
        if (resource.equals("inbox")) return read;
        if (resource.equals("activity-feed")) return read && user.hasPermission("audit.view");
        if (Set.of("jobs","batch").contains(resource)) return false;
        if (Set.of("documents","sla","queues","escalations").contains(resource)) return user.hasPermission(resource+(read?".view":".update"));
        if (resource.equals("assignments") && !read) return user.hasPermission("delivery.assign");
        if (resource.equals("accept")) return user.hasPermission("export.create");
        if (resource.equals("settings") || (!read && Set.of("stations","currencies","exchange-rates","freight-rates","airlines","awb-types").contains(resource))) return false;
        if (Set.of("user","auth","health","version","notifications","workflow","workflow-progress","timeline").contains(resource)) return true;
        if ("tracking".equals(resource) && id.isEmpty() && read) return true;
        if ("dashboard".equals(resource)) return user.hasPermission((id.isEmpty() ? "reports" : id) + ".view");
        if ("users".equals(resource)) {
            if (id.equals("complete-first-login") || id.equals("accept-invite")) return true;
            if (id.equals(user.userId()) && (read || "PATCH".equals(method))) return true;
            if ("POST".equals(method)) return user.hasPermission("users.invite") || user.hasPermission("users.create");
        }
        if ("billing".equals(resource) && !id.isEmpty() && method.equals("POST")) return user.hasPermission("billing.payment");
        if ("tcra".equals(resource) && !read) return user.hasPermission("tcra.retry");
        if (("riders".equals(resource) && !read) || ("deliveries".equals(resource) && "POST".equals(method))) return user.hasPermission("delivery.assign");
        if (read && Set.of("airlines","awb-types","stations","currencies","exchange-rates","freight-rates").contains(resource)) return true;
        if (read && Set.of("master-awbs","house-awbs").contains(resource) && scope != null &&
                Set.of("warehouse","export","import").contains(scope)) return user.hasPermission(scope + ".view");
        if ("search".equals(resource)) return read;
        String area = switch (resource) {
            case "master-awbs" -> "master-awb";
            case "house-awbs" -> "house-awb";
            case "assignments","delivery-tasks","deliveries","delivery-notes","riders" -> "delivery";
            case "departments","positions" -> "hr";
            case "permissions" -> "roles";
            case "scans","barcode" -> "tracking";
            case "analytics","kpi","executive","operations" -> "reports";
            case "stations","currencies","exchange-rates","freight-rates","airlines" -> "settings";
            default -> resource;
        };
        String verb = read ? "view" : "DELETE".equals(method) ? "delete"
                : "POST".equals(method) && (id.isEmpty() || resource.equals("warehouse")) ? "create" : "update";
        return user.hasPermission(area + "." + verb);
    }
}
