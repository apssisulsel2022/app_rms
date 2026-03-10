import { prisma } from "../db/prisma.js";

type TeamAgg = {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
};

function emptyAgg(): TeamAgg {
  return { played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, points: 0 };
}

export async function recomputeStandings(seasonId: bigint) {
  const matches = await prisma.match.findMany({
    where: { seasonId, status: "finished" },
    select: { homeTeamId: true, awayTeamId: true, homeScore: true, awayScore: true }
  });

  const map = new Map<string, TeamAgg>();
  const get = (teamId: bigint) => {
    const key = teamId.toString();
    const existing = map.get(key);
    if (existing) return existing;
    const agg = emptyAgg();
    map.set(key, agg);
    return agg;
  };

  for (const m of matches) {
    const home = get(m.homeTeamId);
    const away = get(m.awayTeamId);

    home.played += 1;
    away.played += 1;

    home.goalsFor += m.homeScore;
    home.goalsAgainst += m.awayScore;
    away.goalsFor += m.awayScore;
    away.goalsAgainst += m.homeScore;

    if (m.homeScore > m.awayScore) {
      home.wins += 1;
      away.losses += 1;
      home.points += 3;
    } else if (m.homeScore < m.awayScore) {
      away.wins += 1;
      home.losses += 1;
      away.points += 3;
    } else {
      home.draws += 1;
      away.draws += 1;
      home.points += 1;
      away.points += 1;
    }
  }

  const entries = [...map.entries()].map(([teamId, agg]) => ({
    seasonId,
    teamId: BigInt(teamId),
    ...agg
  }));

  await prisma.$transaction(async (tx) => {
    await tx.standing.deleteMany({ where: { seasonId } });
    if (entries.length > 0) {
      await tx.standing.createMany({ data: entries });
    }
  });
}

