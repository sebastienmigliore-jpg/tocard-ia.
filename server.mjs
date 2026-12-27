import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSelections } from "./src/selection.mjs";
import { createGenyProvider, GenyError } from "./src/providers/geny.mjs";
import { createZeturfProvider, ZeturfError } from "./src/providers/zeturf.mjs";
import { CanalturfError, createCanalturfProvider } from "./src/providers/canalturf.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicRoot = resolve(root, "public");
const genyProvider = createGenyProvider();
const zeturfProvider = createZeturfProvider();
const canalturfProvider = createCanalturfProvider();

function canalturfRaceReference(race) {
  const match = typeof race.zeturfId === "string"
    && race.zeturfId.match(/^(\d{2})(\d{2})(\d{4})-R(\d+)-C(\d+)$/);
  if (!match) return null;
  return {
    date: `${match[3]}-${match[2]}-${match[1]}`,
    meeting: Number(match[4]),
    course: Number(match[5]),
    time: race.time,
    racecourse: race.racecourse,
  };
}

const provider = {
  getTodayRaces: () => genyProvider.getTodayRaces(),
  async getRace(id) {
    const race = await genyProvider.getRace(id);
    const sourceWarnings = [...race.sourceWarnings];
    const sources = [...race.sources];
    const canalturfReference = canalturfRaceReference(race);
    const [geny, zeturf, canalturf] = await Promise.all([
      genyProvider.enrichStarters(race.starters, { raceId: race.id, raceDate: race.date }),
      zeturfProvider.getSelection(race.zeturfId, race.racecourse).then(
        (result) => ({ result }),
        (error) => ({ error }),
      ),
      canalturfReference
        ? canalturfProvider.getSelection(canalturfReference).then(
            (result) => ({ result }),
            (error) => ({ error }),
          )
        : Promise.resolve({ error: new CanalturfError("Rapprochement Canalturf impossible pour cette course.") }),
    ]);
    sourceWarnings.push(...geny.sourceWarnings);
    sources.push(...geny.sources);
    if (zeturf.result) {
      sources.push(zeturf.result.source);
    } else {
      sourceWarnings.push(zeturf.error.message);
      sources.push({ name: "Programme ZEturf", url: "https://www.zeturf.fr/fr/programmes-et-pronostics-du-jour" });
    }
    if (canalturf.result) {
      sources.push(canalturf.result.source);
    } else {
      sourceWarnings.push(canalturf.error.message);
      sources.push({ name: "Pronostics Canalturf", url: "https://www.canalturf.com/courses_liste_pronostics.php" });
    }
    return {
      ...race,
      starters: geny.starters,
      zeturfRanks: zeturf.result?.ranks ?? [],
      genyRanks: race.genyRanks ?? [],
      genyOutsiderRanks: race.genyOutsiderRanks ?? [],
      canalturfRanks: canalturf.result?.ranks ?? [],
      sourceWarnings,
      sources,
    };
  },
};
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function serveStatic(pathname, response) {
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  if (!["index.html", "app.js", "styles.css"].includes(relativePath)) {
    response.writeHead(404).end("Not found");
    return;
  }
  const filePath = resolve(publicRoot, relativePath);
  const contents = await readFile(filePath);
  response.writeHead(200, {
    "content-type": mimeTypes[extname(filePath)],
    "cache-control": "no-cache",
  });
  response.end(contents);
}

export function createAppServer({ raceProvider = provider } = {}) {
  let dailyState = null;
  let dailyRefreshPromise = null;

  function parisDateTime() {
    const now = new Date();
    return {
      date: new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(now),
      time: new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(now),
    };
  }

  function minutesSinceMidnight(value) {
    const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  async function dailySelections(forceRefresh) {
    const programme = await raceProvider.getTodayRaces();
    const { date, time } = parisDateTime();
    const currentMinutes = minutesSinceMidnight(time);
    const stale = !dailyState
      || dailyState.date !== date
      || (dailyState.updatedAt && Date.now() - dailyState.updatedAt > 15 * 60 * 1_000);

    if (forceRefresh || stale) {
      if (!dailyRefreshPromise) {
        const races = programme.races.map((race) => {
          const raceMinutes = minutesSinceMidnight(race.time);
          const started = raceMinutes !== null && currentMinutes !== null && raceMinutes <= currentMinutes;
          return {
            ...race,
            status: started ? "started" : "pending",
            selections: [],
            reason: started ? "Départ déjà passé : pas de sélection proposée." : "Analyse en attente.",
            sources: [],
          };
        });
        dailyState = {
          date,
          races,
          total: races.filter((race) => race.status === "pending").length,
          processed: 0,
          refreshing: true,
          updatedAt: null,
          fetchedAt: programme.fetchedAt,
        };
        dailyRefreshPromise = (async () => {
          for (let index = 0; index < dailyState.races.length; index += 1) {
            const race = dailyState.races[index];
            if (race.status !== "pending") continue;
            try {
              const data = await raceProvider.getRace(race.url ?? race.id);
              const result = createSelections(data.starters, {
                zeturfRanks: data.zeturfRanks ?? [],
                genyRanks: data.genyRanks ?? [],
                genyOutsiderRanks: data.genyOutsiderRanks ?? [],
                canalturfRanks: data.canalturfRanks ?? [],
              });
              dailyState.races[index] = {
                ...race,
                ...result,
                status: "done",
                fetchedAt: data.fetchedAt,
                sources: data.sources ?? [],
                reason: [result.reason, ...(data.sourceWarnings ?? [])].filter(Boolean).join(" "),
              };
            } catch (error) {
              dailyState.races[index] = {
                ...race,
                status: "error",
                reason: error.message,
              };
            }
            dailyState.processed += 1;
          }
          dailyState.refreshing = false;
          dailyState.updatedAt = Date.now();
        })().catch((error) => {
          dailyState.refreshing = false;
          dailyState.error = error.message;
        }).finally(() => {
          dailyRefreshPromise = null;
        });
      }
    }

    return {
      ...dailyState,
      updatedAt: dailyState.updatedAt ? new Date(dailyState.updatedAt).toISOString() : null,
    };
  }

  return createServer(async (request, response) => {
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "no-referrer");
    response.setHeader("content-security-policy", "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'");

    let url;
    try {
      url = new URL(request.url, "http://localhost");
      if (request.method !== "GET") {
        response.writeHead(405, { allow: "GET" }).end();
        return;
      }
      if (url.pathname === "/api/races") {
        sendJson(response, 200, await raceProvider.getTodayRaces());
        return;
      }
      if (url.pathname === "/api/daily-selections") {
        sendJson(response, 200, await dailySelections(url.searchParams.get("refresh") === "1"));
        return;
      }
      if (url.pathname === "/api/selection") {
        const raceUrl = url.searchParams.get("race");
        if (!raceUrl) {
          sendJson(response, 400, { error: "Sélectionnez une course." });
          return;
        }
        const race = await raceProvider.getRace(raceUrl);
        const result = createSelections(race.starters, {
          zeturfRanks: race.zeturfRanks ?? [],
          genyRanks: race.genyRanks ?? [],
          genyOutsiderRanks: race.genyOutsiderRanks ?? [],
          canalturfRanks: race.canalturfRanks ?? [],
        });
        sendJson(response, 200, {
          ...race,
          ...result,
          reason: [result.reason, ...(race.sourceWarnings ?? [])].filter(Boolean).join(" "),
        });
        return;
      }
      if (url.pathname.startsWith("/api/")) {
        sendJson(response, 404, { error: "Route API inconnue." });
        return;
      }
      await serveStatic(url.pathname, response);
    } catch (error) {
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      if (error instanceof GenyError || error instanceof ZeturfError || error instanceof CanalturfError) {
        sendJson(response, 502, { error: error.message });
        return;
      }
      if (error.code === "ENOENT") {
        response.writeHead(404).end("Not found");
        return;
      }
      sendJson(response, 500, { error: "Une erreur interne empêche de traiter la demande." });
      console.error(error);
    }
  });
}

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT doit être un entier compris entre 1 et 65535.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createAppServer().listen(port, () => {
    console.log(`TOCARD IA disponible sur http://localhost:${port}`);
  });
}
