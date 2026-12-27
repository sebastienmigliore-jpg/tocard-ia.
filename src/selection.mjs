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
  if (!Array.isArray(performances)) return null;
  const recent = performances.slice(0, 5);
  const knownResults = recent.filter((place) => (
    Number.isInteger(Number(place)) && Number(place) >= 1 && Number(place) <= 30
  ));
  if (knownResults.length < 3) return null;
  return recent.reduce((score, place) => {
    const numericPlace = Number(place);
    return score + (Number.isInteger(numericPlace) && numericPlace >= 1 && numericPlace <= 6
      ? 7 - numericPlace
      : 0);
  }, 0);
}

function knownFormCount(performances) {
  return Array.isArray(performances)
    ? performances.slice(0, 5).filter((place) => (
      Number.isInteger(Number(place)) && Number(place) >= 1 && Number(place) <= 30
    )).length
    : 0;
}

function restScore(days) {
  if (!Number.isFinite(days) || days < 0) return null;
  if (days >= 14 && days <= 60) return 1;
  if (days >= 7 && days <= 90) return 0.7;
  if (days <= 120) return 0.4;
  return 0.2;
}

function podiumCount(performances) {
  return performances.slice(0, 5).filter((place) => (
    Number.isInteger(Number(place)) && Number(place) >= 1 && Number(place) <= 3
  )).length;
}

export function createSelections(starters, {
  zeturfRanks = [],
  genyRanks = [],
  genyOutsiderRanks = [],
  canalturfRanks = [],
  minimumWinOdds = MIN_WIN_ODDS,
} = {}) {
  if (!Array.isArray(starters) || starters.length === 0) {
    return { selections: [], outsiderConfirmed: false, reason: "Aucun partant exploitable n’a été trouvé." };
  }

  const horses = starters.map((starter) => ({
    ...starter,
    form: formPoints(starter.performances),
    formStarts: knownFormCount(starter.performances),
    recentPodiums: Array.isArray(starter.performances) ? podiumCount(starter.performances) : 0,
    marketPlaceRank: null,
    zeturfRank: null,
    genyRank: null,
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
  const normalizedEarnings = normalize(horses.map((horse) => (
    Number.isFinite(horse.earnings) && horse.earnings > 0 ? Math.log1p(horse.earnings) : null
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
  const genyRankByNumber = new Map(genyRanks.map((number, index) => [Number(number), index + 1]));
  const genyOutsiderSet = new Set(genyOutsiderRanks.map(Number));
  const normalizedGeny = genyRanks.length
    ? horses.map((horse) => {
        const rank = genyRankByNumber.get(Number(horse.number));
        horse.genyRank = rank ?? null;
        return rank ? (genyRanks.length - rank + 1) / genyRanks.length : 0;
      })
    : horses.map(() => null);
  const canalturfRankByNumber = new Map(canalturfRanks.map((number, index) => [Number(number), index + 1]));
  const normalizedCanalturf = canalturfRanks.length
    ? horses.map((horse) => {
        const rank = canalturfRankByNumber.get(Number(horse.number));
        horse.canalturfRank = rank ?? null;
        return rank ? (canalturfRanks.length - rank + 1) / canalturfRanks.length : 0;
      })
    : horses.map(() => null);

  const ranked = horses.map((horse, index) => {
    const supportingSignals = [
      normalizedPlaceMarket[index],
      normalizedCareerPlaces[index],
      normalizedEarnings[index],
      restScore(horse.daysRest),
      normalizedZeturf[index],
      normalizedGeny[index],
      normalizedCanalturf[index],
      normalizedDrivers[index],
      normalizedTrainers[index],
    ];
    return {
      ...horse,
      formScore: normalizedForm[index],
      placeScore: mean([normalizedForm[index], ...supportingSignals]),
      analysisSignalCount: [
        normalizedForm[index],
        normalizedPlaceMarket[index],
        normalizedCareerPlaces[index],
        normalizedEarnings[index],
        restScore(horse.daysRest),
        normalizedZeturf[index],
        normalizedGeny[index],
        normalizedCanalturf[index],
        normalizedDrivers[index],
        normalizedTrainers[index],
      ].filter(Number.isFinite).length,
    };
  });

  const candidates = ranked
    .filter((horse) => (
      validOdds(horse.winOdds)
      && horse.winOdds.min > minimumWinOdds
      && horse.analysisSignalCount > 0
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
      horse.recentPodiums > 0 ? `${horse.recentPodiums}/5 podiums récents` : null,
      Number.isFinite(horse.form) ? `forme récente ${horse.form}/${horse.formStarts * 6}` : null,
      horse.winOdds?.source ? `${horse.winOdds.source} ${horse.winOdds.min}` : null,
      validOdds(horse.placeOdds) ? `cote placé ${horse.placeOdds.min}–${horse.placeOdds.max}` : null,
      Number.isFinite(horse.careerPlaceRate) ? `${Math.round(horse.careerPlaceRate)} % de places en carrière` : null,
      Number.isFinite(horse.earnings) ? `gains carrière ${new Intl.NumberFormat("fr-FR").format(horse.earnings)} €` : null,
      horse.owner ? `propriétaire ${horse.owner}` : null,
      Number.isFinite(horse.daysRest) ? `${horse.daysRest} jours de repos` : null,
      horse.zeturfRank ? `ZEturf ${horse.zeturfRank}e choix` : null,
      horse.genyRank ? `Geny ${horse.genyRank}e choix` : null,
      genyOutsiderSet.has(Number(horse.number)) ? "outsider repéré par Geny" : null,
      horse.canalturfRank ? `Canalturf ${horse.canalturfRank}e choix` : null,
      validProfile(horse.driverStats) ? `driver ${Math.round(horse.driverStats.podiumRate)} % podium` : null,
      validProfile(horse.trainerStats) ? `entraîneur ${Math.round(horse.trainerStats.podiumRate)} % podium` : null,
    ].filter(Boolean),
  }));

  let reason;
  if (selections.length > 0) {
    reason = `Outsiders retenus : cote de référence Geny strictement supérieure à ${minimumWinOdds}/1. Le classement croise la forme récente, le repos, les gains et les statistiques disponibles du driver et de l’entraîneur ; les données absentes ne sont pas inventées. Ce score n’est pas une probabilité.`;
  } else if (ranked.every((horse) => !validOdds(horse.winOdds))) {
    reason = "Les cotes de référence Geny ne sont pas disponibles : impossible de confirmer une grosse cote sans les inventer.";
  } else if (!ranked.some((horse) => validOdds(horse.winOdds) && horse.winOdds.min > minimumWinOdds)) {
    reason = `Aucun partant n’a une cote de référence Geny strictement supérieure à ${minimumWinOdds}/1.`;
  } else {
    reason = `Les partants dépassant ${minimumWinOdds}/1 n’ont pas assez de données de forme ou de profil vérifiables pour produire une analyse crédible.`;
  }

  return { selections, outsiderConfirmed: selections.length > 0, reason };
}
