import { createChatHandler } from "../../../lib/handler.js";

export const dynamic = "force-dynamic";

const handler = createChatHandler();
export const GET = handler.GET;
export const POST = handler.POST;
