import { after } from "next/server";
import { createApi } from "@/server/graphql/yoga";
import { getPool } from "@/server/db";
import { drain } from "@/server/queue";
import { handlers } from "@/server/jobs/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const api = createApi();

async function handle(request: Request) {
  const response = await api.handleRequest(request, {});
  // On a serverless host there's no long-running worker process, so the API drains the
  // queue right after the response is sent. Locally the separate worker does this instead.
  // Running both at once is still safe: workers claim jobs with SKIP LOCKED.
  if (request.method === "POST" && process.env.INLINE_WORKER === "1") {
    after(() => drain(getPool(), handlers).then(() => undefined));
  }
  return response;
}

export { handle as GET, handle as POST };
