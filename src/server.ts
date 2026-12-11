import http from "node:http";
import app from "./app.js";
import { initSocket } from "./socket/socket.service.js";
import { envConfig } from "./utils/env.js";
import { logger } from "./utils/logger.js";

const server = http.createServer(app);
initSocket(server);

server.listen(envConfig.PORT, () => {
  logger.info({ port: envConfig.PORT }, "Server is running");
});

async function shutdown() {
  logger.info("Shutting down server...");
  server.close(async () => {
    const { getPrisma } = await import("./utils/prisma.js");
    const prisma = await getPrisma();
    await prisma.$disconnect();
    logger.info("Server and Prisma disconnected.");
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
