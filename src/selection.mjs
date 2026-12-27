const MIN_WIN_ODDS = 20;
const MIN_PROFILE_STARTS = 20;

function normalize(values, { descending = false } = {}) {
  const available = values.filter((value) => Number.isFinite(value));
  if (available.length === 0) return values.map(() => null);

  const min = Math.min(...available);
  const max = Math.max(...available);
  if (min === max) return values.map((value) => Number.isFinite(value) ? 0.5 : null);

  return values.map((value) => {
    if (!Number.isFinite(value)) return null;
    const score = (value - min) / (max - min);
    return descending ? 1 - score : score;
  });
}

function mean(values) {
  const available = values.filter((value) => Number.isFinite(value));
  return available.length ? available.reduce((sum, value) => sum + value, 0) / available.length : null;
}

function validOdds(odds) {
  return Number.isFinite(odds?.min) && Number.isFinite(odds?.max)
    && odds.min > 0 && odds.max >= odds.min;
}

function validProfile(profile) {
  return Number.isFinite(profile?.starts)
    && profile.starts >= MIN_PROFILE_STARTS
    && Number.isFinite(profile?.podiumRate)
    && profile.podiumRate >= 0
    && profile.podiumRate <= 100;
}

function formPoints(performances) {
  if (!Array.isArray(performances) || performances.length < 5) return null;
  return performances.slice(0, 5).reduce((score, place) => {
    const numericPlace = Number(place);
    return score + (Number.isInteger(numericPlace) && numericPlace >= 1 && numericPlace <= 6
      ? 7 - numericPlace
      : 0);
  }, 0);
}

function podiumCount(performances) {
  return performances.slice(0, 5).filter((place) => (
    Number.isInteger(Number(place)) && Number(place) >= 1 && Number(place) <= 3
  )).length;
}

export function createSelections(starters, { zeturfRanks = [], minimumWinOdds = MIN_WIN_ODDS } = {}) {
  if (!Array.isArray(starters) || starters.length === 0) {
    return { selections: [], outsiderConfirmed: false, reason: "Aucun partant exploitable n’a été trouvé." };
  }

  const horses = starters.map((starter) => ({
    ...starter,
    form: formPoints(starter.performances),
    recentPodiums: Array.isArray(starter.performances) ? podiumCount(starter.performances) : 0,
    marketPlaceRank: null,
    zeturfRank: null,
  }));

  const placeMarket = [...horses]
    .filter((horse) => validOdds(horse.placeOdds))
    .sort((left, right) => left.placeOdds.min - right.placeOdds.min);
  placeMarket.forEach((horse, index) => {
    horse.marketPlaceRank = index + 1;
  });

  const normalizedForm = normalize(horses.map((horse) => horse.form));
  const normalizedPlaceMarket = normalize(
    horses.map((horse) => validOdds(horse.placeOdds) ? horse.placeOdds.min : null),
    { descending: true },
  );
  const normalizedCareerPlaces = normalize(horses.map((horse) => (
    Number.isFinite(horse.careerPlaceRate) ? horse.careerPlaceRate : null
  )));
  const normalizedDrivers = normalize(horses.map((horse) => (
    validProfile(horse.driverStats) ? horse.driverStats.podiumRate : null
  )));
  const normalizedTrainers = normalize(horses.map((horse) => (
    validProfile(horse.trainerStats) ? horse.trainerStats.podiumRate : null
  )));
  const zeturfRankByNumber = new Map(zeturfRanks.map((number, index) => [Number(number), index + 1]));
  const normalizedZeturf = zeturfRanks.length
    ? horses.map((horse) => {
        const rank = zeturfRankByNumber.get(Number(horse.number));
        horse.zeturfRank = rank ?? null;
        return rank ? (zeturfRanks.length - rank + 1) / zeturfRanks.length : 0;
      })
    : horses.map(() => null);

  const ranked = horses.map((horse, index) => {
    const supportingSignals = [
      normalizedPlaceMarket[index],
      normalizedCareerPlaces[index],
      normalizedZeturf[index],
      normalizedDrivers[index],
      normalizedTrainers[index],
    ];
    return {
      ...horse,
      formScore: normalizedForm[index],
      placeScore: mean([normalizedForm[index], ...supportingSignals]),
      supportingSignalCount: supportingSignals.filter(Number.isFinite).length,
    };
  });

  const candidates = ranked
    .filter((horse) => (
      horse.form !== null
      && horse.recentPodiums > 0
      && validOdds(horse.winOdds)
      && horse.winOdds.min >= minimumWinOdds
    ))
    .sort((left, right) => (
      right.placeScore - left.placeScore
      || right.recentPodiums - left.recentPodiums
      || left.winOdds.min - right.winOdds.min
      || (Number(left.number) || Number.MAX_SAFE_INTEGER) - (Number(right.number) || Number.MAX_SAFE_INTEGER)
    ));

  const selections = candidates.slice(0, 3).map((horse) => ({
    ...horse,
    evidence: [
      `${horse.recentPodiums}/5 arrivées dans les trois premiers`,
      horse.winOdds?.source ? `${horse.winOdds.source} ${horse.winOdds.min}` : null,
      validOdds(horse.placeOdds) ? `cote placé ${horse.placeOdds.min}–${horse.placeOdds.max}` : null,
      Number.isFinite(horse.careerPlaceRate) ? `${Math.round(horse.careerPlaceRate)} % de places en carrière` : null,
      horse.zeturfRank ? `ZEturf ${horse.zeturfRank}e choix` : null,
      validProfile(horse.driverStats) ? `driver ${Math.round(horse.driverStats.podiumRate)} % podium` : null,
      validProfile(horse.trainerStats) ? `entraîneur ${Math.round(horse.trainerStats.podiumRate)} % podium` : null,
    ].filter(Boolean),
  }));

  let reason;
  if (selections.length > 0) {
    reason = `Outsiders retenus : cote de référence Geny d’au moins ${minimumWinOdds} et au moins une arrivée dans les trois premiers sur les cinq dernières performances. Les recoupements disponibles affinent le classement ; la cote peut évoluer et ce classement n’est pas une probabilité.`;
  } else if (ranked.every((horse) => !validOdds(horse.winOdds))) {
    reason = "Les cotes de référence Geny ne sont pas disponibles : impossible de confirmer une grosse cote sans les inventer.";
  } else {
    reason = `Aucun partant ne réunit une cote de référence Geny d’au moins ${minimumWinOdds}, une arrivée récente dans les trois premiers et un signal de placement vérifiable.`;
  }

  return { selections, outsiderConfirmed: selections.length > 0, reason };
}
