import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("rules");
export { handle as GET, handle as POST };
