import test from "node:test";
import assert from "node:assert/strict";
import * as C from "../docs/calcul.js";

test("médiane et fourchette ignorent les modèles absents", () => {
  assert.deepEqual(C.synthese({ a: 10, b: null, c: 30 }), { mediane: 20, min: 10, max: 30, modeles: { a: 10, c: 30 } });
  assert.equal(C.synthese({ a: null }), null);
});

test("accord entre modèles", () => {
  const s = (...v) => C.synthese(Object.fromEntries(v.map((x, i) => [i, x])));
  assert.equal(C.accord(s(0, 20), "nuages"), "bon");
  assert.equal(C.accord(s(0, 40), "nuages"), "moyen");
  assert.equal(C.accord(s(0, 41), "nuages"), "faible");
  assert.equal(C.accord(s(5), "nuages"), "seul");
});

test("jours affichés : J à J+2 puis week-ends", () => {
  const j = (d, w) => C.joursAffiches(d, w).map((x) => x.jour);
  assert.deepEqual(j("2026-12-26", 2), ["2026-12-26", "2026-12-27", "2026-12-28", "2027-01-02", "2027-01-03", "2027-01-09", "2027-01-10"]);
  assert.deepEqual(j("2026-12-24", 1), ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"]);
  assert.equal(j("2026-12-26", 0).length, 3);
  assert.equal(C.joursAffiches("2026-12-26", 0, 7).at(-1).jour, "2027-01-01");
});

test("un modèle incomplet ou hors horizon est écarté", () => {
  const time = Array.from({ length: 96 }, (_, i) => new Date(Date.UTC(2026, 11, 26, i)).toISOString().slice(0, 16));
  const plein = (v) => time.map(() => v);
  const hourly = { time };
  for (const c of ["temperature_2m", "cloud_cover", "precipitation", "wind_speed_10m", "wind_gusts_10m", "is_day"])
    for (const m of ["metno_seamless", "ecmwf_ifs"]) hourly[`${c}_${m}`] = plein(1);
  const d = C.series({ hourly, utc_offset_seconds: 0 }, ["metno_seamless", "ecmwf_ifs"], new Date("2026-12-26T10:20:00Z"));
  assert.equal(d.i0, 10);
  assert.equal(C.resumeJour(d, "2026-12-26").precipitations.mediane, 24);
  assert.equal(Object.keys(C.resumeJour(d, "2026-12-27").precipitations.modeles).length, 2);
  assert.deepEqual(Object.keys(C.resumeJour(d, "2026-12-28").precipitations.modeles), ["ecmwf_ifs"]);
});

test("hydrométrie : unités, ordre et variation", () => {
  const o = (h, v, g = "H") => ({ date_obs: `2026-12-26T${h}:00:00Z`, resultat_obs: v, grandeur_hydro: g });
  const { H, Q } = C.hydro([o("09", 376), o("08", 300), o("09", 52000, "Q")]);
  assert.deepEqual(H.map((x) => x.v), [0.3, 0.376]);
  assert.equal(Q[0].v, 52);
  assert.ok(Math.abs(C.variation(H, 1) - 0.076) < 1e-9);
  assert.equal(C.variation(H, 24), null);
});

test("vigilance : jamais de couleur sur une donnée ancienne ou inconnue", () => {
  const f = { releve: "2026-12-26T09:00:00Z", troncons: [{ nom: "x", niveau: 1 }, { nom: "y", niveau: 7 }] };
  assert.equal(C.etatVigilance(f, Date.parse("2026-12-26T16:00:00Z")).disponible, false);
  assert.equal(C.etatVigilance(null, Date.now()).disponible, false);
  assert.deepEqual(C.etatVigilance(f, Date.parse("2026-12-26T10:00:00Z")).troncons.map((t) => t.couleur), ["Vert", null]);
});

test("pic isolé écarté, mais jamais la dernière mesure ni une montée réelle", () => {
  const H = (...v) => v.map((x, i) => ({ t: i * 3e5, v: x }));
  assert.deepEqual(C.sansPics(H(0.57, 2.86, 0.56)), { serie: [{ t: 0, v: 0.57 }, { t: 6e5, v: 0.56 }], ecartes: 1, aConfirmer: false });
  assert.equal(C.sansPics(H(0.5, 1.4, 2.4, 3.1)).ecartes, 0);
  const fin = C.sansPics(H(0.5, 0.5, 2.9));
  assert.equal(fin.serie.length, 3);
  assert.equal(fin.aConfirmer, true);
});

test("aperçu sur sept jours", () => {
  const s = C.semaine("2026-12-26");
  assert.equal(s.length, 7);
  assert.deepEqual(s[6], { jour: "2027-01-01", ecart: 6 });
});

test("mesures : alignement local, mesures absentes et ancienneté", () => {
  const m = { "2026-12-26T09:00:00Z": { temperature: 7.2, precipitations: 0, neige: null, vent: null } };
  const d = { temps: ["2026-12-26T09:00", "2026-12-26T10:00"], decalage: 3600 };
  assert.deepEqual(C.alignerMesures(d, m), [null, m["2026-12-26T09:00:00Z"]]);
  const e = C.etatStation({ mesures: m }, Date.parse("2026-12-26T10:00:00Z"));
  assert.deepEqual([e.disponible, e.absentes], [true, ["neige", "vent"]]);
  assert.equal(C.etatStation({ mesures: m }, Date.parse("2026-12-26T16:00:00Z")).disponible, false);
  assert.equal(C.etatStation(null, Date.now()).disponible, false);
});

test("état de la collecte", () => {
  const t = Date.parse("2026-12-26T10:00:00Z"), v = "2026-12-26T09:12:00Z";
  const e = (f) => C.etatCollecte(f, t);
  assert.equal(e({ etat: "ok", verifie: v, mesures: { "2026-12-26T09:00:00Z": { vent: 1 } } }), "ok");
  assert.equal(e({ etat: "ok", verifie: v, mesures: {} }), "muet");
  assert.equal(e({ etat: "sans_mesure", verifie: v, mesures: {} }), "muet");
  assert.equal(e({ etat: "refus", verifie: v, mesures: {} }), "refus");
  assert.equal(e({ etat: "ok", verifie: "2026-12-26T01:00:00Z", mesures: {} }), "arret");
  assert.equal(e(null), "inconnu");
});

test("couches de nuages : bas et moyens réunis, MET Nordic seulement dans le total", () => {
  const hourly = { time: ["2026-12-26T10:00", "2026-12-26T11:00", "2026-12-26T12:00"] };
  for (const m of ["ecmwf_ifs", "metno_seamless"]) Object.assign(hourly, {
    [`cloud_cover_${m}`]: [100, 90, 80], [`cloud_cover_low_${m}`]: [10, 60, 5], [`cloud_cover_mid_${m}`]: [30, 20, null], [`cloud_cover_high_${m}`]: [100, 70, 80] });
  const s = C.series({ hourly, utc_offset_seconds: 0 }, ["ecmwf_ifs", "metno_seamless"], new Date("2026-12-26T10:00:00Z")).series;
  assert.deepEqual(s.nuages_bas, { ecmwf_ifs: [30, 60, null] });
  assert.deepEqual(s.nuages_hauts, { ecmwf_ifs: [100, 70, 80] });
  assert.deepEqual(Object.keys(s.nuages), ["ecmwf_ifs", "metno_seamless"]);
});

test("version texte : valeurs, fourchettes et données absentes", async () => {
  const { texteLieu, texteRiviere } = await import("../texte.mjs");
  const temps = Array.from({ length: 72 }, (_, i) => new Date(Date.UTC(2026, 11, 26, i)).toISOString().slice(0, 16)), hourly = { time: temps };
  ["ecmwf_ifs", "icon_seamless"].forEach((m, k) => ["temperature_2m", "cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation", "wind_speed_10m", "wind_gusts_10m", "is_day"]
    .forEach((c) => { hourly[`${c}_${m}`] = temps.map(() => (c === "precipitation" ? 0 : 10 + 10 * k)); }));
  const donnees = C.series({ hourly, utc_offset_seconds: 0 }, ["ecmwf_ifs", "icon_seamless"], new Date("2026-12-26T10:00:00Z"));
  const t = texteLieu({ variables: ["nuages", "precipitations", "vent"] }, { nom: "Essai", alt: 5, donnees, jours: C.joursAffiches("2026-12-26", 0, 2) }, 0);
  assert.match(t, /\(aujourd'hui\) \| 15 \(10 à 20\) \|/);
  assert.equal(t.split("\n").filter((l) => l.startsWith("|")).length, 4);
  const { texteGroupe, repriseGroupe } = await import("../texte.mjs");
  const H = 3600e3, t0 = Date.parse("2026-12-26T10:00:00Z"), jours = C.joursAffiches("2026-12-26", 0, 2);
  const mesure = (h, temperature) => ({ etat: "ok", verifie: h, mesures: { [h]: { temperature } } });
  const g = { nom: "G", modeles: ["ecmwf_ifs"], variables: ["nuages"], lieux: [{ nom: "Essai", alt: 5, donnees, jours, station: "1", reseau: "R", releve: mesure("2026-12-26T10:00:00Z", 3) }] };
  const publie = `# Titre\n\n${texteGroupe(g, t0)}\n\n## Autre\n\nfin\n`;
  const panne = { ...g, lieux: [{ ...g.lieux[0], donnees: undefined, releve: mesure("2026-12-26T12:00:00Z", 7) }] };
  const repris = repriseGroupe(panne, publie, t0 + 2 * H);
  assert.match(repris, /soit 2026-12-26T10:00Z/);
  assert.match(repris, /15 \(10 à 20\)/);
  assert.match(repris, /température 7,0 °C/);
  assert.doesNotMatch(repris, /aujourd'hui|demain|Autre|3,0 °C/);
  assert.equal(repriseGroupe(panne, `x\n${repris}\n`, t0 + 3 * H).split("n'a pas répondu").length, 2);
  assert.equal(repriseGroupe(panne, publie, t0 + 25 * H), null);
  assert.equal(repriseGroupe(panne, `x\n${texteGroupe(panne, t0)}`, t0 + H), null);
  assert.equal(repriseGroupe(panne, null, t0), null);
  assert.match(texteLieu({ variables: [] }, { nom: "Essai" }, 0), /indisponibles/);
  assert.match(texteRiviere({ nom: "R", stations: [{ nom: "S", reperes: [] }] }, [null], null, 0), /Vigilance crues : indisponible[^]*mesure indisponible/);
});
