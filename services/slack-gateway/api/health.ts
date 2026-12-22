import { handleHealthEnvCheck } from "../src/actions-handler.js";

function methodNotAllowed(): Response {
  return new Response(
    JSON.stringify({ error: "method_not_allowed", message: "Use GET /health" }),
    {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Allow: "GET",
      },
    }
  );
}

export async function GET(): Promise<Response> {
  return handleHealthEnvCheck(process.env);
}

export function POST(): Response {
  return methodNotAllowed();
}
