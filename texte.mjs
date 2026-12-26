// Écrit docs/previsions.txt : le contenu de la page, déjà calculé, pour les outils qui n'exécutent pas de JavaScript.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import * as C from "./docs/calcul.js";

const PAGE = "https://alexis-sk.github.io/Meteo/";
const nb = (v, d = 0) => (v == null ? "—" : (Math.round(v * 10 ** d) / 10 ** d + 0).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pluie = (v) => (v == null ? "—" : v > 0 && v < 0.1 ? "< 0,1" : nb(v, v > 0 && v < 10 ? 1 : 0));
const paris = (t) => new Date(t).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const jourTexte = (j) => new Date(j + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const valeur = (s, f = nb) => (!s ? "—" : f(s.min) === f(s.max) ? f(s.mediane) : `${f(s.mediane)} (${f(s.min)} à ${f(s.max)})`);
const tableau = (lignes) => lignes.map((l, i) => `| ${l.join(" | ")} |${i ? "" : `\n|${" --- |".repeat(l.length)}`}`).join("\n");

function mesureStation(lieu, maintenant) {
  const e = C.etatStation(lieu.releve, maintenant);
  if (!e.disponible) {
    const causes = { muet: "capteur muet", refus: "accès refusé", injoignable: "réseau injoignable", arret: "collecte arrêtée" };
    return `Mesure (${lieu.reseau}) : indisponible, ${causes[C.etatCollecte(lieu.releve, maintenant)] || "état inconnu"}.`;
  }
  const m = e.mesure, infos = [["température", m.temperature, "°C", 1], ["précipitations sur 1 h", m.precipitations, "mm", 1], ["neige au sol", m.neige, "cm", 0], ["vent", m.vent, "km/h", 0], ["rafales", m.rafales, "km/h", 0]];
  return `Mesure (${lieu.reseau}), ${paris(e.heure)}, heure de Paris : ${infos.filter(([, v]) => v != null).map(([n, v, u, d]) => `${n} ${nb(v, d)} ${u}`).join(", ")}.`;
}

export function texteLieu(groupe, lieu, maintenant) {
  if (!lieu.donnees) return [`### ${lieu.nom}`, "Prévisions indisponibles à ce relevé.", lieu.station && mesureStation(lieu, maintenant)].filter(Boolean).join("\n\n");
  const v = groupe.variables, nuit = v.includes("nuit"), d = lieu.donnees;
  const colonnes = [
    [nuit ? "Nuages 6–18 h, total %" : "Nuages, total %", (r) => valeur(r.nuages)],
    nuit && ["Nuages 18–6 h, total %", (r) => valeur(r.nuit)],
    [nuit ? "Nuit, bas et moyens %" : "Bas et moyens %", (r) => valeur(nuit ? r.nuitBas : r.bas)],
    [nuit ? "Nuit, hauts %" : "Hauts %", (r) => valeur(nuit ? r.nuitHauts : r.hauts)],
    ["Précip. mm", (r) => valeur(r.precipitations, pluie)],
    nuit && ["Précip. 18–6 h mm", (r) => valeur(r.nuitPrecipitations, pluie)],
    v.includes("vent") && ["Rafales km/h", (r) => valeur(r.rafales)],
    v.includes("vent") && ["Vent moyen km/h", (r) => valeur(r.vent)],
    ["Mini °C", (r) => valeur(r.tmin)], ["Maxi °C", (r) => valeur(r.tmax)],
  ].filter(Boolean);
  const lignes = lieu.jours.map(({ jour, ecart }) => {
    const r = C.resumeJour(d, jour);
    return [`${jourTexte(jour)}${ecart === 0 ? " (aujourd'hui)" : ecart === 1 ? " (demain)" : ecart > 4 ? " (tendance)" : ""}`, ...colonnes.map(([, f]) => f(r))];
  });
  const m = (x) => C.instant(d, x, d.i0)?.mediane;
  const ici = `Prévu à ${d.temps[d.i0].slice(11, 13)} h, heure locale : ${nb(m("temperature"))} °C, nuages ${nb(m("nuages"))} %, précipitations ${pluie(m("precipitations"))} mm${v.includes("vent") ? `, vent ${nb(m("vent"))} km/h, rafales ${nb(m("rafales"))} km/h` : ""}.`;
  return [`### ${lieu.nom}${lieu.alt >= 500 ? ` (${lieu.alt} m)` : ""}`, ici, lieu.station && mesureStation(lieu, maintenant), tableau([["Jour", ...colonnes.map(([n]) => n)], ...lignes])].filter(Boolean).join("\n\n");
}

const calcul = (t) => `Prévisions calculées le ${paris(t)} (heure de Paris), soit ${new Date(t).toISOString().slice(0, 16)}Z.`;

export function texteGroupe(groupe, maintenant) {
  return [`## ${groupe.nom}`, groupe.lieux.every((l) => l.donnees) && calcul(maintenant), `Modèles : ${groupe.modeles.map((m) => C.MODELES[m] || m).join(", ")}.`, ...groupe.lieux.map((l) => texteLieu(groupe, l, maintenant))].filter(Boolean).join("\n\n");
}

// Open-Meteo refuse parfois l'adresse partagée des serveurs de GitHub : on garde alors les dernières prévisions publiées, avec leur heure,
// pendant 24 h au plus. Les mesures des stations, elles, sont remises à jour.
export function repriseGroupe(groupe, publie, maintenant) {
  const section = (publie || "").split(/\n(?=## )/).find((s) => s.startsWith(`## ${groupe.nom}\n`))?.trimEnd();
  const t = Date.parse(section?.match(/^Prévisions calculées le .* soit (\S+Z)\.$/m)?.[1]);
  if (!(maintenant - t >= 0 && maintenant - t <= 24 * 3600e3) || !groupe.lieux.every((l) => section.includes(`\n### ${l.nom}`))) return null;
  const avis = "Open-Meteo n'a pas répondu au dernier relevé : ce sont les dernières prévisions obtenues, à lire avec leur heure de calcul.";
  const lieux = section.replace(/ \((aujourd'hui|demain)\)/g, "").split(/\n(?=### )/).map((bloc) => {
    const lieu = groupe.lieux.find((l) => l.station && bloc.startsWith(`### ${l.nom}`));
    return lieu ? bloc.replace(/^Mesure \(.*$/m, () => mesureStation(lieu, maintenant)) : bloc;
  });
  const texte = lieux.join("\n");
  return texte.includes(avis) ? texte : texte.replace(/^(Prévisions calculées le .*)$/m, `$1\n\n${avis}`);
}

export function texteRiviere(config, stations, vigilance, maintenant) {
  const v = C.etatVigilance(vigilance, maintenant);
  const lignes = config.stations.map((s, i) => {
    const { serie: H, aConfirmer } = C.sansPics(stations[i]?.H || []), Q = stations[i]?.Q || [], h = H.at(-1), q = Q.at(-1);
    if (!h || maintenant - h.t > 6 * 3600e3) return `- ${s.nom} : mesure indisponible.`;
    const ecart = (n) => { const x = C.variation(H, n); return x == null ? "—" : `${x > 0 ? "+" : ""}${nb(x * 100)} cm`; };
    return `- ${s.nom} : ${nb(h.v, 2)} m${q && Math.abs(q.t - h.t) < 3 * 3600e3 ? `, ${nb(q.v, q.v < 10 ? 1 : 0)} m³/s` : ""}, mesuré ${paris(h.t)}. Variation : 1 h ${ecart(1)}, 6 h ${ecart(6)}, 24 h ${ecart(24)}.${aConfirmer ? " Saut brusque, à confirmer sur Vigicrues." : ""}${s.reperes.length ? ` Repères : ${s.reperes.map((r) => `${r.nom} ${nb(r.hauteur, 2)} m`).join(", ")}.` : ""}`;
  });
  const alerte = v.disponible ? `${v.troncons.map((t) => `${t.nom} : ${t.couleur || "indisponible"}`).join(" ; ")} (bulletin du ${paris(vigilance.bulletin)}, relevé ${paris(vigilance.releve)})` : "indisponible";
  return [`## Rivière ${config.nom}`, `Vigilance crues : ${alerte}. En cas de crue, la référence est https://www.vigicrues.gouv.fr/`, lignes.join("\n")].join("\n\n");
}

async function json(url) {
  for (let essai = 1; ; essai++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(40000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 150)}`);
      return await r.json();
    } catch (e) {
      if (essai === 3) throw e;
      await new Promise((ok) => setTimeout(ok, 5000 * essai));
    }
  }
}
const lire = (f) => readFile(new URL(`docs/data/${f}`, import.meta.url), "utf8").then(JSON.parse).catch(() => null);

async function ecrire() {
  const config = JSON.parse(await readFile(new URL("docs/lieux.json", import.meta.url), "utf8")), maintenant = new Date();
  const alerte = (quoi) => (e) => { console.log(`::warning::${quoi} : ${e.message}`); return null; };
  const depuis = new Date(maintenant - 3 * 864e5).toISOString().slice(0, 19) + "Z";
  const [vigilance, stations] = await Promise.all([
    lire("vigilance.json"),
    Promise.all(config.riviere.stations.map((s) => json(C.urlRiviere(s.code, depuis)).then((r) => C.hydro(r.data)).catch(alerte(`Hub'Eau ${s.nom}`)))),
    ...config.groupes.map(async (g) => {
      const r = await json(C.urlPrevisions(g)).catch(alerte(`Open-Meteo ${g.nom}`));
      await Promise.all(g.lieux.map(async (l, i) => {
        if (l.station) l.releve = await lire(`station-${l.station}.json`);
        if (!r) return;
        l.donnees = C.series([r].flat()[i], g.modeles, maintenant);
        l.jours = C.joursAffiches(l.donnees.temps[l.donnees.i0].slice(0, 10), g.weekends, g.jours);
      }));
    }),
  ]);
  const manque = (g) => g.lieux.some((l) => !l.donnees);
  const publie = config.groupes.some(manque) ? await fetch(`${PAGE}previsions.txt?t=${maintenant.getTime()}`, { signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? r.text() : null)).catch(() => null) : null;
  const sections = config.groupes.map((g) => (manque(g) && repriseGroupe(g, publie, maintenant.getTime())) || texteGroupe(g, maintenant.getTime()));
  sections.splice(config.groupes.findIndex((g) => g.nom === config.riviere.apres) + 1, 0, texteRiviere(config.riviere, stations, vigilance, maintenant.getTime()));
  const entete = `# Météo : version texte

Généré le ${paris(maintenant)} (heure de Paris), soit ${maintenant.toISOString().slice(0, 16)}Z. Mise à jour prévue toutes les heures.
Chaque section indique l'heure de calcul de ses prévisions : si elle a plus de 3 h, le signaler ; au-delà de 24 h, elles ne sont plus affichées.
Page complète : ${PAGE}

Lecture : valeur médiane des modèles, puis (minimum à maximum) entre modèles. Sans fourchette : les modèles donnent la même valeur arrondie, ou un seul modèle va jusqu'à cette date ; la donnée est complète. Jours en heure locale de chaque lieu. « Tendance » : au-delà de 4 jours, moins de modèles et une précision plus faible. Sans mention contraire, les nuages sont une moyenne de 6 h à 18 h ; « 18–6 h » et « nuit » vont jusqu'au lendemain matin. Bas et moyens : jusqu'à 8 km ; hauts : voiles d'altitude ; les couches se superposent. Rafales : la plus forte du jour. Vent moyen : le plus fort vent moyen horaire du jour. « — » : donnée absente.`;
  const fin = "Sources : Open-Meteo (CC BY 4.0, valeurs agrégées), Météo-France, Infoclimat, Hub'Eau et Vigicrues (Licence Ouverte 2.0).";
  await writeFile(new URL("docs/previsions.txt", import.meta.url), [entete, ...sections, fin].join("\n\n") + "\n");
  console.log(`Version texte : ${config.groupes.flatMap((g) => g.lieux).filter((l) => l.donnees).length} lieux, ${stations.filter(Boolean).length} stations de rivière`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await ecrire();
