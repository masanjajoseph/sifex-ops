import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("assignments");
export { handle as GET, handle as POST };
