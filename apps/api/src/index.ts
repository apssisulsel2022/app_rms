import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import websocket from "@fastify/websocket";
import { loadConfig } from "./config.js";
import { prisma } from "./db/prisma.js";
import { registerAuth } from "./plugins/auth.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerHealthRoutes } from "./routes/health.js";
import { registerCompetitionRoutes } from "./routes/competitions.js";
import { registerTeamRoutes } from "./routes/teams.js";
import { registerVenueRoutes } from "./routes/venues.js";
import { registerRefereeRoutes } from "./routes/referees.js";
import { registerLiveHub } from "./realtime/liveHub.js";
import { registerMatchRoutes } from "./routes/matches.js";

const config = loadConfig();

const app = Fastify({
  logger: {
    level: config.NODE_ENV === "production" ? "info" : "debug"
  }
});

await app.register(helmet);
await app.register(cors, { origin: config.CORS_ORIGIN });
await app.register(rateLimit, { max: config.RATE_LIMIT_MAX, timeWindow: config.RATE_LIMIT_WINDOW_MS });
await app.register(websocket);

await registerAuth(app, config);

await registerHealthRoutes(app);
await registerAuthRoutes(app);
await registerCompetitionRoutes(app);
await registerTeamRoutes(app);
await registerVenueRoutes(app);
await registerRefereeRoutes(app);

const liveHub = await registerLiveHub(app, config);
await registerMatchRoutes(app, liveHub);

app.addHook("onClose", async () => {
  await prisma.$disconnect();
});

const closeSignals: NodeJS.Signals[] = ["SIGTERM", "SIGINT"];
for (const s of closeSignals) {
  process.on(s, async () => {
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  });
}

await app.listen({ port: config.PORT, host: "0.0.0.0" });

