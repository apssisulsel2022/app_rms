import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db/prisma.js";

const createCompetitionSchema = z.object({
  name: z.string().min(1)
});

const createSeasonSchema = z.object({
  label: z.string().min(1),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional()
});

export async function registerCompetitionRoutes(app: FastifyInstance) {
  app.post(
    "/v1/competitions",
    { preHandler: [app.authenticate, app.requirePermissions(["competition:manage"])] },
    async (request, reply) => {
      const body = createCompetitionSchema.parse(request.body);
      const competition = await prisma.competition.create({
        data: {
          organizationId: request.auth!.organizationId,
          name: body.name
        }
      });
      return reply.code(201).send({ competitionId: competition.id.toString() });
    }
  );

  app.get(
    "/v1/competitions",
    { preHandler: [app.authenticate] },
    async (request) => {
      const competitions = await prisma.competition.findMany({
        where: { organizationId: request.auth!.organizationId },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, status: true, createdAt: true }
      });
      return {
        competitions: competitions.map((c) => ({
          id: c.id.toString(),
          name: c.name,
          status: c.status,
          createdAt: c.createdAt.toISOString()
        }))
      };
    }
  );

  app.post(
    "/v1/competitions/:competitionId/seasons",
    { preHandler: [app.authenticate, app.requirePermissions(["competition:manage"])] },
    async (request, reply) => {
      const params = z.object({ competitionId: z.string().min(1) }).parse(request.params);
      const body = createSeasonSchema.parse(request.body);
      const competitionId = BigInt(params.competitionId);

      const competition = await prisma.competition.findFirst({
        where: { id: competitionId, organizationId: request.auth!.organizationId },
        select: { id: true }
      });
      if (!competition) return reply.code(404).send({ error: "not_found" });

      const season = await prisma.competitionSeason.create({
        data: {
          competitionId,
          label: body.label,
          startDate: body.startDate ? new Date(body.startDate) : undefined,
          endDate: body.endDate ? new Date(body.endDate) : undefined
        }
      });

      return reply.code(201).send({ seasonId: season.id.toString() });
    }
  );

  app.get(
    "/v1/competitions/:competitionId/seasons",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = z.object({ competitionId: z.string().min(1) }).parse(request.params);
      const competitionId = BigInt(params.competitionId);
      const competition = await prisma.competition.findFirst({
        where: { id: competitionId, organizationId: request.auth!.organizationId },
        select: { id: true }
      });
      if (!competition) return reply.code(404).send({ error: "not_found" });

      const seasons = await prisma.competitionSeason.findMany({
        where: { competitionId },
        orderBy: { createdAt: "desc" },
        select: { id: true, label: true, startDate: true, endDate: true }
      });
      return {
        seasons: seasons.map((s) => ({
          id: s.id.toString(),
          label: s.label,
          startDate: s.startDate?.toISOString() ?? null,
          endDate: s.endDate?.toISOString() ?? null
        }))
      };
    }
  );
}

