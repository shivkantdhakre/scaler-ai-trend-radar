import { waitUntil } from "@vercel/functions";
import { loadConfig } from "./config.js";
import { StructuredLogger } from "./logger.js";
import { createGatewayServer } from "./server.js";

function main(): void {
  const config = loadConfig();
  const logger = new StructuredLogger(config.logLevel);
  const { server, pendingForwards } = createGatewayServer({
    config,
    logger,
    scheduleBackground: process.env.VERCEL ? (promise) => waitUntil(promise) : undefined,
  });

  server.listen(config.port, "0.0.0.0", () => {
    logger.info({
      event: "gateway_started",
      status: `listening:${config.port}`,
    });
  });

  const shutdown = (signal: string) => {
    logger.info({ event: "gateway_shutting_down", status: signal });
    server.close(async () => {
      if (pendingForwards.size > 0) {
        await Promise.allSettled(Array.from(pendingForwards));
      }
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
