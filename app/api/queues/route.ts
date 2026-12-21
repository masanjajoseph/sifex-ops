import { staffRoute } from "@/lib/staff-route";

const handle = staffRoute("queues");
export { handle as GET, handle as POST };
