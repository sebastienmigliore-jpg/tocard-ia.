import { robotsPolicy } from "./robots.mjs";

const BASE_URL = "https://www.geny.com";
const USER_AGENT = "TOCARD-IA/1.0";
const MIN_REQUEST_GAP_MS = 1_500;
const CACHE_MS = 5 * 60 * 1_000;
const PROFILE_CACHE_MS = 6 * 60 * 60 * 1_000;
const MAX_PROFILE_LOOKUPS = 6;
const MAX_HORSE_PROFILE_LOOKUPS = 10;

export class GenyError extends Error {}

function normalizeName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parsePercent(value) {
  if (typeof value === "string") {
    const match = value.replace(",", ".").match(/\d+(?:\.\d+)?/);
    if (!match) return null;
    return Number(match[0]);
  }
  const number = finiteNumber(value);
  if (number === null) return null;
  return number > 0 && number <= 1 ? number * 100 : number;
}

function extractBalancedJson(text, start) {
  const closingCharacters = [];
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") closingCharacters.push("}");
    else if (char === "[") closingCharacters.push("]");
    else if (char === "}" || char === "]") {
      if (closingCharacters.pop() !== char) {
        throw new GenyError("Données statistiques mal formées dans la fiche Geny.");
      }
      if (closingCharacters.length === 0) return JSON.parse(text.slice(start, index + 1));
    }
  }
  throw new GenyError("Données statistiques incomplètes dans la fiche Geny.");
}

function nextFlightText(html) {
  let output = "";
  const chunks = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  for (const match of String(html).matchAll(chunks)) {
    output += JSON.parse(`"${match[1]}"`);
  }
  return output;
}

function parisDate(date) {
  return new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(date);
}

function raceDateId(date, meeting, course) {
  const [year, month, day] = date.split("-");
  return `${day}${month}${year}-R${meeting}-C${course}`;
}

function decodeHtml(value) {
  const named = {
    amp: "&",
    apos: "'",
    eacute: "é",
    egrave: "è",
    ecirc: "ê",
    agrave: "à",
    acirc: "â",
    ccedil: "ç",
    nbsp: " ",
    ocirc: "ô",
    ugrave: "ù",
    ucirc: "û",
  };
  return String(value ?? "")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (entity, name) => named[name.toLowerCase()] ?? entity);
}

function htmlText(value) {
  return decodeHtml(String(value ?? "")
    .replace(/<br\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function numericValue(value) {
  const text = htmlText(value).replace(/\s/g, "").replace(",", ".");
  const fraction = text.match(/^(\d+(?:\.\d+)?)\/1$/);
  const match = text.match(/\d+(?:\.\d+)?/);
  const number = Number(fraction?.[1] ?? match?.[0]);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function parseMusic(value) {
  const tokens = [...String(value ?? "").matchAll(/(\d{1,2}|D(?:a|m|q)?|T|A|R|NP|0)(?:['’]?[a-z]{0,2})/gi)];
  return tokens.slice(0, 5).map((match) => {
    const token = match[1].toUpperCase();
    return /^\d+$/.test(token) && Number(token) >= 1 && Number(token) <= 30
      ? Number(token)
      : null;
  });
}

function horseProfileValue(value) {
  return typeof value === "string" ? value : value?.nom ?? value?.libelle ?? null;
}

function moneyValue(value) {
  if (value && typeof value === "object") {
    return moneyValue(value.total ?? value.montant ?? value.value ?? value.gains);
  }
  const normalized = String(value ?? "").replace(/\s/g, "").replace(",", ".").replace(/[^\d.]/g, "");
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function performanceDate(performance) {
  const date = performance?.reunion?.dateReunion
    ?? performance?.dateReunion
    ?? performance?.date
    ?? null;
  if (typeof date !== "string") return null;
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})/)
    ?? date.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (!match) return null;
  const year = match[1].length === 4 ? Number(match[1]) : Number(match[3]);
  const month = Number(match[2]);
  const day = Number(match[1].length === 4 ? match[3] : match[1]);
  const timestamp = Date.UTC(year, month - 1, day);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function parseGenyHorseProfile(html, raceDate) {
  const flight = nextFlightText(html);
  let horse = null;
  const horseMarker = flight.indexOf('"cheval":');
  if (horseMarker >= 0) {
    const start = flight.indexOf("{", horseMarker);
    if (start >= 0) horse = extractBalancedJson(flight, start);
  }

  const referenceDate = performanceDate({ date: raceDate });
  let pastPerformances = [];
  const performancesMarker = flight.indexOf('"performances":[');
  if (performancesMarker >= 0) {
    const start = flight.indexOf("[", performancesMarker);
    const performances = extractBalancedJson(flight, start);
    pastPerformances = performances
      .map((performance) => ({
        date: performanceDate(performance),
        place: Number.isInteger(Number(performance?.rang)) && Number(performance.rang) > 0
          ? Number(performance.rang)
          : null,
      }))
      .filter((performance) => performance.date !== null
        && (referenceDate === null || performance.date < referenceDate))
      .sort((left, right) => right.date - left.date);
  }

  const latestDate = pastPerformances[0]?.date;
  return {
    owner: horseProfileValue(horse?.proprietaire),
    earnings: moneyValue(horse?.gainsCarriere ?? horse?.totalGains ?? horse?.gains),
    performances: pastPerformances.slice(0, 5).map(({ place }) => place),
    daysRest: referenceDate !== null && latestDate !== undefined
      ? Math.max(0, Math.floor((referenceDate - latestDate) / 86_400_000))
      : null,
  };
}

export function parseGenyProgramme(html, date) {
  const flight = nextFlightText(html);
  const races = new Map();
  let start = flight.indexOf('{"reunion":');
  while (start >= 0) {
    let block;
    try {
      block = extractBalancedJson(flight, start);
    } catch {
      break;
    }
    const reunion = block?.reunion;
    if (reunion && Array.isArray(block.courseInfos)) {
      for (const info of block.courseInfos) {
        const genyId = Number(info?.id);
        const meeting = Number(reunion.numeroPmu);
        const course = Number(info?.numeroCourse);
        if (
          !Number.isInteger(genyId) || genyId < 1
          || !Number.isInteger(meeting) || meeting < 1
          || !Number.isInteger(course) || course < 1
          || !info?.slug
        ) continue;
        const key = String(genyId);
        if (races.has(key)) continue;
        const meetingName = reunion.hippodrome?.nom ?? reunion.nomReunion ?? "Hippodrome";
        const id = raceDateId(date, meeting, course);
        races.set(key, {
          id: key,
          url: key,
          zeturfId: id,
          number: Number.isInteger(meeting) && Number.isInteger(course) ? `R${meeting}C${course}` : "",
          time: String(info.heureCourse ?? "").match(/\b\d{1,2}:\d{2}\b/)?.[0] ?? "",
          name: `${meetingName} · ${info.nomPrix ?? `Course ${course}`}`,
          racecourse: meetingName,
          sourceUrl: `${BASE_URL}/course/${genyId}-${info.slug}/partants-pronostics`,
          date,
        });
      }
    }
    start = flight.indexOf('{"reunion":', start + 1);
  }
  return [...races.values()];
}

export function parseGenyPartants(html) {
  const table = String(html ?? "").match(/<table\b(?=[^>]*\bid=["']tableau_partants["'])[^>]*>([\s\S]*?)<\/table>/i);
  if (!table) return [];

  const headerRow = table[1].match(/<tr\b[^>]*>([\s\S]*?)<\/tr>/i)?.[1] ?? "";
  const headers = [...headerRow.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)]
    .map((match) => normalizeName(htmlText(match[1])));
  const indexOf = (pattern, fallback) => {
    const index = headers.findIndex((header) => pattern.test(header));
    return index >= 0 ? index : fallback;
  };
  const columns = {
    number: indexOf(/^(N|NUM|NUMERO)$/, 0),
    name: indexOf(/CHEVAL/, 1),
    driver: indexOf(/JOCKEY|DRIVER/, 6),
    trainer: indexOf(/ENTRAINEUR/, 7),
    music: indexOf(/MUSIQUE/, 8),
    odds: indexOf(/COTE/, -1),
    owner: indexOf(/PROPRIETAIRE/, -1),
    earnings: indexOf(/GAINS/, -1),
  };

  const starters = [];
  const rows = table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const row of rows) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => match[1]);
    if (cells.length <= Math.max(columns.number, columns.name)) continue;
    const number = Number(htmlText(cells[columns.number]));
    const name = htmlText(cells[columns.name]);
    if (!Number.isInteger(number) || number < 1 || !name) continue;

    const music = htmlText(cells[columns.music] ?? "");
    const quote = columns.odds >= 0 ? numericValue(cells[columns.odds] ?? "") : null;
    const profileReference = cells[columns.name].match(/(?:\/fr\/cheval\/(\d+)|_h(\d+))/i);
    starters.push({
      id: `${number}-${normalizeName(name).replaceAll(" ", "-")}`,
      number,
      name,
      horseProfileId: profileReference ? Number(profileReference[1] ?? profileReference[2]) : null,
      music,
      performances: parseMusic(music),
      driver: htmlText(cells[columns.driver] ?? "") ? { name: htmlText(cells[columns.driver]) } : null,
      trainer: htmlText(cells[columns.trainer] ?? "") ? { name: htmlText(cells[columns.trainer]) } : null,
      owner: columns.owner >= 0 ? htmlText(cells[columns.owner] ?? "") || null : null,
      earnings: columns.earnings >= 0 ? moneyValue(cells[columns.earnings] ?? "") : null,
      winOdds: quote === null ? null : { min: quote, max: quote, source: "cote de référence Geny" },
      placeOdds: null,
    });
  }
  return starters;
}

export function parseGenySelections(html) {
  const flight = nextFlightText(html);
  const marker = flight.indexOf('"geny":');
  if (marker < 0) return { ranks: [], outsiderRanks: [] };
  const start = flight.indexOf("{", marker);
  if (start < 0) return { ranks: [], outsiderRanks: [] };
  const data = extractBalancedJson(flight, start);
  const meta = data?.metaData;
  if (!meta) return { ranks: [], outsiderRanks: [] };
  const numbers = (items) => [...new Set((items ?? [])
    .map((item) => Number(item?.numero ?? item?.number))
    .filter((number) => Number.isInteger(number) && number > 0 && number <= 30))];
  return {
    ranks: numbers([...(meta.listeBase ?? []), ...(meta.listeBelleChance ?? []), ...(meta.listeOutsider ?? [])]),
    outsiderRanks: numbers(meta.listeOutsider),
  };
}

export function parseGenySearchResults(html) {
  const pattern = /popUp\(\s*['"]fr\/(jockey|entraineur)\/(\d+)['"][^>]*>\s*<strong>\s*(?:Jockey|Entra[iî]neur)\s*-\s*([^<]+?)\s*<\/strong>/gi;
  const results = new Map();
  for (const match of String(html ?? "").matchAll(pattern)) {
    const key = `${match[1]}:${match[2]}`;
    results.set(key, { kind: match[1], id: Number(match[2]), name: match[3].trim() });
  }
  return [...results.values()];
}

export function chooseGenyPerson(results, kind, query) {
  const queryParts = normalizeName(query).split(" ").filter(Boolean);
  const surname = queryParts.at(-1);
  if (!surname) return null;
  let matches = results.filter((result) => (
    result.kind === kind && normalizeName(result.name).split(" ").includes(surname)
  ));

  const initial = queryParts.length > 1 && queryParts[0].length === 1 ? queryParts[0] : null;
  if (initial) {
    matches = matches.filter((result) => normalizeName(result.name).split(" ")[0]?.startsWith(initial));
  }
  return matches.length === 1 ? matches[0] : null;
}

export function parseGenyProfileStats(html) {
  const flight = nextFlightText(html);
  const marker = flight.indexOf('"statistiques":');
  if (marker < 0) return null;
  const start = flight.indexOf("{", marker);
  if (start < 0) return null;
  const statistics = extractBalancedJson(flight, start);
  const all = statistics.all ?? {};
  const starts = finiteNumber(all.nbCourses);
  const explicitRate = parsePercent(all.reussitePlaceDansLes3);
  const placeCount = finiteNumber(all.nbPlacesDansLes3);
  const podiumRate = explicitRate ?? (
    starts > 0 && placeCount !== null ? (placeCount / starts) * 100 : null
  );
  if (starts === null || podiumRate === null || podiumRate < 0 || podiumRate > 100) return null;
  return { starts, podiumRate };
}

export function createGenyProvider({
  fetchImpl = fetch,
  now = () => Date.now(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
} = {}) {
  let robotsPromise;
  let lastRequestAt = 0;
  const cache = new Map();

  async function readRobots() {
    if (!robotsPromise) {
      robotsPromise = (async () => {
        let response;
        try {
          response = await fetchImpl(`${BASE_URL}/robots.txt`, {
            headers: { "user-agent": USER_AGENT },
            signal: AbortSignal.timeout(10_000),
          });
        } catch (error) {
          throw new GenyError(`Impossible de vérifier robots.txt de Geny : ${error.message}`);
        }
        if (response.status === 404) return "";
        if (!response.ok) throw new GenyError(`Impossible de lire robots.txt de Geny (${response.status}).`);
        return response.text();
      })();
    }
    try {
      return await robotsPromise;
    } catch (error) {
      robotsPromise = null;
      throw error;
    }
  }

  async function getText(url, cacheDuration = PROFILE_CACHE_MS) {
    const cached = cache.get(url);
    if (cached && cached.expiresAt > now()) return cached.text;

    const policy = robotsPolicy(await readRobots(), new URL(url).pathname, USER_AGENT);
    if (!policy.allowed) throw new GenyError(`robots.txt interdit à TOCARD IA la lecture de ${new URL(url).pathname}.`);
    const delay = Math.max(MIN_REQUEST_GAP_MS, policy.delayMs);
    const wait = lastRequestAt + delay - now();
    if (wait > 0) await sleep(wait);

    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: "text/html", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error) {
      throw new GenyError(`Impossible de joindre Geny : ${error.message}`);
    }
    lastRequestAt = now();
    if (response.status === 403 || response.status === 429) {
      throw new GenyError(`Geny refuse la requête (${response.status}) ; la source est ignorée sans contournement.`);
    }
    if (!response.ok) throw new GenyError(`Geny a répondu avec le statut ${response.status}.`);
    const text = await response.text();
    cache.set(url, { text, expiresAt: now() + cacheDuration });
    return text;
  }

  async function getProfile(kind, personName) {
    const type = kind === "driver" ? "jockey" : "entraineur";
    const searchUrl = `${BASE_URL}/recherche?q=${encodeURIComponent(personName)}`;
    const searchResults = parseGenySearchResults(await getText(searchUrl));
    const person = chooseGenyPerson(searchResults, type, personName);
    if (!person) return null;

    const url = `${BASE_URL}/fr/${type}/${person.id}`;
    const stats = parseGenyProfileStats(await getText(url));
    return stats ? { ...stats, name: person.name, url } : null;
  }

  async function getHorseProfile(horseId, raceId, raceDate) {
    const url = `${BASE_URL}/fr/cheval/${horseId}/course/${raceId}`;
    const profile = parseGenyHorseProfile(await getText(url), raceDate);
    return { ...profile, url };
  }

  return {
    async getTodayRaces() {
      const date = parisDate(new Date(now()));
      const source = `${BASE_URL}/programme/${date}`;
      const races = parseGenyProgramme(await getText(source, CACHE_MS), date);
      if (races.length === 0) {
        throw new GenyError("Aucune course exploitable n’a été trouvée dans le programme Geny du jour.");
      }
      return {
        races,
        fetchedAt: new Date(now()).toISOString(),
        source,
      };
    },

    async getRace(id) {
      const { races, source } = await this.getTodayRaces();
      const race = races.find((item) => item.id === String(id));
      if (!race) throw new GenyError("La course choisie n’est plus présente dans le programme Geny du jour.");
      const raceHtml = await getText(race.sourceUrl, CACHE_MS);
      const starters = parseGenyPartants(raceHtml);
      if (starters.length === 0) {
        throw new GenyError("Les partants ou les cotes de référence n’ont pas été reconnus sur la page Geny.");
      }
      const genySelections = parseGenySelections(raceHtml);
      const sourceWarnings = starters.some((horse) => horse.winOdds === null)
        ? ["Une ou plusieurs cotes de référence Geny sont absentes."]
        : [];
      return {
        ...race,
        starters,
        genyRanks: genySelections.ranks,
        genyOutsiderRanks: genySelections.outsiderRanks,
        sourceWarnings,
        sources: [{ name: "Programme et partants Geny", url: race.sourceUrl }],
        fetchedAt: new Date(now()).toISOString(),
        source,
      };
    },

    async enrichStarters(starters, { raceId, raceDate } = {}) {
      const shortlist = starters
        .filter((horse) => (
          Number.isFinite(horse.winOdds?.min)
          && horse.winOdds.min > 20
          && horse.horseProfileId
          && raceId
          && raceDate
        ))
        .slice(0, MAX_HORSE_PROFILE_LOOKUPS);

      const horseProfileData = new Map();
      const warnings = [];
      const sources = [];
      for (const horse of shortlist) {
        try {
          const profile = await getHorseProfile(horse.horseProfileId, raceId, raceDate);
          horseProfileData.set(horse.id, profile);
          sources.push({ name: `Fiche Geny — ${horse.name}`, url: profile.url });
        } catch (error) {
          warnings.push(error.message);
        }
      }

      const horsesWithProfiles = starters.map((horse) => {
        const profile = horseProfileData.get(horse.id);
        if (!profile) return horse;
        return {
          ...horse,
          owner: profile.owner ?? horse.owner,
          earnings: profile.earnings ?? horse.earnings,
          performances: profile.performances.some((place) => place !== null)
            ? profile.performances
            : horse.performances,
          daysRest: profile.daysRest,
          horseProfileUrl: profile.url,
        };
      });

      const people = new Map();
      for (const horse of horsesWithProfiles.filter((item) => item.winOdds?.min > 20)) {
        if (horse.driver?.name) people.set(`driver:${horse.driver.name}`, { kind: "driver", name: horse.driver.name });
        if (horse.trainer?.name) people.set(`trainer:${horse.trainer.name}`, { kind: "trainer", name: horse.trainer.name });
      }

      const profileStats = new Map();
      if (people.size) sources.push({ name: "Geny — profils drivers/entraîneurs", url: BASE_URL });
      for (const [key, person] of [...people.entries()].slice(0, MAX_PROFILE_LOOKUPS)) {
        try {
          const profile = await getProfile(person.kind, person.name);
          if (!profile) {
            warnings.push(`Profil Geny introuvable ou incomplet pour ${person.kind} ${person.name}.`);
            continue;
          }
          profileStats.set(key, profile);
          sources.push({ name: `Statistiques Geny — ${profile.name}`, url: profile.url });
        } catch (error) {
          warnings.push(error.message);
          break;
        }
      }

      const enriched = horsesWithProfiles.map((horse) => ({
        ...horse,
        driverStats: profileStats.get(`driver:${horse.driver?.name}`) ?? null,
        trainerStats: profileStats.get(`trainer:${horse.trainer?.name}`) ?? null,
      }));
      return {
        starters: enriched,
        sourceWarnings: warnings,
        sources,
      };
    },
  };
}
