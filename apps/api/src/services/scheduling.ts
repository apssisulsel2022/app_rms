export type RoundRobinFixture = {
  round: number;
  homeTeamId: bigint;
  awayTeamId: bigint;
};

export function generateRoundRobinFixtures(teamIds: bigint[]): RoundRobinFixture[] {
  if (teamIds.length < 2) return [];

  const teams = [...teamIds];
  const hasBye = teams.length % 2 === 1;
  if (hasBye) teams.push(BigInt(0));

  const n = teams.length;
  const rounds = n - 1;
  const half = n / 2;

  const fixtures: RoundRobinFixture[] = [];

  let rotation = [...teams];
  for (let round = 1; round <= rounds; round++) {
    for (let i = 0; i < half; i++) {
      const a = rotation[i];
      const b = rotation[n - 1 - i];
      if (a === BigInt(0) || b === BigInt(0)) continue;
      if (round % 2 === 1) {
        fixtures.push({ round, homeTeamId: a, awayTeamId: b });
      } else {
        fixtures.push({ round, homeTeamId: b, awayTeamId: a });
      }
    }

    const fixed = rotation[0];
    const rest = rotation.slice(1);
    rest.unshift(rest.pop()!);
    rotation = [fixed, ...rest];
  }

  return fixtures;
}

export function computeKickoffAt(
  kickoffStart: Date,
  round: number,
  roundIntervalDays: number,
  kickoffTime: { hour: number; minute: number }
) {
  const d = new Date(kickoffStart.getTime());
  d.setUTCDate(d.getUTCDate() + (round - 1) * roundIntervalDays);
  d.setUTCHours(kickoffTime.hour, kickoffTime.minute, 0, 0);
  return d;
}

