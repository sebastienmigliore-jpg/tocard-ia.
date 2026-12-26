import test from "node:test";
import assert from "node:assert/strict";
import {
  createZeturfProvider,
  parseZeturfProgramme,
  parseZeturfRanks,
  robotsPolicy,
} from "../src/providers/zeturf.mjs";

test("matches ZEturf races by date and meeting/course numbers", () => {
  const races = parseZeturfProgramme(`
    <a href="/fr/course-du-jour/2026-12-26/R1C3-vincennes-prix-test">R1C3</a>
    <a href="/fr/course-du-jour/2026-12-26/R2C1-cagnes-prix-test">R2C1</a>
    <a href="/fr/course-du-jour/2026-12-25/R1C3-yesterday">hier</a>
  `, "2026-12-26");

  assert.equal(races.length, 2);
  assert.equal(races[0].meeting, 1);
  assert.equal(races[0].course, 3);
  assert.equal(races[0].url, "https://www.zeturf.fr/fr/course-du-jour/2026-12-26/R1C3-vincennes-prix-test");
});

test("reads only the ordered public choice numbers", () => {
  const ranks = parseZeturfRanks(`
    <div id="notre-choix"><div class="list">6 - 9 - 1 - 4</div></div>
  `);

  assert.deepEqual(ranks, [6, 9, 1, 4]);
});

test("honors explicit robots.txt allow and disallow rules", () => {
  const robots = `
    User-agent: *
    Disallow: /fr/course-du-jour/
    Allow: /fr/programmes-et-pronostics-du-jour
  `;

  assert.equal(robotsPolicy(robots, "/fr/course-du-jour/2026-12-26/R1C1-test").allowed, false);
  assert.equal(robotsPolicy(robots, "/fr/programmes-et-pronostics-du-jour").allowed, true);
  assert.equal(robotsPolicy("User-agent: *\nDisallow: /private/*", "/private/race/123").allowed, false);
});

test("fetches a ZEturf selection only after checking robots.txt", async () => {
  const requested = [];
  const provider = createZeturfProvider({
    now: () => 10_000,
    sleep: async () => {},
    fetchImpl: async (url) => {
      requested.push(url);
      const body = url.endsWith("/robots.txt")
        ? "User-agent: *\nAllow: /fr/\n"
        : url.endsWith("/fr/programmes-et-pronostics-du-jour")
          ? '<a href="/fr/course-du-jour/2026-12-26/R1C3-vincennes-prix-test">Course</a>'
          : '<div id="notre-choix"><div class="list">6 - 9 - 1</div></div>';
      return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
    },
  });

  const result = await provider.getSelection("26122026-R1-C3");

  assert.deepEqual(result.ranks, [6, 9, 1]);
  assert.match(result.source.url, /R1C3-vincennes-prix-test/);
  assert.equal(requested.length, 3);
  assert.match(requested[0], /robots\.txt$/);
});
