import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db/prisma.js";

const createVenueSchema = z.object({
  name: z.string().min(1),
  city: z.string().min(1).optional()
});

export async function registerVenueRoutes(app: FastifyInstance) {
  app.post(
    "/v1/venues",
    { preHandler: [app.authenticate, app.requirePermissions(["venue:manage"])] },
    async (request, reply) => {
      const body = createVenueSchema.parse(request.body);
      const venue = await prisma.venue.create({
        data: {
          organizationId: request.auth!.organizationId,
          name: body.name,
          city: body.city
        }
      });
      return reply.code(201).send({ venueId: venue.id.toString() });
    }
  );

  app.get(
    "/v1/venues",
    { preHandler: [app.authenticate] },
    async (request) => {
      const venues = await prisma.venue.findMany({
        where: { organizationId: request.auth!.organizationId },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, city: true }
      });
      return {
        venues: venues.map((v) => ({ id: v.id.toString(), name: v.name, city: v.city ?? null }))
      };
    }
  );
}

