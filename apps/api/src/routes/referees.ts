import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db/prisma.js";

const createRefereeSchema = z.object({
  fullName: z.string().min(1)
});

export async function registerRefereeRoutes(app: FastifyInstance) {
  app.post(
    "/v1/referees",
    { preHandler: [app.authenticate, app.requirePermissions(["referee:manage"])] },
    async (request, reply) => {
      const body = createRefereeSchema.parse(request.body);
      const referee = await prisma.referee.create({
        data: { organizationId: request.auth!.organizationId, fullName: body.fullName }
      });
      return reply.code(201).send({ refereeId: referee.id.toString() });
    }
  );

  app.get(
    "/v1/referees",
    { preHandler: [app.authenticate] },
    async (request) => {
      const referees = await prisma.referee.findMany({
        where: { organizationId: request.auth!.organizationId },
        orderBy: { fullName: "asc" },
        select: { id: true, fullName: true }
      });
      return {
        referees: referees.map((r) => ({ id: r.id.toString(), fullName: r.fullName }))
      };
    }
  );
}

