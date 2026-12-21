import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("sla");
export { handle as GET, handle as POST };
