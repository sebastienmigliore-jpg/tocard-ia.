const raceList = document.querySelector("#race-list");
const raceStatus = document.querySelector("#race-status");
const dailyStatus = document.querySelector("#daily-status");
const dailySelectionList = document.querySelector("#daily-selection-list");
const selectionPanel = document.querySelector("#selection-panel");
const selectionStatus = document.querySelector("#selection-status");
const selectionList = document.querySelector("#selection-list");
const methodNote = document.querySelector("#method-note");
const sourceNote = document.querySelector("#source-note");
const refreshButton = document.querySelector("#refresh-button");
let dailyPollTimer = null;
const parisDateFormatter = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" });
let loadedParisDate = parisDateFormatter.format(new Date());
const fallbackSources = [
  { name: "Geny", url: `https://www.geny.com/programme/${loadedParisDate}` },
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

function renderDailySelections(data) {
  dailySelectionList.replaceChildren();
  const selectedCount = data.races.reduce((total, race) => total + (race.selections?.length ?? 0), 0);
  dailyStatus.textContent = data.refreshing
    ? `Analyse automatique des courses : ${data.processed}/${data.total} terminée${data.processed > 1 ? "s" : ""}…`
    : `${selectedCount} outsider${selectedCount === 1 ? "" : "s"} retenu${selectedCount === 1 ? "" : "s"} sur ${data.races.length} course${data.races.length === 1 ? "" : "s"} analysée${data.races.length === 1 ? "" : "s"}${data.updatedAt ? ` · Mis à jour à ${new Date(data.updatedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : ""}.`;

  for (const race of data.races) {
    const card = document.createElement("article");
    card.className = "daily-race";
    card.append(textElement("h3", "daily-race-heading", [
      race.time,
      race.number,
      race.name,
    ].filter(Boolean).join(" · ")));

    if (race.selections?.length) {
      race.selections.forEach((horse) => {
        const row = document.createElement("div");
        row.className = "daily-horse";
        row.append(
          textElement("span", "daily-horse-name", horse.name),
          textElement("span", "daily-horse-odds", `N° ${horse.number} · ${formatOdds(horse.winOdds)}/1`),
        );
        if (horse.evidence?.length) {
          row.append(textElement("small", "", [
            ...horse.evidence,
            horse.driver?.name ? `Driver : ${horse.driver.name}` : "",
            horse.trainer?.name ? `Entraîneur : ${horse.trainer.name}` : "",
          ].filter(Boolean).join(" · ")));
        }
        card.append(row);
      });
    } else {
      const status = race.status === "pending"
        ? "Analyse en attente…"
        : race.reason || "Aucun outsider confirmé pour cette course.";
      card.append(textElement("p", "daily-race-status", status));
    }

    if (race.sources?.length) {
      const links = document.createElement("p");
      links.className = "daily-source-links";
      race.sources.forEach((source, index) => {
        if (index) links.append(document.createTextNode(" · "));
        const anchor = document.createElement("a");
        anchor.href = source.url;
        anchor.target = "_blank";
        anchor.rel = "noreferrer";
        anchor.textContent = source.name;
        links.append(anchor);
      });
      card.append(links);
    }
    dailySelectionList.append(card);
  }

  if (data.refreshing) {
    dailyPollTimer = setTimeout(() => loadDailySelections(), 4_000);
  }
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
    loadDailySelections();
  } catch (error) {
    showSourceFallback(raceStatus, error.message);
  }
}

async function loadDailySelections(refresh = false) {
  if (dailyPollTimer) clearTimeout(dailyPollTimer);
  dailyStatus.textContent = refresh ? "Actualisation des outsiders du jour…" : "Analyse automatique des courses…";
  try {
    renderDailySelections(await request(`/api/daily-selections${refresh ? "?refresh=1" : ""}`));
  } catch (error) {
    dailySelectionList.replaceChildren();
    showSourceFallback(dailyStatus, error.message);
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

refreshButton.addEventListener("click", () => {
  loadRaces();
  loadDailySelections(true);
});
loadRaces();
setInterval(() => {
  const currentParisDate = parisDateFormatter.format(new Date());
  if (currentParisDate === loadedParisDate) return;
  loadedParisDate = currentParisDate;
  loadRaces();
  loadDailySelections(true);
}, 60_000);
