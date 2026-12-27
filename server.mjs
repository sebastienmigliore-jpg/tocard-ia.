import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createSelections } from "./src/selection.mjs";
import { createGenyProvider, GenyError } from "./src/providers/geny.mjs";
import { createZeturfProvider, ZeturfError } from "./src/providers/zeturf.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const publicRoot = resolve(root, "public");
const genyProvider = createGenyProvider();
const zeturfProvider = createZeturfProvider();
const provider = {
  getTodayRaces: () => genyProvider.getTodayRaces(),
  async getRace(id) {
    const race = await genyProvider.getRace(id);
    const sourceWarnings = [...race.sourceWarnings];
    const sources = [...race.sources];
    const [geny, zeturf] = await Promise.all([
      genyProvider.enrichStarters(race.starters, { raceId: race.id, raceDate: race.date }),
      zeturfProvider.getSelection(race.zeturfId, race.racecourse).then(
        (result) => ({ result }),
        (error) => ({ error }),
      ),
    ]);
    sourceWarnings.push(...geny.sourceWarnings);
    sources.push(...geny.sources);
    if (zeturf.result) {
      sources.push(zeturf.result.source);
    } else {
      sourceWarnings.push(zeturf.error.message);
      sources.push({ name: "Programme ZEturf", url: "https://www.zeturf.fr/fr/programmes-et-pronostics-du-jour" });
    }
    return {
      ...race,
      starters: geny.starters,
      zeturfRanks: zeturf.result?.ranks ?? [],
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
      if (url.pathname === "/api/selection") {
        const raceUrl = url.searchParams.get("race");
        if (!raceUrl) {
          sendJson(response, 400, { error: "Sélectionnez une course." });
          return;
        }
        const race = await raceProvider.getRace(raceUrl);
        const result = createSelections(race.starters, { zeturfRanks: race.zeturfRanks ?? [] });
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
      if (error instanceof GenyError || error instanceof ZeturfError) {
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
