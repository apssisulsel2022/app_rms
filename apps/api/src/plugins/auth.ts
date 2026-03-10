import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fastifyJwt from "@fastify/jwt";
import { prisma } from "../db/prisma.js";
import type { AppConfig } from "../config.js";

export type JwtPayload = {
  sub: string;
  orgId: string;
};

async function loadPermissions(userId: bigint) {
  const rows = await prisma.userRole.findMany({
    where: { userId },
    select: {
      role: {
        select: {
          rolePermissions: {
            select: { permission: { select: { code: true } } }
          }
        }
      }
    }
  });

  const permissions = new Set<string>();
  for (const r of rows) {
    for (const rp of r.role.rolePermissions) {
      permissions.add(rp.permission.code);
    }
  }
  return permissions;
}

export async function registerAuth(app: FastifyInstance, config: AppConfig) {
  await app.register(fastifyJwt, {
    secret: config.JWT_SECRET,
    sign: {
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
      expiresIn: "1h"
    },
    verify: {
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE
    }
  });

  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const decoded = await request.jwtVerify<JwtPayload>();
      const userId = BigInt(decoded.sub);
      const organizationId = BigInt(decoded.orgId);
      const user = await prisma.user.findFirst({
        where: { id: userId, organizationId, status: "active" },
        select: { id: true }
      });

      if (!user) {
        await reply.code(401).send({ error: "unauthorized" });
        return;
      }

      const permissions = await loadPermissions(userId);
      request.auth = { userId, organizationId, permissions };
    } catch {
      await reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.decorate("requirePermissions", (codes: string[]) => {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (!request.auth) {
        await reply.code(401).send({ error: "unauthorized" });
        return;
      }
      for (const code of codes) {
        if (!request.auth.permissions.has(code)) {
          await reply.code(403).send({ error: "forbidden" });
          return;
        }
      }
    };
  });
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requirePermissions: (codes: string[]) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

