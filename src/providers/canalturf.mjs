import { robotsPolicy } from "./robots.mjs";

const BASE_URL = "https://www.canalturf.com";
const LIST_URL = `${BASE_URL}/courses_liste_pronostics.php`;
const USER_AGENT = "TOCARD-IA/1.0";
const REQUEST_GAP_MS = 1_500;
const CACHE_MS = 10 * 60 * 1_000;

export class CanalturfError extends Error {}

function decodeHtml(value) {
  return String(value ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/&eacute;/gi, "é")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function cleanText(value) {
  return decodeHtml(String(value ?? "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function normalizedPlace(value) {
  return cleanText(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function normalizedTime(value) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})$/);
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : "";
}

export function parseCanalturfProgramme(html, date) {
  const text = String(html ?? "");
  const sections = text.split(/<div\b[^>]*id=["']h\d+["'][^>]*class=["'][^"']*panel/i).slice(1);
  const races = [];
  const seen = new Set();
  for (const section of sections) {
    const heading = section.match(/R[ée]union\s+(\d+)\s*[-–]\s*([^<]+)<\/h2>/i);
    if (!heading) continue;
    const meeting = Number(heading[1]);
    const racecourse = cleanText(heading[2]);
    const anchorPattern = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)(?=<a\b|$)/gi;
    for (const match of section.matchAll(anchorPattern)) {
      if (!match[1].includes(`/pronostics-PMU/${date}/`)) continue;
      const body = match[2];
      const courseNumber = body.match(/class=["'][^"']*\bbadge\b[^"']*["'][^>]*>\s*(\d+)\s*</i);
      const time = body.match(/\b(\d{1,2}:\d{2})\b/);
      if (!courseNumber) continue;
      const course = Number(courseNumber[1]);
      const url = new URL(match[1], BASE_URL).href;
      const key = `${meeting}-${course}-${time?.[1] ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      races.push({ meeting, course, time: normalizedTime(time?.[1]), racecourse, url });
    }
  }
  return races;
}

export function parseCanalturfSelection(html) {
  const text = String(html ?? "");
  const header = text.match(/(\d{1,2}:\d{2})\s*-\s*R[ée]union\s+(\d+)\s+Course\s+(\d+)/i);
  const start = text.search(/<h3\b[^>]*>\s*La s(?:&eacute;|é)lection de/i);
  if (start < 0) return { meeting: header ? Number(header[2]) : null, course: header ? Number(header[3]) : null, ranks: null };
  const scope = text.slice(start, start + 15_000);
  const headingEnd = /<\/h3\s*>/i.exec(scope);
  const content = headingEnd ? scope.slice(headingEnd.index + headingEnd[0].length) : scope;
  const end = content.search(/<h3\b|<hr\b/i);
  const block = end < 0 ? content : content.slice(0, end);
  const ranks = [...block.matchAll(/<td\b[^>]*width=["']30["'][^>]*>\s*(\d+)\s*</gi)]
    .map((match) => Number(match[1]))
    .filter((number) => Number.isInteger(number) && number > 0 && number <= 30);
  return {
    meeting: header ? Number(header[2]) : null,
    course: header ? Number(header[3]) : null,
    ranks: [...new Set(ranks)].length ? [...new Set(ranks)] : null,
  };
}

export function createCanalturfProvider({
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
          throw new CanalturfError(`Impossible de vérifier robots.txt de Canalturf : ${error.message}`);
        }
        if (response.status === 404) return "";
        if (!response.ok) throw new CanalturfError(`Impossible de lire robots.txt de Canalturf (${response.status}).`);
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

  async function getText(url) {
    const cached = cache.get(url);
    if (cached && cached.expiresAt > now()) return cached.text;
    const policy = robotsPolicy(await readRobots(), new URL(url).pathname, USER_AGENT);
    if (!policy.allowed) throw new CanalturfError(`robots.txt interdit à TOCARD IA la lecture de ${new URL(url).pathname}.`);
    const wait = lastRequestAt + Math.max(REQUEST_GAP_MS, policy.delayMs) - now();
    if (wait > 0) await sleep(wait);
    let response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: "text/html", "user-agent": USER_AGENT },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error) {
      throw new CanalturfError(`Impossible de joindre Canalturf : ${error.message}`);
    }
    lastRequestAt = now();
    if (response.status === 403 || response.status === 429) {
      throw new CanalturfError(`Canalturf refuse la requête (${response.status}) ; la source est ignorée sans contournement.`);
    }
    if (!response.ok) throw new CanalturfError(`Canalturf a répondu avec le statut ${response.status}.`);
    const text = await response.text();
    cache.set(url, { text, expiresAt: now() + CACHE_MS });
    return text;
  }

  return {
    async getSelection({ date, meeting, course, time, racecourse }) {
      const list = parseCanalturfProgramme(await getText(LIST_URL), date);
      const targetPlace = normalizedPlace(racecourse);
      const match = list.find((race) => (
        race.meeting === Number(meeting)
        && race.course === Number(course)
        && (!time || !race.time || normalizedTime(race.time) === normalizedTime(time))
        && (!targetPlace || normalizedPlace(race.racecourse) === targetPlace
          || normalizedPlace(race.racecourse).startsWith(`${targetPlace}-`)
          || targetPlace.startsWith(`${normalizedPlace(race.racecourse)}-`))
      ));
      if (!match) throw new CanalturfError(`Pronostic Canalturf indisponible pour R${meeting}C${course}.`);
      const selection = parseCanalturfSelection(await getText(match.url));
      if (selection.meeting !== Number(meeting) || selection.course !== Number(course) || !selection.ranks) {
        throw new CanalturfError(`Le pronostic Canalturf de R${meeting}C${course} n’est pas publié ou n’a pas été reconnu.`);
      }
      return { ranks: selection.ranks, source: { name: "Pronostic Canalturf", url: match.url } };
    },
  };
}
