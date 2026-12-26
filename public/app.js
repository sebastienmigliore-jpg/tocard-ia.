const raceList = document.querySelector("#race-list");
const raceStatus = document.querySelector("#race-status");
const selectionPanel = document.querySelector("#selection-panel");
const selectionStatus = document.querySelector("#selection-status");
const selectionList = document.querySelector("#selection-list");
const methodNote = document.querySelector("#method-note");
const sourceNote = document.querySelector("#source-note");
const refreshButton = document.querySelector("#refresh-button");
const parisDate = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" }).format(new Date());
const fallbackSources = [
  { name: "Geny", url: `https://www.geny.com/programme/${parisDate}` },
  { name: "ZEturf", url: "https://www.zeturf.fr/fr/programmes-et-pronostics-du-jour" },
  { name: "Canalturf", url: "https://www.canalturf.com/courses_liste_pronostics.php" },
  { name: "Equidia", url: "https://www.equidia.fr" },
];

function formatTime(value) {
  if (!value) return "—";
  return value;
}

function formatOdds(odds) {
  if (!odds || !Number.isFinite(odds.min) || !Number.isFinite(odds.max)) return "indisponible";
  if (odds.min === odds.max) return String(odds.min);
  return `${odds.min}–${odds.max}`;
}

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function showSourceFallback(element, message) {
  element.replaceChildren(document.createTextNode(`${message} Sources à consulter : `));
  fallbackSources.forEach((source, index) => {
    if (index) element.append(document.createTextNode(" · "));
    const link = document.createElement("a");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = source.name;
    element.append(link);
  });
}

function renderSources(data, label) {
  const sources = data.sources ?? [{ name: label, url: data.source }];
  sourceNote.replaceChildren(document.createTextNode(
    `Récupéré à ${new Date(data.fetchedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} · `,
  ));
  sources.forEach((source, index) => {
    if (index) sourceNote.append(document.createTextNode(" · "));
    const link = document.createElement("a");
    link.href = source.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = source.name;
    sourceNote.append(link);
  });
}

async function request(path) {
  const response = await fetch(path, { headers: { accept: "application/json" } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "La demande a échoué.");
  return data;
}

function renderRaces(data) {
  raceList.replaceChildren();
  for (const race of data.races) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "race-card";
    button.dataset.race = race.url;
    button.append(
      textElement("span", "race-time", formatTime(race.time)),
      textElement("span", "race-info", race.number ? `${race.number} · ${race.name}` : race.name),
      textElement("span", "race-arrow", "↗"),
    );
    button.addEventListener("click", () => loadSelection(race));
    raceList.append(button);
  }
  raceStatus.textContent = `${data.races.length} course${data.races.length > 1 ? "s" : ""} trouvée${data.races.length > 1 ? "s" : ""}.`;
  renderSources(data, "Programme Geny");
}

function renderSelection(data, race) {
  selectionList.replaceChildren();
  selectionStatus.textContent = data.reason;
  methodNote.textContent = `Course : ${race.name}. Analyse mise à jour à ${new Date(data.fetchedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}.`;
  renderSources(data, "Partants Geny");

  for (const [index, horse] of data.selections.entries()) {
    const item = document.createElement("li");
    item.className = "selection-item";
    item.append(
      textElement("span", "rank", `0${index + 1}`),
      textElement("span", "horse-name", horse.name),
      textElement("span", "horse-number", `N° ${horse.number}`),
    );
    if (horse.evidence?.length || horse.driver?.name || horse.trainer?.name) {
      const details = document.createElement("small");
      details.textContent = [
        `${horse.winOdds?.source ?? "Cote de référence"} ${formatOdds(horse.winOdds)}`,
        `cote placé ${formatOdds(horse.placeOdds)}`,
        ...(horse.evidence ?? []),
        horse.driver?.name ? `Driver : ${horse.driver.name}` : "",
        horse.trainer?.name ? `Entraîneur : ${horse.trainer.name}` : "",
      ].filter(Boolean).join(" · ");
      item.append(details);
    }
    selectionList.append(item);
  }

  if (data.selections.length === 0) {
    selectionList.append(textElement("li", "empty-selection", "Aucune sélection affichée : les données nécessaires sont incomplètes."));
  }
  selectionPanel.hidden = false;
  selectionPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadRaces() {
  raceStatus.textContent = "Récupération du programme…";
  raceList.replaceChildren();
  try {
    renderRaces(await request("/api/races"));
  } catch (error) {
    showSourceFallback(raceStatus, error.message);
  }
}

async function loadSelection(race) {
  selectionPanel.hidden = false;
  selectionStatus.textContent = "Analyse des partants…";
  selectionList.replaceChildren();
  methodNote.textContent = "";
  try {
    const data = await request(`/api/selection?race=${encodeURIComponent(race.url)}`);
    renderSelection(data, race);
  } catch (error) {
    showSourceFallback(selectionStatus, error.message);
  }
}

refreshButton.addEventListener("click", loadRaces);
loadRaces();
