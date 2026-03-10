import type { FastifyInstance } from "fastify";
import argon2 from "argon2";
import { z } from "zod";
import { prisma } from "../db/prisma.js";

const loginBodySchema = z.object({
  organizationSlug: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(1)
});

export async function registerAuthRoutes(app: FastifyInstance) {
  app.post("/v1/auth/login", async (request, reply) => {
    const body = loginBodySchema.parse(request.body);
    const organization = await prisma.organization.findUnique({
      where: { slug: body.organizationSlug }
    });
    if (!organization) return reply.code(401).send({ error: "invalid_credentials" });

    const user = await prisma.user.findUnique({
      where: { organizationId_email: { organizationId: organization.id, email: body.email } }
    });
    if (!user) return reply.code(401).send({ error: "invalid_credentials" });

    const ok = await argon2.verify(user.passwordHash, body.password);
    if (!ok) return reply.code(401).send({ error: "invalid_credentials" });
    if (user.status !== "active") return reply.code(403).send({ error: "user_disabled" });

    const token = await reply.jwtSign({
      sub: user.id.toString(),
      orgId: organization.id.toString()
    });

    return reply.send({
      token,
      user: {
        id: user.id.toString(),
        organizationId: organization.id.toString(),
        email: user.email,
        name: user.name
      }
    });
  });

  app.get(
    "/v1/me",
    { preHandler: [app.authenticate] },
    async (request) => {
      const user = await prisma.user.findUnique({
        where: { id: request.auth!.userId },
        select: { id: true, email: true, name: true, organizationId: true }
      });
      return {
        user: user
          ? {
              id: user.id.toString(),
              email: user.email,
              name: user.name,
              organizationId: user.organizationId.toString()
            }
          : null,
        permissions: [...request.auth!.permissions.values()]
      };
    }
  );
}

