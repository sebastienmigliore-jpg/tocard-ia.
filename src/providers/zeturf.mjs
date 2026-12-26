import { robotsPolicy } from "./robots.mjs";
export { robotsPolicy } from "./robots.mjs";

const BASE_URL = "https://www.zeturf.fr";
const PROGRAM_URL = `${BASE_URL}/fr/programmes-et-pronostics-du-jour`;
const USER_AGENT = "TOCARD-IA/1.0";
const MIN_REQUEST_GAP_MS = 1_500;
const CACHE_MS = 15 * 60 * 1_000;

export class ZeturfError extends Error {}

function raceDate(id) {
  const match = typeof id === "string" && id.match(/^(\d{2})(\d{2})(\d{4})-R(\d+)-C(\d+)$/);
  if (!match) throw new ZeturfError("Identifiant de course invalide pour le rapprochement ZEturf.");
  return {
    date: `${match[3]}-${match[2]}-${match[1]}`,
    meeting: Number(match[4]),
    course: Number(match[5]),
  };
}

export function parseZeturfProgramme(html, date) {
  const pattern = new RegExp(
    `href=["'](/fr/course-du-jour/${date}/R(\\d+)C(\\d+)-([a-z0-9-]+))/?["']`,
    "gi",
  );
  const races = new Map();
  for (const match of String(html ?? "").matchAll(pattern)) {
    const key = `R${Number(match[2])}C${Number(match[3])}`;
    if (!races.has(key)) {
      races.set(key, {
        meeting: Number(match[2]),
        course: Number(match[3]),
        url: new URL(match[1], BASE_URL).href,
      });
    }
  }
  return [...races.values()];
}

export function parseZeturfRanks(html) {
  const text = String(html ?? "");
  const choiceIndex = text.search(/id=["']notre-choix["']/i);
  if (choiceIndex >= 0) {
    const scope = text.slice(choiceIndex, choiceIndex + 20_000);
    const list = scope.match(/<div\b[^>]*class=["'][^"']*\blist\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (list) {
      const ranks = list[1].match(/\d+/g)?.map(Number) ?? [];
      const uniqueRanks = [...new Set(ranks.filter((number) => number > 0 && number <= 30))];
      if (uniqueRanks.length) return uniqueRanks;
    }
  }

  const cards = text.match(/<div\b[^>]*class=["'][^"']*\bprono-cards\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (!cards) return null;
  const ranks = [...cards[1].matchAll(/class=["']numero-cheval-card["'][^>]*>\s*(\d+)\s*</gi)]
    .map((match) => Number(match[1]));
  const uniqueRanks = [...new Set(ranks.filter((number) => number > 0 && number <= 30))];
  return uniqueRanks.length ? uniqueRanks : null;
}

function normalizedPlace(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function readText(response, url) {
  if (response.status === 403 || response.status === 429) {
    throw new ZeturfError(`ZEturf refuse la requête (${response.status}) ; la source est ignorée sans contournement.`);
  }
  if (!response.ok) throw new ZeturfError(`ZEturf a répondu avec le statut ${response.status} pour ${url}.`);
  return response.text();
}

export function createZeturfProvider({
  fetchImpl = fetch,
  now = () => Date.now(),
  sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
} = {}) {
  let robotsTextPromise;
  let lastRequestAt = 0;
  const pageCache = new Map();

  async function robotsText() {
    if (!robotsTextPromise) {
      robotsTextPromise = (async () => {
        let response;
        try {
          response = await fetchImpl(`${BASE_URL}/robots.txt`, {
            headers: { "user-agent": USER_AGENT },
            signal: AbortSignal.timeout(10_000),
          });
        } catch (error) {
          throw new ZeturfError(`Impossible de vérifier les règles robots.txt de ZEturf : ${error.message}`);
        }
        if (response.status === 404) return "";
        if (!response.ok) throw new ZeturfError(`Impossible de lire robots.txt de ZEturf (${response.status}).`);
        return response.text();
      })();
    }
    try {
      return await robotsTextPromise;
    } catch (error) {
      robotsTextPromise = null;
      throw error;
    }
  }

  async function getText(url) {
    const cached = pageCache.get(url);
    if (cached && cached.expiresAt > now()) return cached.text;

    const rules = robotsPolicy(await robotsText(), new URL(url).pathname);
    if (!rules.allowed) throw new ZeturfError(`robots.txt interdit à TOCARD IA la lecture de ${new URL(url).pathname}.`);
    const delay = Math.max(MIN_REQUEST_GAP_MS, rules.delayMs);
    const wait = lastRequestAt + delay - now();
    if (wait > 0) await sleep(wait);

    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: "text/html", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error) {
      throw new ZeturfError(`Impossible de joindre ZEturf : ${error.message}`);
    }
    lastRequestAt = now();
    const text = await readText(response, url);
    pageCache.set(url, { text, expiresAt: now() + CACHE_MS });
    return text;
  }

  return {
    async getSelection(id, racecourse = "") {
      const { date, meeting, course } = raceDate(id);
      const programme = await getText(PROGRAM_URL);
      const location = normalizedPlace(racecourse);
      const match = parseZeturfProgramme(programme, date).find((item) => (
        item.meeting === meeting
        && item.course === course
        && (!location || new URL(item.url).pathname.split("/").at(-1)?.startsWith(location))
      ));
      if (!match) throw new ZeturfError(`La course R${meeting}C${course} n’est pas publiée au programme ZEturf.`);

      const ranks = parseZeturfRanks(await getText(match.url));
      if (!ranks) throw new ZeturfError(`Le pronostic public de ZEturf n’a pas été reconnu pour R${meeting}C${course}.`);
      return {
        ranks,
        source: { name: "Pronostic ZEturf", url: match.url },
      };
    },
  };
}
