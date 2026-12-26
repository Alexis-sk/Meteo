import * as C from "./calcul.js?v=__VERSION__";

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nb = (v, d = 0) => (v == null ? "—" : (Math.round(v * 10 ** d) / 10 ** d + 0).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pluie = (v) => (v == null ? "—" : v > 0 && v < 0.1 ? "< 0,1" : nb(v, v > 0 && v < 10 ? 1 : 0));
const FORMATS = {
  nuages: [(v) => nb(v), " %"], precipitations: [pluie, " mm"],
  vent: [(v) => nb(v), " km/h"], rafales: [(v) => nb(v), " km/h"], temperature: [(v) => nb(v), " °C"],
};
const jourCourt = (j) => new Date(j + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const jourTableau = (j) => `${new Date(j + "T12:00:00Z").toLocaleDateString("fr-FR", { weekday: "short", timeZone: "UTC" })} ${j.slice(8, 10)}/${j.slice(5, 7)}`; // « lun. 28/12 »
const heure = (t) => new Date(t).toLocaleString("fr-FR", { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const sources = new Map(); // nom -> [bon, texte], affiché sur la ligne « Capteurs »
function afficherSources() {
  $("#sources").innerHTML = [...sources].map(([nom, [bon, texte]]) => `<span class="source"><span class="dot agr-${bon ? "bon" : "faible"}"></span>${esc(nom)} : ${esc(texte)}</span>`).join("");
}
const dessins = new Map(); // élément -> fonction de tracé, rejouée au redimensionnement
const erreurs = new Set();

function signaler(message) {
  erreurs.add(message);
  $("#erreurs").innerHTML = [...erreurs].map((e) => `<div class="banner">${esc(e)}</div>`).join("");
}

async function json(url, options = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), ...options });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// ---------------------------------------------------------------- tableaux

function cellule(s, variable) {
  if (!s) return "<td>—</td>";
  const [f, unite] = FORMATS[variable];
  const niveau = C.accord(s, variable);
  const detail = Object.entries(s.modeles).map(([m, v]) => `${C.MODELES[m] || m} ${f(v)}${unite}`).join(" · ");
  const libelle = { bon: "Écart faible", moyen: "Écart moyen", faible: "Écart fort", seul: "Un seul modèle" }[niveau];
  const bornes = f(s.min) === f(s.max) ? "" : `<br><span class="fourchette">${f(s.min)} à ${f(s.max)}</span>`;
  return `<td><span class="valeur"><button type="button" class="dot agr-${niveau}" data-detail="${esc(detail)}" aria-label="${libelle}, voir chaque modèle" title="${esc(detail)}"></button>${f(s.mediane)}</span>${bornes}</td>`;
}

function tableauJours(groupe, lieu, jours) {
  const v = groupe.variables;
  const nuit = v.includes("nuit");
  const mesures = [
    [nuit ? "Nuages <span class=\"info\">6–18 h</span>" : "Nuages", "nuages", "nuages"],
    nuit && ["Nuages <span class=\"info\">18–6 h</span>", "nuit", "nuages"],
    ["bas et moyens", nuit ? "nuitBas" : "bas", "nuages", true], ["hauts", nuit ? "nuitHauts" : "hauts", "nuages", true],
    ["Précip.", "precipitations", "precipitations"],
    nuit && ["Précip. <span class=\"info\">18–6 h</span>", "nuitPrecipitations", "precipitations"],
    v.includes("vent") && ["Rafales", "rafales", "rafales"], v.includes("vent") && ["Vent moyen", "vent", "vent"],
    ["Mini", "tmin", "temperature"], ["Maxi", "tmax", "temperature"],
  ].filter(Boolean);
  const resumes = jours.map(({ jour }) => C.resumeJour(lieu.donnees, jour));
  const entete = jours.map(({ jour, ecart }) => `<th scope="col">${["Aujourd'hui", "Demain"][ecart] || jourTableau(jour)}${ecart > 4 ? '<br><span class="tendance">tendance</span>' : ""}</th>`);
  const lignes = mesures.map(([nom, c, u, sous]) => `<tr${sous ? ' class="sous"' : ""}><th scope="row"><span class="nom">${nom}</span>${sous ? "" : `<br><span class="tendance">${FORMATS[u][1].trim()}</span>`}</th>${resumes.map((r) => cellule(r[c], u)).join("")}</tr>`);
  return `<div class="table-wrap"><table class="jours"><thead><tr><th scope="col"></th>${entete.join("")}</tr></thead><tbody>${lignes.join("")}</tbody></table></div><p class="tip" hidden></p>`;
}

function apercu(groupes) {
  const cel = (groupe, r) => {
    if (!r.nuages) return "<td>—</td>";
    const v = groupe.variables;
    const p = r.precipitations?.mediane;
    const infos = [
      `☁️ ${nb(r.nuages.mediane)} %`,
      v.includes("nuit") && `🌙 ${nb(r.nuit?.mediane)} %`,
      `💧 ${pluie(p)} mm`,
      v.includes("vent") && `💨 ${nb(r.rafales?.mediane)}`,
    ].filter(Boolean);
    return `<td><span class="ico">${C.pictogramme(r.nuages.mediane, p, r.tmax?.mediane)}</span><strong class="info">${nb(r.tmin?.mediane)} / ${nb(r.tmax?.mediane)}°</strong><br><span class="fourchette">${infos.map((t) => `<span class="info">${t}</span>`).join(" ")}</span></td>`;
  };
  let entete = "";
  const corps = groupes.map((g) => {
    const lieux = g.lieux.filter((l) => l.donnees);
    if (!lieux.length) return "";
    return `<tr class="groupe"><th colspan="8" scope="rowgroup"><span>${esc(g.nom)}</span></th></tr>` + lieux.map((l) => {
      const jours = C.semaine(l.jours[0].jour);
      entete ||= `<thead><tr><th scope="col">Lieu</th>${jours.map(({ jour, ecart }) => `<th scope="col">${["Aujourd'hui", "Demain"][ecart] || jourTableau(jour)}${ecart > 4 ? '<br><span class="tendance">tendance</span>' : ""}</th>`).join("")}</tr></thead>`;
      return `<tr><th scope="row">${esc(l.nom)}</th>${jours.map(({ jour }) => cel(g, C.resumeJour(l.donnees, jour))).join("")}</tr>`;
    }).join("");
  }).join("");
  $("#apercu").innerHTML = entete + `<tbody>${corps || "<tr><td>Prévisions indisponibles</td></tr>"}</tbody>`;
}

// ---------------------------------------------------------------- graphiques

function chemin(points) {
  let d = "", leve = true;
  for (const p of points) {
    if (p == null) { leve = true; continue; }
    d += `${leve ? "M" : "L"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    leve = false;
  }
  return d;
}

function bande(haut, bas) {
  let d = "", h = [], b = [];
  const clore = () => { if (h.length > 1) d += chemin([...h, ...b.reverse()]) + "Z"; h = []; b = []; };
  haut.forEach((p, i) => { if (p == null) clore(); else { h.push(p); b.push(bas[i]); } });
  clore();
  return d;
}

// Associe la position du pointeur à un index et affiche la lecture sous le graphique.
function survol(svg, sortie, n, x, texte, repos) {
  const ligne = svg.querySelector(".curseur");
  const lire = (e) => {
    const b = svg.getBoundingClientRect();
    const px = e.clientX - b.left;
    let i = 0;
    for (let k = 1; k < n; k++) if (Math.abs(x(k) - px) < Math.abs(x(i) - px)) i = k;
    ligne.setAttribute("x1", x(i)); ligne.setAttribute("x2", x(i)); ligne.setAttribute("opacity", 1);
    sortie.textContent = texte(i);
  };
  svg.addEventListener("pointermove", lire);
  svg.addEventListener("pointerdown", lire);
  svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { ligne.setAttribute("opacity", 0); sortie.textContent = repos; } });
  sortie.textContent = repos;
}

function tracerPrevision(el, groupe, lieu) {
  const d = lieu.donnees, L = Math.max(280, el.clientWidth), G = 44, D = 6;
  const a = Math.max(0, d.i0 - groupe.historique_jours * 24), z = Math.min(d.temps.length, d.i0 + 49);
  const idx = Array.from({ length: z - a }, (_, k) => a + k), n = idx.length;
  const x = (k) => G + (k * (L - G - D)) / (n - 1);
  const s = Object.fromEntries(["temperature", "nuages", "nuages_bas", "precipitations", "vent", "rafales"].map((v) => [v, idx.map((i) => C.instant(d, v, i))]));
  const vent = groupe.variables.includes("vent");
  const pistes = [["nuages", "Nuages", 20, 54], ["precipitations", "Pluie", 88, 40]].concat(vent ? [["rafales", "Vent", 142, 58]] : []);
  const mesures = lieu.station && lieu.releve?.mesures ? C.alignerMesures(d, lieu.releve.mesures) : null;
  const yT = vent ? 218 : 146, hT = 56, H = (lieu.station ? yT + hT : vent ? 200 : 128) + 20;
  let g = "";
  idx.forEach((i, k) => { if (!d.jour[i] && k < n - 1) g += `<rect x="${x(k)}" y="16" width="${x(k + 1) - x(k) + 0.4}" height="${H - 36}" fill="#e3e9f3"/>`; });
  const pas = n > 60 ? 12 : L < 420 ? 12 : 6;
  idx.forEach((i, k) => {
    const h = +d.temps[i].slice(11, 13);
    if (h === 0) g += `<line x1="${x(k)}" x2="${x(k)}" y1="4" y2="${H - 20}" stroke="#9db0c9"/>${x(k) < L - 60 ? `<text x="${x(k) + 4}" y="12" class="t">${esc(jourCourt(d.temps[i].slice(0, 10)))}</text>` : ""}`;
    if (h % pas === 0 && x(k) < L - 10) g += `<text x="${x(k)}" y="${H - 5}" text-anchor="middle" class="t">${h} h</text>`;
  });
  for (const [v, nom, y0, h] of pistes) {
    const maxi = Math.max(0, ...s[v].map((q) => q?.max ?? 0), ...(v === "rafales" && mesures ? idx.map((i) => mesures[i]?.rafales ?? 0) : []));
    const top = v === "nuages" ? 100 : v === "precipitations" ? Math.max(2, Math.ceil(maxi)) : Math.max(40, Math.ceil(maxi / 20) * 20);
    const y = (q) => y0 + h - (Math.min(q, top) / top) * h;
    const pts = (serie, cle) => serie.map((q, k) => (q ? [x(k), y(q[cle])] : null));
    g += `<line x1="${G}" x2="${L - D}" y1="${y0 + h}" y2="${y0 + h}" stroke="#b9c6d8"/><text x="0" y="${y0 + 9}" class="t b">${nom}</text><text x="0" y="${y0 + 22}" class="t">${top}${v === "nuages" ? " %" : v === "precipitations" ? " mm" : ""}</text>`;
    if (v === "precipitations") {
      s[v].forEach((q, k) => {
        if (!q || !q.max) return;
        const l = Math.max(1.5, (L - G - D) / n - 1);
        g += `<line x1="${x(k)}" x2="${x(k)}" y1="${y(q.max)}" y2="${y(q.min)}" stroke="#7fb0e6" stroke-width="1.5"/><rect x="${x(k) - l / 2}" y="${y(q.mediane)}" width="${l}" height="${y0 + h - y(q.mediane)}" fill="#0066cc"/>`;
      });
    } else {
      const c = v === "nuages" ? "#5b6b80" : "#c2410c";
      g += `<path d="${bande(pts(s[v], "max"), pts(s[v], "min"))}" fill="${c}" opacity=".2"/><path d="${chemin(pts(s[v], "mediane"))}" fill="none" stroke="${c}" stroke-width="2"/>`;
      if (v === "nuages") g += `<path d="${chemin(pts(s.nuages_bas, "mediane"))}" fill="none" stroke="#003366" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      if (v === "rafales") g += `<path d="${chemin(pts(s.vent, "mediane"))}" fill="none" stroke="#003366" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      if (v === "rafales" && mesures) for (const [c2, style] of [["rafales", ""], ["vent", 'stroke-dasharray="4 3"']])
        g += `<path d="${chemin(idx.map((i, k) => (mesures[i]?.[c2] == null ? null : [x(k), y(mesures[i][c2])])))}" fill="none" stroke="#8e24aa" stroke-width="2" ${style}/>`;
    }
  }
  if (lieu.station) {
    const m = (v) => idx.map((i) => mesures?.[i]?.[v] ?? null);
    const T = m("temperature"), P = m("precipitations"), V = s.temperature.flatMap((q) => (q ? [q.min, q.max] : [])).concat(T.filter((q) => q != null));
    const lo = Math.floor(Math.min(...V)), hi = Math.max(lo + 1, Math.ceil(Math.max(...V))), y = (q) => yT + hT - ((q - lo) / (hi - lo)) * hT;
    const pts = (cle) => s.temperature.map((q, k) => (q ? [x(k), y(q[cle])] : null));
    g += `<line x1="${G}" x2="${L - D}" y1="${yT + hT}" y2="${yT + hT}" stroke="#b9c6d8"/><text x="0" y="${yT + 9}" class="t b">Temp.</text><text x="0" y="${yT + 22}" class="t">${nb(hi)} °C</text><text x="0" y="${yT + hT}" class="t">${nb(lo)} °C</text>`;
    if (lo < 0 && hi > 0) g += `<line x1="${G}" x2="${L - D}" y1="${y(0)}" y2="${y(0)}" stroke="#9db0c9" stroke-dasharray="2 3"/>`;
    g += `<path d="${bande(pts("max"), pts("min"))}" fill="#5b6b80" opacity=".2"/><path d="${chemin(pts("mediane"))}" fill="none" stroke="#5b6b80" stroke-width="2"/>`;
    g += `<path d="${chemin(T.map((q, k) => (q == null ? null : [x(k), y(q)])))}" fill="none" stroke="#8e24aa" stroke-width="2.5"/>`;
    T.forEach((q, k) => { if (q != null) g += `<circle cx="${x(k)}" cy="${y(q)}" r="2" fill="#8e24aa"/>`; });
    const top = Math.max(2, Math.ceil(Math.max(0, ...s.precipitations.map((q) => q?.max ?? 0))));
    P.forEach((q, k) => { if (q) g += `<circle cx="${x(k)}" cy="${128 - (Math.min(q, top) / top) * 40}" r="3" fill="#8e24aa" stroke="#fff"/>`; });
  }
  const ici = d.i0 - a;
  if (ici > 0) g += `<line x1="${x(ici)}" x2="${x(ici)}" y1="4" y2="${H - 20}" stroke="#0066cc" stroke-width="2"/><text x="${x(ici) - 4}" y="27" text-anchor="end" class="t b">passé</text>`;
  el.innerHTML = `<svg viewBox="0 0 ${L} ${H}" height="${H}" role="img" aria-label="Évolution horaire à ${esc(lieu.nom)}"><style>.t{font:11px sans-serif;fill:#555}.b{font-weight:700;fill:#003366}</style>${g}<line class="curseur" y1="16" y2="${H - 20}" stroke="#333" opacity="0"/></svg><p class="lecture"></p>`;
  const texte = (k) => {
    const m = (v) => s[v][k]?.mediane;
    return `${jourCourt(d.temps[idx[k]].slice(0, 10))} ${d.temps[idx[k]].slice(11, 13)} h : ${nb(m("temperature"))} °C, nuages ${nb(m("nuages"))} % (bas et moyens ${nb(m("nuages_bas"))} %), pluie ${pluie(m("precipitations"))} mm${vent ? `, vent ${nb(m("vent"))} et rafales ${nb(m("rafales"))} km/h` : ""}${mesures?.[idx[k]] ? ` — mesuré : ${nb(mesures[idx[k]].temperature, 1)} °C${mesures[idx[k]].precipitations != null ? `, pluie ${pluie(mesures[idx[k]].precipitations)} mm` : ""}${mesures[idx[k]].vent != null ? `, vent ${nb(mesures[idx[k]].vent)} et rafales ${nb(mesures[idx[k]].rafales)} km/h` : ""}` : ""}`;
  };
  survol(el.querySelector("svg"), el.querySelector(".lecture"), n, x, texte, `Trait : médiane. Bande : écart entre modèles. Nuages : total en trait plein, bas et moyens en pointillé.${vent ? " Vent : rafales en orange, vent moyen en pointillé (km/h)." : ""}`);
}

function tracerRiviere(el, serie, station, ecartes) {
  const L = Math.max(280, el.clientWidth), H = 150, G = 44, D = 6, t0 = serie[0].t, t1 = serie[serie.length - 1].t;
  const v = serie.map((o) => o.v), lo = Math.min(...v), hi = Math.max(...v), m = Math.max(0.25, (hi - lo) * 0.3);
  const bas = lo - m, haut = hi + m;
  const x = (k) => G + ((serie[k].t - t0) / Math.max(1, t1 - t0)) * (L - G - D);
  const y = (q) => 10 + (1 - (q - bas) / (haut - bas)) * (H - 34);
  let g = [lo, hi].filter((q, i) => i === 0 || y(lo) - y(q) > 14).map((q) => `<line x1="${G}" x2="${L - D}" y1="${y(q)}" y2="${y(q)}" stroke="#d9e2ef"/><text x="0" y="${y(q) + 4}" class="t">${nb(q, 2)} m</text>`).join("");
  let veille = "";
  serie.forEach((o, k) => {
    const j = new Date(o.t).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", timeZone: "Europe/Paris" });
    if (veille && j !== veille) g += `<line x1="${x(k)}" x2="${x(k)}" y1="6" y2="${H - 24}" stroke="#d9e2ef"/>${x(k) < L - 45 ? `<text x="${x(k) + 3}" y="${H - 8}" class="t">${j}</text>` : ""}`;
    veille = j;
  });
  el.innerHTML = `<svg viewBox="0 0 ${L} ${H}" height="${H}" role="img" aria-label="Hauteur sur trois jours à ${esc(station.nom)}"><style>.t{font:11px sans-serif;fill:#555}</style>${g}<path d="${chemin(serie.map((o, k) => [x(k), y(o.v)]))}" fill="none" stroke="#0066cc" stroke-width="2.5"/><line class="curseur" y1="6" y2="${H - 24}" stroke="#333" opacity="0"/></svg><p class="lecture"></p>`;
  survol(el.querySelector("svg"), el.querySelector(".lecture"), serie.length, x, (k) => `${heure(serie[k].t)} : ${nb(serie[k].v, 2)} m`, `Mesures brutes sur trois jours (échelle resserrée).${ecartes ? ` Points isolés aberrants écartés : ${ecartes}.` : ""}`);
}

// ---------------------------------------------------------------- blocs

function jauge(h, reperes) {
  if (!reperes.length) return "";
  const max = Math.ceil(Math.max(h, ...reperes.map((r) => r.hauteur)) + 0.5), p = (v) => Math.max(0, Math.min(100, (v / max) * 100));
  return `<div style="position:relative;height:16px;border-radius:8px;background:#e6f0ff;border:1px solid #b9c6d8;margin:10px 0 4px;overflow:hidden" role="img" aria-label="Niveau ${nb(h, 2)} m sur une échelle de 0 à ${max} m"><div style="width:${p(h)}%;height:100%;background:#0066cc"></div>${reperes.map((r) => `<div style="position:absolute;top:0;bottom:0;left:${p(r.hauteur)}%;width:2px;background:#9b1c1c"></div>`).join("")}</div><p class="note">Échelle de 0 à ${max} m. Traits rouges : ${reperes.map((r) => `${esc(r.nom)}, ${nb(r.hauteur, 2)} m`).join(" ; ")}.</p>`;
}

async function riviere(config) {
  const el = $("#riviere"), maintenant = Date.now();
  const depuis = new Date(maintenant - 3 * 864e5).toISOString().slice(0, 19) + "Z";
  const [fichier, ...stations] = await Promise.all([
    json(`data/vigilance.json?t=${maintenant}`, { cache: "no-store" }).catch(() => null),
    ...config.stations.map((s) => json(`https://hubeau.eaufrance.fr/api/v2/hydrometrie/observations_tr?code_entite=${encodeURIComponent(s.code)}&date_debut_obs=${depuis}&size=5000&fields=date_obs,resultat_obs,grandeur_hydro`).then((r) => C.hydro(r.data)).catch(() => null)),
  ]);
  const v = C.etatVigilance(fichier, maintenant);
  config.stations.forEach((s, i) => {
    const h = stations[i]?.H.at(-1), bon = !!h && maintenant - h.t <= 6 * 3600e3;
    sources.set(s.nom.split(" (")[0], [bon, bon ? "OK" : "sans mesure"]);
  });
  sources.set("Vigicrues", [v.disponible, v.disponible ? "OK" : "sans relevé"]);
  afficherSources();
  const badges = v.disponible
    ? v.troncons.map((t) => `<span>${esc(t.nom)}</span> <span class="badge v-${t.couleur || "inconnu"}">${t.couleur || "Indisponible"}</span>`).join(" ")
      + `<span class="note">Bulletin du ${heure(fichier.bulletin)}, relevé ${heure(fichier.releve)}</span>`
    : '<span class="badge v-inconnu">Indisponible</span> <a href="https://www.vigicrues.gouv.fr/">Voir Vigicrues</a>';
  el.innerHTML = `<h2>Rivière ${esc(config.nom)}</h2><div class="vigilance"><strong>Vigilance crues :</strong> ${badges}</div><p class="note">Page d'information seulement : en cas de crue, la référence est <a href="https://www.vigicrues.gouv.fr/">Vigicrues</a>. La hauteur se lit sur l'échelle de la station, ce n'est pas la profondeur.</p><div class="cartes"></div>`;
  config.stations.forEach((s, i) => {
    const carte = document.createElement("article");
    carte.className = "carte";
    el.querySelector(".cartes").append(carte);
    const { serie: H, ecartes, aConfirmer } = C.sansPics(stations[i]?.H || []), Q = stations[i]?.Q || [], h = H[H.length - 1], q = Q[Q.length - 1];
    if (!h || maintenant - h.t > 6 * 3600e3) {
      carte.innerHTML = `<h3>${esc(s.nom)}</h3><p>Mesure indisponible${h ? ` (dernière : ${nb(h.v, 2)} m, ${heure(h.t)})` : ""}.</p>`;
      return;
    }
    const ecart = (n) => { const d = C.variation(H, n); if (d == null) return "—"; const cm = Math.round(d * 100); return `${cm > 0 ? "+" : cm < 0 ? "−" : ""}${Math.abs(cm)} cm`; };
    const debit = q && Math.abs(q.t - h.t) < 3 * 3600e3 ? `${nb(q.v, q.v < 10 ? 1 : 0)} m³/s` : "débit indisponible";
    carte.innerHTML = `<div class="tete"><h3>${esc(s.nom)}</h3><span class="fourchette">Mesure : ${heure(h.t)}</span></div><div><span class="niveau">${nb(h.v, 2)} m</span> &nbsp;${debit}</div>${aConfirmer ? `<div class="note"><strong>Saut brusque sur la dernière mesure, à confirmer sur Vigicrues.</strong></div>` : ""}<div class="fourchette">1 h : ${ecart(1)} · 6 h : ${ecart(6)} · 24 h : ${ecart(24)}</div>${jauge(h.v, s.reperes)}<div class="graphe"></div>`;
    const zone = carte.querySelector(".graphe");
    dessins.set(zone, () => tracerRiviere(zone, H, s, ecartes));
  });
}

function blocStation(lieu, maintenant) {
  const e = C.etatStation(lieu.releve, maintenant);
  if (!e.disponible) {
    const f = lieu.releve, derniere = f?.derniere || e.heure, reseau = esc(lieu.reseau);
    const cause = {
      muet: `<strong>Capteur muet :</strong> ${reseau} répond, mais sans mesure ${derniere ? `depuis ${heure(derniere)}` : "récente"}.`,
      refus: `<strong>Collecte refusée</strong> par ${reseau} : accès à vérifier.`,
      injoignable: `<strong>${reseau} ne répond pas.</strong>`,
      arret: `<strong>Collecte arrêtée :</strong> aucun contrôle depuis ${heure(f?.verifie)}.`,
      inconnu: "<strong>Mesures indisponibles :</strong> état du capteur inconnu.",
    }[C.etatCollecte(f, maintenant)] || "<strong>Mesures indisponibles.</strong>";
    return `<p class="mesure panne">${cause} <span class="fourchette">${f?.verifie ? `Contrôlé ${heure(f.verifie)}. ` : ""}Les valeurs ci-dessous viennent des modèles.</span></p>`;
  }
  const m = e.mesure, noms = { temperature: "température", precipitations: "précipitations", neige: "neige au sol", vent: "vent" };
  const infos = [
    m.temperature != null && `<strong>${nb(m.temperature, 1)} °C</strong>`, m.precipitations != null && `pluie ${pluie(m.precipitations)} mm en 1 h`,
    m.neige != null && `neige au sol ${nb(m.neige)} cm`, m.vent != null && `vent ${nb(m.vent)} km/h${m.rafales != null ? `, rafales ${nb(m.rafales)}` : ""}`,
  ].filter(Boolean);
  return `<p class="mesure"><strong>Mesuré ${heure(e.heure)} :</strong> ${infos.join(" · ")}<br><span class="fourchette">Station ${esc(lieu.reseau)}. Non mesuré : ${[...e.absentes.map((v) => noms[v]), "nuages"].join(", ")} (modèles seulement).</span></p>`;
}

async function previsions(groupe, maintenant) {
  const l = groupe.lieux, liste = (c) => l.map((x) => x[c]).join(",");
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${liste("lat")}&longitude=${liste("lon")}&elevation=${liste("alt")}`
    + "&hourly=temperature_2m,cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,precipitation,wind_speed_10m,wind_gusts_10m,is_day"
    + `&models=${groupe.modeles.join(",")}&timezone=auto&past_days=${groupe.historique_jours}&forecast_days=${groupe.weekends ? 16 : 8}`;
  const [reponse] = await Promise.all([json(url), ...l.filter((x) => x.station).map(async (x) => {
    x.releve = await json(`data/station-${encodeURIComponent(x.station)}.json?t=${maintenant.getTime()}`, { cache: "no-store" }).catch(() => null);
  })]);
  const r = [reponse].flat();
  l.forEach((lieu, i) => {
    lieu.donnees = C.series(r[i], groupe.modeles, maintenant);
    lieu.jours = C.joursAffiches(lieu.donnees.temps[lieu.donnees.i0].slice(0, 10), groupe.weekends, groupe.jours);
  });
}

function blocGroupe(groupe) {
  const section = document.createElement("section");
  section.innerHTML = `<h2>${esc(groupe.nom)}</h2><p class="note">Modèles : ${groupe.modeles.map((m) => esc(C.MODELES[m] || m)).join(", ")}.${groupe.note ? " " + esc(groupe.note) : ""}</p><div class="cartes"></div>`;
  for (const lieu of groupe.lieux) {
    const carte = document.createElement("article");
    carte.className = "carte";
    section.querySelector(".cartes").append(carte);
    if (!lieu.donnees) { carte.innerHTML = `<h3>${esc(lieu.nom)}</h3><p>Prévisions indisponibles.</p>`; continue; }
    const m = (v) => C.instant(lieu.donnees, v, lieu.donnees.i0)?.mediane;
    const vent = groupe.variables.includes("vent") ? ` · 💨 ${nb(m("vent"))} km/h` : "";
    carte.innerHTML = `<div class="tete"><h3>${esc(lieu.nom)}${lieu.alt >= 500 ? ` <span class="fourchette">${nb(lieu.alt)} m</span>` : ""}</h3><span class="maintenant">${lieu.donnees.temps[lieu.donnees.i0].slice(11, 13)} h : <strong>${nb(m("temperature"))} °C</strong> · nuages ${nb(m("nuages"))} %${vent}</span></div>${lieu.station ? blocStation(lieu, Date.now()) : ""}<div class="graphe"></div>${tableauJours(groupe, lieu, lieu.jours)}`;
    const zone = carte.querySelector(".graphe");
    dessins.set(zone, () => tracerPrevision(zone, groupe, lieu));
  }
  return section;
}

async function charger() {
  const maintenant = new Date();
  const date = maintenant.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });
  $("#titre").textContent = document.title = `Météo - ${date}`;
  dessins.clear(); erreurs.clear(); $("#erreurs").innerHTML = "";
  const config = await json("lieux.json", { cache: "no-cache" });
  if (!$("#riviere").innerHTML) $("#riviere").innerHTML = `<h2>Rivière ${esc(config.riviere.nom)}</h2><p class="note">Chargement des mesures…</p>`;
  const tracer = () => dessins.forEach((f, zone) => { if (zone.isConnected) f(); });
  // La rivière et les prévisions s'affichent chacune dès leur arrivée : une source lente ne bloque pas l'autre.
  const eau = riviere(config.riviere).then(tracer).catch(() => {
    $("#riviere").innerHTML = `<h2>Rivière ${esc(config.riviere.nom)}</h2><p>Données indisponibles. <a href="https://www.vigicrues.gouv.fr/">Voir Vigicrues</a></p>`;
  });
  await Promise.all(config.groupes.map((g) => previsions(g, maintenant).catch(() => signaler(`Prévisions indisponibles pour ${g.nom}.`))));
  const sections = config.groupes.map(blocGroupe), rang = config.groupes.findIndex((g) => g.nom === config.riviere.apres);
  sections.splice(rang + 1, 0, $("#riviere"));
  $("#groupes").replaceChildren(...sections);
  apercu(config.groupes);
  const libelles = { ok: "OK", muet: "capteur muet", refus: "accès refusé", injoignable: "réseau injoignable", arret: "collecte arrêtée", inconnu: "état inconnu" };
  for (const l of config.groupes.flatMap((g) => g.lieux).filter((x) => x.station)) {
    const code = C.etatCollecte(l.releve, Date.now());
    sources.set(l.nom, [code === "ok", libelles[code]]);
  }
  afficherSources();
  tracer();
  $("#maj").textContent = `Chargé le ${maintenant.toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" })} (heure de Paris), actualisé toutes les 30 minutes`;
  await eau;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button.dot");
  if (!b) return;
  const tip = b.closest(".carte").querySelector(".tip"), tr = b.closest("tr");
  tip.hidden = false;
  tip.textContent = `${b.closest("table").tHead.rows[0].cells[b.closest("td").cellIndex].firstChild.textContent}, ${tr.className === "sous" ? "nuages " : ""}${tr.querySelector(".nom").textContent.toLowerCase()} : ${b.dataset.detail}`;
});
let attente, largeur = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === largeur) return;
  largeur = innerWidth;
  clearTimeout(attente);
  attente = setTimeout(() => dessins.forEach((f) => f()), 150);
});

// Le navigateur garde les fichiers en cache : on compare la version affichée à celle publiée, et on recharge si elle a changé.
const VERSION = "__VERSION__";
async function nouvelleVersion() {
  if (VERSION.startsWith("__")) return false; // exécution locale, sans publication
  const publiee = await fetch(`version.txt?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.text() : "")).then((t) => t.trim()).catch(() => "");
  if (!/^[0-9a-f]{12}$/.test(publiee) || publiee === VERSION) return false;
  try { // une seule tentative par version, pour ne jamais boucler
    if (sessionStorage.getItem("version") === publiee) return false;
    sessionStorage.setItem("version", publiee);
  } catch { return false; }
  await fetch(location.href, { cache: "reload" }).catch(() => {});
  location.reload();
  return true;
}

const lancer = () => charger().catch(() => signaler("Chargement impossible. Nouvel essai conseillé dans quelques minutes."));
let dernier = Date.now();
const siAncien = () => { if (!document.hidden && Date.now() - dernier > 30 * 60e3) { dernier = Date.now(); nouvelleVersion().then((n) => n || lancer()); } };
setInterval(siAncien, 60e3);
document.addEventListener("visibilitychange", siAncien);
$("#actualiser").addEventListener("click", async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  dernier = Date.now();
  try { sessionStorage.removeItem("version"); } catch { /* stockage indisponible */ }
  if (!(await nouvelleVersion())) await lancer();
  b.disabled = false;
});
nouvelleVersion();
lancer();
