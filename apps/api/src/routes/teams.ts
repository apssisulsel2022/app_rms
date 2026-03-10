import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db/prisma.js";

const createTeamSchema = z.object({
  name: z.string().min(1)
});

const registerTeamsSchema = z.object({
  teamIds: z.array(z.string().min(1)).min(2)
});

export async function registerTeamRoutes(app: FastifyInstance) {
  app.post(
    "/v1/teams",
    { preHandler: [app.authenticate, app.requirePermissions(["team:manage"])] },
    async (request, reply) => {
      const body = createTeamSchema.parse(request.body);
      const team = await prisma.team.create({
        data: { organizationId: request.auth!.organizationId, name: body.name }
      });
      return reply.code(201).send({ teamId: team.id.toString() });
    }
  );

  app.get(
    "/v1/teams",
    { preHandler: [app.authenticate] },
    async (request) => {
      const teams = await prisma.team.findMany({
        where: { organizationId: request.auth!.organizationId },
        orderBy: { createdAt: "desc" },
        select: { id: true, name: true, createdAt: true }
      });
      return {
        teams: teams.map((t) => ({
          id: t.id.toString(),
          name: t.name,
          createdAt: t.createdAt.toISOString()
        }))
      };
    }
  );

  app.post(
    "/v1/seasons/:seasonId/teams",
    { preHandler: [app.authenticate, app.requirePermissions(["competition:manage"])] },
    async (request, reply) => {
      const params = z.object({ seasonId: z.string().min(1) }).parse(request.params);
      const body = registerTeamsSchema.parse(request.body);
      const seasonId = BigInt(params.seasonId);

      const season = await prisma.competitionSeason.findFirst({
        where: { id: seasonId, competition: { organizationId: request.auth!.organizationId } },
        select: { id: true }
      });
      if (!season) return reply.code(404).send({ error: "not_found" });

      const teamIds = body.teamIds.map((id) => BigInt(id));
      const existingTeams = await prisma.team.findMany({
        where: { organizationId: request.auth!.organizationId, id: { in: teamIds } },
        select: { id: true }
      });
      if (existingTeams.length !== teamIds.length) return reply.code(400).send({ error: "invalid_team_ids" });

      await prisma.competitionTeam.createMany({
        data: teamIds.map((teamId) => ({ seasonId, teamId })),
        skipDuplicates: true
      });
      return reply.code(204).send();
    }
  );

  app.get(
    "/v1/seasons/:seasonId/teams",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = z.object({ seasonId: z.string().min(1) }).parse(request.params);
      const seasonId = BigInt(params.seasonId);
      const season = await prisma.competitionSeason.findFirst({
        where: { id: seasonId, competition: { organizationId: request.auth!.organizationId } },
        select: { id: true }
      });
      if (!season) return reply.code(404).send({ error: "not_found" });

      const teams = await prisma.competitionTeam.findMany({
        where: { seasonId },
        select: { team: { select: { id: true, name: true } } },
        orderBy: { createdAt: "asc" }
      });
      return { teams: teams.map((t) => ({ id: t.team.id.toString(), name: t.team.name })) };
    }
  );
}

