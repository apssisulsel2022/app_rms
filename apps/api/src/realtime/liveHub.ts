import type { FastifyInstance } from "fastify";
import Redis from "ioredis";
import type { AppConfig } from "../config.js";

type Connection = {
  send: (data: string) => void;
  close: () => void;
};

export type LiveHub = {
  publishMatchEvent: (matchId: bigint, payload: unknown) => Promise<void>;
};

export async function registerLiveHub(app: FastifyInstance, config: AppConfig): Promise<LiveHub> {
  const publisher = new Redis(config.REDIS_URL);
  const subscriber = new Redis(config.REDIS_URL);

  const matchSockets = new Map<string, Set<Connection>>();

  subscriber.on("message", (channel, message) => {
    const matchId = channel.startsWith("match:") ? channel.slice("match:".length) : null;
    if (!matchId) return;
    const sockets = matchSockets.get(matchId);
    if (!sockets || sockets.size === 0) return;
    for (const socket of sockets) {
      socket.send(message);
    }
  });

  app.get("/v1/ws/live", { websocket: true }, async (connection, request) => {
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : null;
    if (!token) {
      connection.socket.close();
      return;
    }

    try {
      await app.jwt.verify(token);
    } catch {
      connection.socket.close();
      return;
    }

    const matchIdRaw = (request.query as Record<string, unknown> | undefined)?.matchId;
    const matchId = typeof matchIdRaw === "string" ? matchIdRaw : null;
    if (!matchId) {
      connection.socket.close();
      return;
    }

    const set = matchSockets.get(matchId) ?? new Set<Connection>();
    set.add(connection.socket as unknown as Connection);
    matchSockets.set(matchId, set);

    await subscriber.subscribe(`match:${matchId}`);

    connection.socket.on("close", async () => {
      const current = matchSockets.get(matchId);
      if (!current) return;
      current.delete(connection.socket as unknown as Connection);
      if (current.size === 0) {
        matchSockets.delete(matchId);
        await subscriber.unsubscribe(`match:${matchId}`);
      }
    });
  });

  const publishMatchEvent = async (matchId: bigint, payload: unknown) => {
    await publisher.publish(`match:${matchId.toString()}`, JSON.stringify(payload));
  };

  app.addHook("onClose", async () => {
    await Promise.all([publisher.quit(), subscriber.quit()]);
  });

  return { publishMatchEvent };
}

