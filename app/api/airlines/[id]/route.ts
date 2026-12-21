import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("airlines", true);
export { handle as GET, handle as PATCH, handle as DELETE };
