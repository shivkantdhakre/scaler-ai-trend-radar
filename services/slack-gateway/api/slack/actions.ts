import { waitUntil } from "@vercel/functions";
import { handleSlackActionRequest } from "../../src/actions-handler.js";
import { loadConfig } from "../../src/config.js";
import { StructuredLogger } from "../../src/logger.js";

function methodNotAllowed(): Response {
  return new Response(
    JSON.stringify({ error: "method_not_allowed", message: "Use POST /slack/actions" }),
    {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        Allow: "POST",
      },
    }
  );
}

export async function POST(request: Request): Promise<Response> {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    const logger = new StructuredLogger("error");
    logger.error({
      event: "gateway_config_error",
      error_category: "invalid_config",
      message: error instanceof Error ? error.message : "Gateway configuration error",
    });
    return new Response(
      JSON.stringify({ error: "service_misconfigured", message: "Gateway configuration is incomplete" }),
      {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  return handleSlackActionRequest(request, {
    config,
    scheduleBackground: (promise) => waitUntil(promise),
    logger: new StructuredLogger(config.logLevel),
  });
}

export function GET(): Response {
  return methodNotAllowed();
}
export function PUT(): Response {
  return methodNotAllowed();
}
export function DELETE(): Response {
  return methodNotAllowed();
}
export function PATCH(): Response {
  return methodNotAllowed();
}
