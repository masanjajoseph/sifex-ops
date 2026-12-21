import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("scans");
export { handle as GET, handle as POST };
