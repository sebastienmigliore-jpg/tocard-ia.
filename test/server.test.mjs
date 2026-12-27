import test from "node:test";
import assert from "node:assert/strict";
import { createAppServer } from "../server.mjs";

test("serves the app and exposes race selection API data", async (context) => {
  const raceProvider = {
    async getTodayRaces() {
      return {
        races: [{ id: "26122026-R1-C1", url: "26122026-R1-C1", name: "Prix du Test" }],
        fetchedAt: "2026-12-26T12:00:00.000Z",
        source: "https://www.geny.com/programme/2026-12-26",
      };
    },
    async getRace() {
      return {
        starters: [{
          id: "horse-1",
          number: 1,
          name: "Belle Étoile",
          performances: [1, 2, 3, 4, 5],
          winOdds: { min: 22, max: 30 },
          placeOdds: { min: 2, max: 3 },
        }],
        fetchedAt: "2026-12-26T12:00:00.000Z",
        source: "https://www.geny.com/course/123-prix-du-test/partants-pronostics",
        sourceWarnings: [],
        zeturfRanks: [],
      };
    },
  };
  const server = createAppServer({ raceProvider });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const appResponse = await fetch(origin);
  assert.equal(appResponse.status, 200);
  const appHtml = await appResponse.text();
  assert.match(appHtml, /TOCARD/);
  assert.match(appHtml, /daily-selection-list/);

  const raceResponse = await fetch(`${origin}/api/races`);
  assert.equal(raceResponse.status, 200);
  assert.equal((await raceResponse.json()).races[0].name, "Prix du Test");

  const selectionResponse = await fetch(`${origin}/api/selection?race=26122026-R1-C1`);
  const selection = await selectionResponse.json();
  assert.equal(selectionResponse.status, 200);
  assert.deepEqual(selection.selections.map(({ number }) => number), [1]);

  let daily = await (await fetch(`${origin}/api/daily-selections`)).json();
  for (let attempt = 0; daily.refreshing && attempt < 10; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    daily = await (await fetch(`${origin}/api/daily-selections`)).json();
  }
  assert.equal(daily.refreshing, false);
  assert.deepEqual(daily.races[0].selections.map(({ number }) => number), [1]);
});
