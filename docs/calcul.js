// Fonctions de calcul, sans accès au réseau ni à la page (testées dans tests/).

export const MODELES = {
  meteofrance_seamless: "Météo-France",
  icon_seamless: "ICON",
  ecmwf_ifs: "ECMWF",
  gfs_seamless: "GFS",
  dmi_seamless: "DMI",
  metno_seamless: "MET Nordic",
};

// Au-delà de cet horizon (heures), Open-Meteo complète ces modèles régionaux avec ECMWF :
// les garder reviendrait à compter ECMWF deux fois.
export const HORIZON = { dmi_seamless: 58, metno_seamless: 58 };

// Modèles sans couches de nuages propres : Open-Meteo y recopie celles d'ECMWF. Leur couverture totale, elle, est bien la leur.
export const SANS_COUCHES = ["metno_seamless"];

// Écarts entre modèles : [accord, désaccord], dans l'unité de la variable.
export const SEUILS = { nuages: [20, 40], precipitations: [1, 5], vent: [10, 20], rafales: [15, 30], temperature: [2, 4] };

export function urlPrevisions(groupe) {
  const liste = (c) => groupe.lieux.map((x) => x[c]).join(",");
  return `https://api.open-meteo.com/v1/forecast?latitude=${liste("lat")}&longitude=${liste("lon")}&elevation=${liste("alt")}`
    + "&hourly=temperature_2m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,wind_speed_10m,wind_gusts_10m,is_day"
    + `&models=${groupe.modeles.join(",")}&timezone=auto&past_days=${groupe.historique_jours}&forecast_days=${groupe.weekends ? 16 : 8}`;
}

export const urlRiviere = (code, depuis) =>
  `https://hubeau.eaufrance.fr/api/v2/hydrometrie/observations_tr?code_entite=${encodeURIComponent(code)}&date_debut_obs=${depuis}&size=5000&fields=date_obs,resultat_obs,grandeur_hydro`;

export function mediane(valeurs) {
  const v = valeurs.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function synthese(parModele) {
  const entrees = Object.entries(parModele).filter(([, v]) => v != null);
  if (!entrees.length) return null;
  const v = entrees.map(([, x]) => x);
  return { mediane: mediane(v), min: Math.min(...v), max: Math.max(...v), modeles: Object.fromEntries(entrees) };
}

export function accord(s, variable) {
  if (!s || Object.keys(s.modeles).length < 2) return "seul";
  const ecart = s.max - s.min;
  const [bon, faible] = SEUILS[variable];
  return ecart <= bon ? "bon" : ecart <= faible ? "moyen" : "faible";
}

export function heureLocale(maintenant, decalageSecondes) {
  return new Date(maintenant.getTime() + decalageSecondes * 1000).toISOString().slice(0, 13) + ":00";
}

export function ajouterJours(jour, n) {
  const d = new Date(jour + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const semaine = (aujourdhui) => joursAffiches(aujourdhui, 0, 7);

// Jour J à J+2 (ou « nombre » jours), puis les samedis et dimanches des prochains week-ends.
export function joursAffiches(aujourdhui, weekends, nombre = 3) {
  const jours = Array.from({ length: nombre }, (_, n) => ({ jour: ajouterJours(aujourdhui, n), ecart: n }));
  const vus = new Set();
  for (let n = nombre; n <= 15; n++) {
    const jour = ajouterJours(aujourdhui, n);
    const js = new Date(jour + "T12:00:00Z").getUTCDay();
    if (js !== 6 && js !== 0) continue;
    const samedi = js === 6 ? jour : ajouterJours(jour, -1);
    vus.add(samedi);
    if (vus.size > weekends) break;
    jours.push({ jour, ecart: n });
  }
  return jours;
}

// Réponse Open-Meteo d'un lieu -> { temps, series: { variable: { modele: [...] } } }
export function series(reponse, modeles, maintenant) {
  const h = reponse.hourly;
  const ici = heureLocale(maintenant, reponse.utc_offset_seconds);
  const i0 = Math.max(0, h.time.indexOf(ici));
  const lire = (cle) =>
    Object.fromEntries(modeles.map((m) => {
      const limite = HORIZON[m] == null ? Infinity : i0 + HORIZON[m];
      const brut = h[`${cle}_${m}`] || h.time.map(() => null);
      return [m, brut.map((v, i) => (v == null || i > limite ? null : v))];
    }));
  const couche = (cle) => Object.fromEntries(Object.entries(lire(cle)).filter(([m]) => !SANS_COUCHES.includes(m)));
  // Bas et moyens : la plus couverte des deux couches, heure par heure.
  const moyens = couche("cloud_cover_mid");
  const bas = Object.fromEntries(Object.entries(couche("cloud_cover_low")).map(([m, s]) =>
    [m, s.map((v, i) => (v == null || moyens[m][i] == null ? null : Math.max(v, moyens[m][i])))]));
  const jour = Object.values(lire("is_day"));
  return {
    temps: h.time,
    decalage: reponse.utc_offset_seconds,
    i0,
    jour: h.time.map((_, i) => jour.map((s) => s[i]).find((v) => v != null) ?? 1),
    series: {
      temperature: lire("temperature_2m"),
      nuages: lire("cloud_cover"),
      nuages_bas: bas,
      nuages_hauts: couche("cloud_cover_high"),
      precipitations: lire("precipitation"),
      vent: lire("wind_speed_10m"),
      rafales: lire("wind_gusts_10m"),
    },
  };
}

const OPERATIONS = {
  somme: (v) => v.reduce((a, b) => a + b, 0),
  moyenne: (v) => v.reduce((a, b) => a + b, 0) / v.length,
  max: (v) => Math.max(...v),
  min: (v) => Math.min(...v),
};

// Agrège une variable entre deux heures (fin exclue). Un modèle incomplet sur la période est écarté.
export function agreger(donnees, variable, debut, fin, operation) {
  const idx = donnees.temps.map((t, i) => (t >= debut && t < fin ? i : -1)).filter((i) => i >= 0);
  const parModele = {};
  for (const [m, s] of Object.entries(donnees.series[variable])) {
    const v = idx.map((i) => s[i]);
    parModele[m] = v.length && v.every((x) => x != null) ? OPERATIONS[operation](v) : null;
  }
  return synthese(parModele);
}

export function resumeJour(donnees, jour) {
  const suivant = ajouterJours(jour, 1);
  const J = [jour + "T00:00", suivant + "T00:00"];
  const diurne = [jour + "T06:00", jour + "T18:00"];
  const nocturne = [jour + "T18:00", suivant + "T06:00"];
  return {
    tmin: agreger(donnees, "temperature", ...J, "min"),
    tmax: agreger(donnees, "temperature", ...J, "max"),
    nuages: agreger(donnees, "nuages", ...diurne, "moyenne"),
    nuit: agreger(donnees, "nuages", ...nocturne, "moyenne"),
    bas: agreger(donnees, "nuages_bas", ...diurne, "moyenne"),
    hauts: agreger(donnees, "nuages_hauts", ...diurne, "moyenne"),
    nuitBas: agreger(donnees, "nuages_bas", ...nocturne, "moyenne"),
    nuitHauts: agreger(donnees, "nuages_hauts", ...nocturne, "moyenne"),
    precipitations: agreger(donnees, "precipitations", ...J, "somme"),
    nuitPrecipitations: agreger(donnees, "precipitations", ...nocturne, "somme"),
    vent: agreger(donnees, "vent", ...J, "max"),
    rafales: agreger(donnees, "rafales", ...J, "max"),
  };
}

export function instant(donnees, variable, i) {
  return synthese(Object.fromEntries(Object.entries(donnees.series[variable]).map(([m, s]) => [m, s[i]])));
}

export function pictogramme(nuages, pluie, tmax) {
  if (nuages == null) return "";
  if (pluie != null && pluie >= 1) return tmax != null && tmax <= 1 ? "🌨️" : "🌧️";
  return nuages < 20 ? "☀️" : nuages < 50 ? "🌤️" : nuages < 80 ? "⛅" : "☁️";
}

// Observations Hub'Eau (mm et l/s, plus récentes d'abord) -> hauteurs en m et débits en m³/s, ordre chronologique.
export function hydro(observations) {
  const lire = (g) => observations
    .filter((o) => o.grandeur_hydro === g && o.resultat_obs != null)
    .map((o) => ({ t: Date.parse(o.date_obs), v: o.resultat_obs / 1000 }))
    .sort((a, b) => a.t - b.t);
  return { H: lire("H"), Q: lire("Q") };
}

// Écarte un pic d'un seul point (défaut de capteur) : plus de 0,5 m d'écart avec ses deux voisins, eux-mêmes proches.
// La dernière mesure n'est jamais écartée, une montée réelle doit rester visible : elle est seulement signalée.
export function sansPics(H) {
  const pic = (o, k) => k > 0 && k < H.length - 1
    && Math.abs(o.v - H[k - 1].v) > 0.5 && Math.abs(o.v - H[k + 1].v) > 0.5 && Math.abs(H[k - 1].v - H[k + 1].v) < 0.2;
  const serie = H.filter((o, k) => !pic(o, k)), n = serie.length;
  return { serie, ecartes: H.length - n, aConfirmer: n > 1 && Math.abs(serie[n - 1].v - serie[n - 2].v) > 0.5 };
}

export function variation(serie, heures) {
  if (!serie.length) return null;
  const fin = serie[serie.length - 1];
  const cible = fin.t - heures * 3600e3;
  const ref = serie.reduce((a, b) => (Math.abs(b.t - cible) < Math.abs(a.t - cible) ? b : a));
  return Math.abs(ref.t - cible) > 3600e3 ? null : fin.v - ref.v;
}

// Mesures d'une station (clés horaires UTC) alignées sur les heures locales des prévisions.
export function alignerMesures(donnees, mesures) {
  const local = Object.fromEntries(Object.entries(mesures).map(([h, m]) => [heureLocale(new Date(h), donnees.decalage), m]));
  return donnees.temps.map((t) => local[t] || null);
}

// Dernière mesure, écartée au-delà de 6 h ; « absentes » liste ce que la station ne mesure jamais.
export function etatStation(fichier, maintenant) {
  const mesures = fichier?.mesures || {}, heures = Object.keys(mesures).sort(), heure = heures[heures.length - 1];
  if (!heure) return { disponible: false };
  const absentes = ["temperature", "precipitations", "neige", "vent"].filter((v) => heures.every((h) => mesures[h][v] == null));
  return { disponible: maintenant - Date.parse(heure) <= 6 * 3600e3, heure, mesure: mesures[heure], mesures, absentes };
}

// État de la collecte d'une station : ok, muet, refus, injoignable, arret (plus de contrôle depuis 8 h) ou inconnu.
export function etatCollecte(fichier, maintenant) {
  const age = (maintenant - Date.parse(fichier?.verifie)) / 3600e3;
  if (!(age >= -0.2)) return "inconnu";
  if (age > 8) return "arret";
  const e = { ok: "ok", sans_mesure: "muet", refus: "refus", injoignable: "injoignable" }[fichier.etat] ?? "inconnu";
  return e === "ok" && !etatStation(fichier, maintenant).disponible ? "muet" : e;
}

export const VIGILANCE = { 1: "Vert", 2: "Jaune", 3: "Orange", 4: "Rouge" };

// Jamais de couleur si le relevé est absent, illisible ou a plus de 6 h.
export function etatVigilance(fichier, maintenant) {
  const age = (maintenant - Date.parse(fichier?.releve)) / 3600e3;
  if (!(age >= -0.2 && age <= 6)) return { disponible: false };
  return { disponible: true, age, troncons: (fichier.troncons || []).map((t) => ({ nom: t.nom, couleur: VIGILANCE[t.niveau] ?? null })) };
}
