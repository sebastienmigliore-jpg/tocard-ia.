import test from "node:test";
import assert from "node:assert/strict";
import {
  createCanalturfProvider,
  parseCanalturfProgramme,
  parseCanalturfSelection,
} from "../src/providers/canalturf.mjs";

const date = "2026-12-27";
const programmeHtml = `
  <div id="h1" class="panel panel-default">
    <h2>Réunion 1 - Vincennes</h2>
    <a href="/pronostics-PMU/${date}/vincennes/123_prix-du-test.html">
      <div class="row"><span class="badge badge-primary">2</span> Prix du Test <span>19:10</span></div>
    </a>
  </div>
`;

test("matches Canalturf races by meeting, course, time and racecourse", () => {
  assert.deepEqual(parseCanalturfProgramme(programmeHtml, date), [{
    meeting: 1,
    course: 2,
    time: "19:10",
    racecourse: "Vincennes",
    url: `https://www.canalturf.com/pronostics-PMU/${date}/vincennes/123_prix-du-test.html`,
  }]);
});

test("reads the ordered public Canalturf selection and confirms its race", () => {
  assert.deepEqual(parseCanalturfSelection(`
    <h1>19:10 - Réunion 1 Course 2 - VINCENNES</h1>
    <h3>La sélection de la rédaction</h3>
    <table><tr><td width="30">4</td><td>Cheval A</td></tr><tr><td width="30">9</td><td>Cheval B</td></tr></table>
  `), {
    meeting: 1,
    course: 2,
    ranks: [4, 9],
  });
});

test("checks robots.txt before fetching the matching public Canalturf pages", async () => {
  const requested = [];
  const provider = createCanalturfProvider({
    now: () => 1_000,
    sleep: async () => {},
    fetchImpl: async (url) => {
      requested.push(String(url));
      const body = String(url).endsWith("/robots.txt")
        ? "User-agent: *\nAllow: /"
        : String(url).endsWith(".html")
          ? `<h1>19:10 - Réunion 1 Course 2 - VINCENNES</h1><h3>La sélection de la rédaction</h3><td width="30">4</td><td width="30">9</td>`
          : programmeHtml;
      return new Response(body, { status: 200 });
    },
  });

  const result = await provider.getSelection({
    date,
    meeting: 1,
    course: 2,
    time: "19:10",
    racecourse: "Vincennes",
  });

  assert.deepEqual(result.ranks, [4, 9]);
  assert.ok(requested[0].endsWith("/robots.txt"));
  assert.equal(requested.length, 3);
});
