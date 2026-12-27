import test from "node:test";
import assert from "node:assert/strict";
import { createSelections } from "../src/selection.mjs";

function horse(number, performances, winOdds, placeOdds = null, careerPlaceRate = null) {
  return {
    id: `horse-${number}`,
    number,
    name: `Cheval ${number}`,
    performances,
    winOdds,
    placeOdds,
    careerPlaceRate,
  };
}

test("selects only high-odds runners with recent podium form and placement evidence", () => {
  const result = createSelections([
    horse(1, [1, 1, 1, 1, 1], { min: 1.5, max: 2 }),
    horse(4, [2, 3, 6, 4, 5], { min: 22, max: 30 }, { min: 2, max: 3 }),
    horse(5, [5, 6, 7, 4, 5], { min: 25, max: 40 }, { min: 5, max: 8 }),
    horse(8, [3, 4, 5, 6, 4], { min: 19, max: 25 }, { min: 2.5, max: 4 }),
  ]);

  assert.deepEqual(result.selections.map(({ number }) => number), [4]);
  assert.equal(result.outsiderConfirmed, true);
  assert.equal(result.selections[0].recentPodiums, 2);
  assert.match(result.selections[0].evidence.join(" "), /cote placé/);
});

test("uses an independent ZEturf pick to support a high-odds runner", () => {
  const result = createSelections([
    horse(4, [2, 3, 6, 4, 5], { min: 22, max: 30 }),
    horse(6, [1, 2, 3, 4, 5], { min: 24, max: 32 }),
  ], { zeturfRanks: [6, 4, 2, 1] });

  assert.deepEqual(result.selections.map(({ number }) => number), [6, 4]);
  assert.match(result.selections[0].evidence.join(" "), /ZEturf 1e choix/);
});

test("does not suppress a 20/1 runner with recent podium form when independent signals are unavailable", () => {
  const result = createSelections([
    horse(7, [2, 3, 6, 4, 5], { min: 22, max: 30 }),
    horse(8, [5, 6, 7, 4, 5], { min: 25, max: 40 }),
  ]);

  assert.deepEqual(result.selections.map(({ number }) => number), [7]);
  assert.equal(result.outsiderConfirmed, true);
  assert.match(result.reason, /au moins une arrivée dans les trois premiers/);
});

test("requires odds strictly above 20/1 and excludes a runner quoted at exactly 20/1", () => {
  const result = createSelections([
    horse(3, [1, 2, 4, 5, 6], { min: 20, max: 24 }),
    horse(7, [2, 3, 6, 4, 5], { min: 20.1, max: 30 }),
  ]);

  assert.deepEqual(result.selections.map(({ number }) => number), [7]);
});

test("uses valid Geny career statistics only when the profile has enough starts", () => {
  const result = createSelections([
    {
      ...horse(4, [2, 3, 6, 4, 5], { min: 22, max: 30 }),
      driverStats: { starts: 45, podiumRate: 32 },
    },
    {
      ...horse(5, [3, 4, 5, 6, 4], { min: 24, max: 32 }),
      trainerStats: { starts: 19, podiumRate: 80 },
    },
  ]);

  assert.deepEqual(result.selections.map(({ number }) => number), [4, 5]);
  assert.match(result.selections[0].evidence.join(" "), /driver 32 % podium/);
  assert.doesNotMatch(result.selections[1].evidence.join(" "), /entraîneur/);
});

test("does not propose runners when Geny reference odds are missing", () => {
  const result = createSelections([
    horse(1, [1, 1, 1, 1, 1], null, { min: 1.5, max: 2 }),
    horse(4, [2, 3, 6, 4, 5], null, { min: 2, max: 3 }),
  ]);

  assert.deepEqual(result.selections, []);
  assert.match(result.reason, /cotes de référence Geny ne sont pas disponibles/);
});

test("does not treat incomplete form or a runner without a recent podium as a place outsider", () => {
  const result = createSelections([
    horse(4, [2, 3, 6, 4], { min: 22, max: 30 }, { min: 2, max: 3 }),
    horse(5, [5, 6, 7, 4, 5], { min: 25, max: 40 }, { min: 5, max: 8 }),
  ]);

  assert.deepEqual(result.selections, []);
  assert.match(result.reason, /Aucun partant ne réunit/);
});
