import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { computeKickoffAt, generateRoundRobinFixtures } from "../services/scheduling.js";
import { recomputeStandings } from "../services/standings.js";

const scheduleSchema = z.object({
  kickoffStart: z.string().datetime(),
  roundIntervalDays: z.number().int().positive().default(7),
  kickoffTime: z.string().regex(/^\d{2}:\d{2}$/),
  matchSlotMinutes: z.number().int().positive().default(120),
  venueIds: z.array(z.string().min(1)).optional(),
  replaceExisting: z.boolean().default(false)
});

const matchEventSchema = z.object({
  type: z.enum([
    "goal",
    "own_goal",
    "yellow_card",
    "red_card",
    "substitution",
    "penalty_scored",
    "penalty_missed"
  ]),
  teamId: z.string().min(1),
  playerId: z.string().min(1).optional(),
  minute: z.number().int().min(0).max(130),
  second: z.number().int().min(0).max(59),
  payload: z.record(z.unknown()).default({})
});

const setStatusSchema = z.object({
  status: z.enum(["scheduled", "live", "finished", "cancelled"])
});

const assignRefereesSchema = z.object({
  referees: z
    .array(z.object({ refereeId: z.string().min(1), role: z.string().min(1) }))
    .min(1)
});

export type MatchRoutesDeps = {
  publishMatchEvent: (matchId: bigint, payload: unknown) => Promise<void>;
};

export async function registerMatchRoutes(app: FastifyInstance, deps: MatchRoutesDeps) {
  app.post(
    "/v1/seasons/:seasonId/schedule/round-robin",
    { preHandler: [app.authenticate, app.requirePermissions(["match:manage"])] },
    async (request, reply) => {
      const params = z.object({ seasonId: z.string().min(1) }).parse(request.params);
      const body = scheduleSchema.parse(request.body);
      const seasonId = BigInt(params.seasonId);

      const season = await prisma.competitionSeason.findFirst({
        where: { id: seasonId, competition: { organizationId: request.auth!.organizationId } },
        select: { id: true }
      });
      if (!season) return reply.code(404).send({ error: "not_found" });

      const existingCount = await prisma.match.count({ where: { seasonId } });
      if (existingCount > 0 && !body.replaceExisting) return reply.code(409).send({ error: "schedule_exists" });

      const registered = await prisma.competitionTeam.findMany({
        where: { seasonId },
        select: { teamId: true },
        orderBy: { createdAt: "asc" }
      });
      const teamIds = registered.map((r) => r.teamId);
      if (teamIds.length < 2) return reply.code(400).send({ error: "not_enough_teams" });

      const fixtures = generateRoundRobinFixtures(teamIds);
      const [hh, mm] = body.kickoffTime.split(":").map((v) => Number(v));

      const kickoffStart = new Date(body.kickoffStart);
      const venueIds = body.venueIds?.map((v) => BigInt(v)) ?? [];
      if (venueIds.length > 0) {
        const count = await prisma.venue.count({
          where: { organizationId: request.auth!.organizationId, id: { in: venueIds } }
        });
        if (count !== venueIds.length) return reply.code(400).send({ error: "invalid_venue_ids" });
      }

      const fixturesByRound = new Map<number, typeof fixtures>();
      for (const f of fixtures) {
        const set = fixturesByRound.get(f.round) ?? [];
        set.push(f);
        fixturesByRound.set(f.round, set);
      }

      await prisma.$transaction(async (tx) => {
        if (existingCount > 0 && body.replaceExisting) {
          await tx.matchEvent.deleteMany({ where: { match: { seasonId } } });
          await tx.matchReferee.deleteMany({ where: { match: { seasonId } } });
          await tx.match.deleteMany({ where: { seasonId } });
        }

        const createData = [];
        for (const [round, roundFixtures] of fixturesByRound.entries()) {
          for (let i = 0; i < roundFixtures.length; i++) {
            const kickoffAt = computeKickoffAt(kickoffStart, round, body.roundIntervalDays, {
              hour: hh,
              minute: mm
            });
            kickoffAt.setUTCMinutes(kickoffAt.getUTCMinutes() + i * body.matchSlotMinutes);

            const venueId = venueIds.length > 0 ? venueIds[(round * 1000 + i) % venueIds.length] : null;
            createData.push({
              organizationId: request.auth!.organizationId,
              seasonId,
              round,
              kickoffAt,
              venueId,
              homeTeamId: roundFixtures[i].homeTeamId,
              awayTeamId: roundFixtures[i].awayTeamId
            });
          }
        }

        await tx.match.createMany({ data: createData });
      });

      return reply.code(201).send({ rounds: fixturesByRound.size, matches: fixtures.length });
    }
  );

  app.get(
    "/v1/seasons/:seasonId/matches",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = z.object({ seasonId: z.string().min(1) }).parse(request.params);
      const seasonId = BigInt(params.seasonId);

      const season = await prisma.competitionSeason.findFirst({
        where: { id: seasonId, competition: { organizationId: request.auth!.organizationId } },
        select: { id: true }
      });
      if (!season) return reply.code(404).send({ error: "not_found" });

      const matches = await prisma.match.findMany({
        where: { seasonId },
        orderBy: [{ round: "asc" }, { kickoffAt: "asc" }],
        select: {
          id: true,
          round: true,
          kickoffAt: true,
          status: true,
          homeScore: true,
          awayScore: true,
          homeTeam: { select: { id: true, name: true } },
          awayTeam: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true } }
        }
      });

      return {
        matches: matches.map((m) => ({
          id: m.id.toString(),
          round: m.round,
          kickoffAt: m.kickoffAt.toISOString(),
          status: m.status,
          score: { home: m.homeScore, away: m.awayScore },
          homeTeam: { id: m.homeTeam.id.toString(), name: m.homeTeam.name },
          awayTeam: { id: m.awayTeam.id.toString(), name: m.awayTeam.name },
          venue: m.venue ? { id: m.venue.id.toString(), name: m.venue.name } : null
        }))
      };
    }
  );

  app.get(
    "/v1/matches/:matchId",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = z.object({ matchId: z.string().min(1) }).parse(request.params);
      const matchId = BigInt(params.matchId);
      const match = await prisma.match.findFirst({
        where: { id: matchId, organizationId: request.auth!.organizationId },
        select: {
          id: true,
          status: true,
          kickoffAt: true,
          round: true,
          homeScore: true,
          awayScore: true,
          homeTeam: { select: { id: true, name: true } },
          awayTeam: { select: { id: true, name: true } },
          venue: { select: { id: true, name: true } },
          events: {
            orderBy: [{ minute: "asc" }, { second: "asc" }, { id: "asc" }],
            select: { id: true, type: true, teamId: true, playerId: true, minute: true, second: true, payload: true, createdAt: true }
          },
          referees: {
            select: { refereeId: true, role: true, referee: { select: { fullName: true } } }
          }
        }
      });
      if (!match) return reply.code(404).send({ error: "not_found" });

      return {
        match: {
          id: match.id.toString(),
          round: match.round,
          kickoffAt: match.kickoffAt.toISOString(),
          status: match.status,
          score: { home: match.homeScore, away: match.awayScore },
          homeTeam: { id: match.homeTeam.id.toString(), name: match.homeTeam.name },
          awayTeam: { id: match.awayTeam.id.toString(), name: match.awayTeam.name },
          venue: match.venue ? { id: match.venue.id.toString(), name: match.venue.name } : null,
          referees: match.referees.map((r) => ({
            refereeId: r.refereeId.toString(),
            role: r.role,
            fullName: r.referee.fullName
          })),
          events: match.events.map((e) => ({
            id: e.id.toString(),
            type: e.type,
            teamId: e.teamId.toString(),
            playerId: e.playerId ? e.playerId.toString() : null,
            minute: e.minute,
            second: e.second,
            payload: e.payload,
            createdAt: e.createdAt.toISOString()
          }))
        }
      };
    }
  );

  app.post(
    "/v1/matches/:matchId/referees",
    { preHandler: [app.authenticate, app.requirePermissions(["referee:manage"])] },
    async (request, reply) => {
      const params = z.object({ matchId: z.string().min(1) }).parse(request.params);
      const body = assignRefereesSchema.parse(request.body);
      const matchId = BigInt(params.matchId);

      const match = await prisma.match.findFirst({
        where: { id: matchId, organizationId: request.auth!.organizationId },
        select: { id: true }
      });
      if (!match) return reply.code(404).send({ error: "not_found" });

      const refereeIds = body.referees.map((r) => BigInt(r.refereeId));
      const count = await prisma.referee.count({
        where: { organizationId: request.auth!.organizationId, id: { in: refereeIds } }
      });
      if (count !== refereeIds.length) return reply.code(400).send({ error: "invalid_referee_ids" });

      await prisma.$transaction(async (tx) => {
        await tx.matchReferee.deleteMany({ where: { matchId } });
        await tx.matchReferee.createMany({
          data: body.referees.map((r) => ({
            matchId,
            refereeId: BigInt(r.refereeId),
            role: r.role
          }))
        });
      });

      return reply.code(204).send();
    }
  );

  app.post(
    "/v1/matches/:matchId/status",
    { preHandler: [app.authenticate, app.requirePermissions(["match:manage"])] },
    async (request, reply) => {
      const params = z.object({ matchId: z.string().min(1) }).parse(request.params);
      const body = setStatusSchema.parse(request.body);
      const matchId = BigInt(params.matchId);

      const match = await prisma.match.findFirst({
        where: { id: matchId, organizationId: request.auth!.organizationId },
        select: { id: true, seasonId: true }
      });
      if (!match) return reply.code(404).send({ error: "not_found" });

      const updated = await prisma.match.update({
        where: { id: matchId },
        data: { status: body.status }
      });

      if (updated.status === "finished") {
        await recomputeStandings(updated.seasonId);
      }

      await deps.publishMatchEvent(matchId, { type: "match_status", matchId: matchId.toString(), status: updated.status });
      return reply.code(204).send();
    }
  );

  app.post(
    "/v1/matches/:matchId/events",
    { preHandler: [app.authenticate, app.requirePermissions(["live:write"])] },
    async (request, reply) => {
      const params = z.object({ matchId: z.string().min(1) }).parse(request.params);
      const body = matchEventSchema.parse(request.body);
      const matchId = BigInt(params.matchId);
      const teamId = BigInt(body.teamId);
      const playerId = body.playerId ? BigInt(body.playerId) : null;

      const match = await prisma.match.findFirst({
        where: { id: matchId, organizationId: request.auth!.organizationId },
        select: { id: true, homeTeamId: true, awayTeamId: true, status: true, seasonId: true, homeScore: true, awayScore: true }
      });
      if (!match) return reply.code(404).send({ error: "not_found" });
      if (teamId !== match.homeTeamId && teamId !== match.awayTeamId) return reply.code(400).send({ error: "invalid_team" });

      const affectsScore =
        body.type === "goal" || body.type === "own_goal" || body.type === "penalty_scored";

      const result = await prisma.$transaction(async (tx) => {
        const event = await tx.matchEvent.create({
          data: {
            matchId,
            teamId,
            playerId: playerId ?? undefined,
            type: body.type,
            minute: body.minute,
            second: body.second,
            payload: body.payload
          }
        });

        let nextHome = match.homeScore;
        let nextAway = match.awayScore;
        if (affectsScore) {
          const scoringForHome =
            body.type === "own_goal" ? teamId === match.awayTeamId : teamId === match.homeTeamId;
          if (scoringForHome) nextHome += 1;
          else nextAway += 1;
        }

        const updated = await tx.match.update({
          where: { id: matchId },
          data: {
            status: match.status === "scheduled" ? "live" : match.status,
            homeScore: nextHome,
            awayScore: nextAway
          },
          select: { status: true, homeScore: true, awayScore: true }
        });

        return { event, updated };
      });

      const payload = {
        type: "match_event",
        matchId: matchId.toString(),
        event: {
          id: result.event.id.toString(),
          type: result.event.type,
          teamId: result.event.teamId.toString(),
          playerId: result.event.playerId ? result.event.playerId.toString() : null,
          minute: result.event.minute,
          second: result.event.second,
          payload: result.event.payload,
          createdAt: result.event.createdAt.toISOString()
        },
        score: { home: result.updated.homeScore, away: result.updated.awayScore },
        status: result.updated.status
      };
      await deps.publishMatchEvent(matchId, payload);

      return reply.code(201).send(payload);
    }
  );

  app.get(
    "/v1/seasons/:seasonId/standings",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const params = z.object({ seasonId: z.string().min(1) }).parse(request.params);
      const seasonId = BigInt(params.seasonId);
      const season = await prisma.competitionSeason.findFirst({
        where: { id: seasonId, competition: { organizationId: request.auth!.organizationId } },
        select: { id: true }
      });
      if (!season) return reply.code(404).send({ error: "not_found" });

      const standings = await prisma.standing.findMany({
        where: { seasonId },
        orderBy: [{ points: "desc" }, { goalsFor: "desc" }, { goalsAgainst: "asc" }],
        select: {
          team: { select: { id: true, name: true } },
          played: true,
          wins: true,
          draws: true,
          losses: true,
          goalsFor: true,
          goalsAgainst: true,
          points: true
        }
      });

      return {
        standings: standings.map((s) => ({
          team: { id: s.team.id.toString(), name: s.team.name },
          played: s.played,
          wins: s.wins,
          draws: s.draws,
          losses: s.losses,
          goalsFor: s.goalsFor,
          goalsAgainst: s.goalsAgainst,
          points: s.points,
          goalDifference: s.goalsFor - s.goalsAgainst
        }))
      };
    }
  );
}

