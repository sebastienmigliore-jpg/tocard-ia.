import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseGenyPerson,
  createGenyProvider,
  parseGenyHorseProfile,
  parseGenyPartants,
  parseGenyProfileStats,
  parseGenyProgramme,
  parseGenySelections,
  parseGenySearchResults,
} from "../src/providers/geny.mjs";

test("parses Geny jockey and trainer search results", () => {
  const results = parseGenySearchResults(`
    <a href="javascript:popUp('fr/jockey/123', 'x')"><strong>Jockey - Éric Raffin</strong></a>
    <a href="javascript:popUp('fr/entraineur/456', 'x')"><strong>Entraîneur - Jean Dupont</strong></a>
  `);

  assert.equal(chooseGenyPerson(results, "jockey", "E. RAFFIN").id, 123);
  assert.equal(chooseGenyPerson(results, "entraineur", "Jean Dupont").id, 456);
});

test("refuses ambiguous Geny profiles rather than assigning the wrong person", () => {
  const results = [
    { kind: "jockey", id: 123, name: "Éric Raffin" },
    { kind: "jockey", id: 456, name: "Elliot Raffin" },
  ];
  assert.equal(chooseGenyPerson(results, "jockey", "X. Raffin"), null);
});

test("reads podium rate and career starts from a Geny profile flight payload", () => {
  const flight = JSON.stringify(JSON.stringify({
    statistiques: {
      all: {
        nbCourses: 125,
        nbPlacesDansLes3: 44,
        reussitePlaceDansLes3: "35,2 %",
      },
    },
  }));
  const html = `<script>self.__next_f.push([1,${flight}])</script>`;

  assert.deepEqual(parseGenyProfileStats(html), { starts: 125, podiumRate: 35.2 });
});

test("reads race numbers and URLs from the public Geny daily program", () => {
  const payload = JSON.stringify({
    reunion: {
      nomReunion: "Vincennes",
      numeroPmu: 1,
      hippodrome: { nom: "Vincennes", nationaliteIso: "FR" },
    },
    courseInfos: [{
      id: 123,
      nomPrix: "Prix du Test",
      heureCourse: "18:10:00",
      numeroCourse: 2,
      slug: "2026-12-26-vincennes-prix-du-test",
    }],
  });
  const html = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;

  assert.deepEqual(parseGenyProgramme(html, "2026-12-26"), [{
    id: "123",
    url: "123",
    zeturfId: "26122026-R1-C2",
    number: "R1C2",
    time: "18:10",
    name: "Vincennes · Prix du Test",
    racecourse: "Vincennes",
    sourceUrl: "https://www.geny.com/course/123-2026-12-26-vincennes-prix-du-test/partants-pronostics",
    date: "2026-12-26",
  }]);
});

test("reads Geny base and outsider tips from the public race page", () => {
  const payload = JSON.stringify({
    geny: {
      metaData: {
        listeBase: [{ numero: 3 }, { numero: 8 }],
        listeBelleChance: [{ numero: 4 }],
        listeOutsider: [{ numero: 11 }, { numero: 6 }],
      },
    },
  });
  const html = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;

  assert.deepEqual(parseGenySelections(html), {
    ranks: [3, 8, 4, 11, 6],
    outsiderRanks: [11, 6],
  });
});

test("extracts Geny runners, recent form and reference odds without guessing missing quotes", () => {
  const starters = parseGenyPartants(`
    <table id="tableau_partants">
      <thead><tr><th>N°</th><th>Cheval</th><th>Jockey</th><th>Entraîneur</th><th>Musique</th><th>Cotes références</th><th>Propriétaire</th><th>Gains</th></tr></thead>
      <tbody>
        <tr><td>4</td><td><a href="/fr/cheval/123/course/456">Belle Étoile</a></td><td>A. Raffin</td><td>J. Dupont</td><td>1a 2a Da 4a 3a</td><td>22,4</td><td>Écurie du Test</td><td>125 000 €</td></tr>
        <tr><td>5</td><td>Sans Cote</td><td></td><td></td><td>1a 2a 3a 4a 5a</td><td></td></tr>
      </tbody>
    </table>
  `);

  assert.equal(starters.length, 2);
  assert.equal(starters[0].name, "Belle Étoile");
  assert.equal(starters[0].horseProfileId, 123);
  assert.equal(starters[0].owner, "Écurie du Test");
  assert.equal(starters[0].earnings, 125000);
  assert.deepEqual(starters[0].performances, [1, 2, null, 4, 3]);
  assert.deepEqual(starters[0].winOdds, {
    min: 22.4,
    max: 22.4,
    source: "cote de référence Geny",
  });
  assert.equal(starters[1].winOdds, null);
});

test("reads owner, career earnings, dated form and rest days from a Geny horse profile", () => {
  const payload = JSON.stringify({
    cheval: {
      proprietaire: { nom: "Écurie du Test" },
      gainsCarriere: 125000,
    },
    performances: [
      { rang: 4, reunion: { dateReunion: "2026-12-10" } },
      { rang: 2, reunion: { dateReunion: "2026-11-28" } },
      { rang: 8, reunion: { dateReunion: "2026-11-12" } },
    ],
  });
  const html = `<script>self.__next_f.push([1,${JSON.stringify(payload)}])</script>`;

  assert.deepEqual(parseGenyHorseProfile(html, "2026-12-27"), {
    owner: "Écurie du Test",
    earnings: 125000,
    performances: [4, 2, 8],
    daysRest: 17,
  });
});

test("loads daily races and selected Geny runners using only public Geny pages", async () => {
  const programPayload = JSON.stringify({
    reunion: {
      nomReunion: "Vincennes",
      numeroPmu: 1,
      hippodrome: { nom: "Vincennes", nationaliteIso: "FR" },
    },
    courseInfos: [{
      id: 123,
      nomPrix: "Prix du Test",
      heureCourse: "18:10:00",
      numeroCourse: 2,
      slug: "2026-12-26-vincennes-prix-du-test",
    }],
  });
  const programHtml = `<script>self.__next_f.push([1,${JSON.stringify(programPayload)}])</script>`;
  const raceHtml = `
    <table id="tableau_partants">
      <tr><th>N°</th><th>Cheval</th><th>Driver</th><th>Entraîneur</th><th>Musique</th><th>Cotes références</th></tr>
      <tr><td>4</td><td>Belle Étoile</td><td>A. Raffin</td><td>J. Dupont</td><td>1a 2a 3a 4a 5a</td><td>22,4</td></tr>
    </table>
  `;
  const requests = [];
  const provider = createGenyProvider({
    now: () => Date.parse("2026-12-26T12:00:00.000Z"),
    fetchImpl: async (url) => {
      requests.push(String(url));
      const body = String(url).endsWith("/robots.txt")
        ? "User-agent: *\nAllow: /"
        : String(url).includes("/programme/")
          ? programHtml
          : raceHtml;
      return new Response(body, { status: 200 });
    },
  });

  const program = await provider.getTodayRaces();
  const race = await provider.getRace("123");

  assert.equal(program.races[0].name, "Vincennes · Prix du Test");
  assert.equal(race.starters[0].name, "Belle Étoile");
  assert.equal(race.starters[0].winOdds.min, 22.4);
  assert.ok(requests.every((url) => url.startsWith("https://www.geny.com/")));
});

test("enriches high-odds runners with their Geny horse form, earnings, owner, and rest", async () => {
  const profilePayload = JSON.stringify({
    cheval: { proprietaire: { nom: "Écurie du Test" }, gainsCarriere: 125000 },
    performances: [
      { rang: 4, reunion: { dateReunion: "2026-12-10" } },
      { rang: 2, reunion: { dateReunion: "2026-11-28" } },
      { rang: 8, reunion: { dateReunion: "2026-11-12" } },
    ],
  });
  const profileHtml = `<script>self.__next_f.push([1,${JSON.stringify(profilePayload)}])</script>`;
  const provider = createGenyProvider({
    now: () => Date.parse("2026-12-27T12:00:00.000Z"),
    sleep: async () => {},
    fetchImpl: async (url) => new Response(
      String(url).endsWith("/robots.txt") ? "User-agent: *\nAllow: /" : profileHtml,
      { status: 200 },
    ),
  });

  const result = await provider.enrichStarters([{
    id: "horse-4",
    number: 4,
    name: "Belle Étoile",
    horseProfileId: 456,
    winOdds: { min: 28, max: 36 },
    performances: [1, 2, null, 4, 3],
  }], { raceId: "123", raceDate: "2026-12-27" });

  assert.equal(result.starters[0].owner, "Écurie du Test");
  assert.equal(result.starters[0].earnings, 125000);
  assert.deepEqual(result.starters[0].performances, [4, 2, 8]);
  assert.equal(result.starters[0].daysRest, 17);
  assert.ok(result.sources.some(({ url }) => url.endsWith("/fr/cheval/456/course/123")));
});
