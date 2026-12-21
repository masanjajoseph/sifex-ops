import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("escalations");
export { handle as GET, handle as POST };
