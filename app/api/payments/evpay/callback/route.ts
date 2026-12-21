import { settle } from "@/lib/evpay/settlement";
export const POST = (req: Request) => settle(req, false);
