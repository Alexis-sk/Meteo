"""Archive, par station et par mois, les mesures en face de ce que chaque modèle prévoyait 1 et 2 jours avant."""
import csv
import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
RACINE = Path(__file__).parent
VARIABLES = {"temperature": "temperature_2m", "precipitations": "precipitation", "vent": "wind_speed_10m", "rafales": "wind_gusts_10m"}
AVANCES = (1, 2)


def variables_mesurees(mesures: dict) -> list[str]:
    return [v for v in VARIABLES if any(m.get(v) is not None for m in mesures.values())]


def colonnes(modeles: list[str], variables: list[str]) -> list[str]:
    prevues = [f"{v}_{m}_j{a}" for v in variables for m in modeles for a in AVANCES]
    return ["heure_utc", *(f"{v}_mesure" for v in variables), *prevues]


def lignes(mesures: dict, prevu: dict, modeles: list[str], jour: str, variables: list[str]) -> list[dict]:
    """Une ligne par heure mesurée du jour (UTC)."""
    position = {t: i for i, t in enumerate(prevu["time"])}
    resultat = []
    for heure in sorted(h for h in mesures if h.startswith(jour)):
        i = position.get(heure[:16])
        if i is None:
            continue
        ligne = {"heure_utc": heure, **{f"{v}_mesure": mesures[heure].get(v) for v in variables}}
        for v in variables:
            champ = VARIABLES[v]
            for m in modeles:
                for a in AVANCES:
                    serie = prevu.get(f"{champ}_previous_day{a}_{m}")
                    ligne[f"{v}_{m}_j{a}"] = serie[i] if serie else None
        resultat.append(ligne)
    return resultat


def jours_a_archiver(mesures: dict, archives: set[str], maintenant: datetime) -> list[str]:
    """Hier et avant-hier (UTC), à partir de 3 h pour laisser arriver les dernières mesures."""
    if maintenant.hour < 3:
        return []
    jours = [(maintenant - timedelta(days=n)).strftime("%Y-%m-%d") for n in (2, 1)]
    return [j for j in jours if j not in archives and any(h.startswith(j) for h in mesures)]


def previsions(lieu: dict, modeles: list[str], jour: str, variables: list[str]) -> dict:
    q = {"latitude": lieu["lat"], "longitude": lieu["lon"], "elevation": lieu["alt"], "timezone": "GMT",
         "start_date": jour, "end_date": jour, "models": ",".join(modeles),
         "hourly": ",".join(f"{c}_previous_day{a}" for c in map(VARIABLES.get, variables) for a in AVANCES)}
    with urllib.request.urlopen(f"{URL}?{urllib.parse.urlencode(q)}", timeout=30) as r:
        return json.load(r)["hourly"]


def archiver(lieu: dict, modeles: list[str], maintenant: datetime) -> None:
    source = RACINE / f"docs/data/station-{lieu['station']}.json"
    if not source.exists():
        return
    mesures = json.loads(source.read_text(encoding="utf-8"))["mesures"]
    variables = variables_mesurees(mesures)
    dossier = RACINE / "historique"
    archives = set()
    for f in dossier.glob(f"{lieu['station']}-*.csv"):
        with f.open(encoding="utf-8", newline="") as flux:
            archives |= {l["heure_utc"][:10] for l in csv.DictReader(flux)}
    for jour in jours_a_archiver(mesures, archives, maintenant):
        nouvelles = lignes(mesures, previsions(lieu, modeles, jour, variables), modeles, jour, variables)
        if not nouvelles:
            continue
        dossier.mkdir(exist_ok=True)
        fichier = dossier / f"{lieu['station']}-{jour[:7]}.csv"
        existantes, entete = [], colonnes(modeles, variables)
        if fichier.exists():
            with fichier.open(encoding="utf-8", newline="") as flux:
                lecteur = csv.DictReader(flux)
                existantes = list(lecteur)
                # Si la liste des modèles change en cours de mois, les anciennes colonnes sont conservées.
                entete = [*lecteur.fieldnames, *(c for c in entete if c not in lecteur.fieldnames)]
        with fichier.open("w", encoding="utf-8", newline="") as flux:
            ecrivain = csv.DictWriter(flux, entete, lineterminator="\n")
            ecrivain.writeheader()
            ecrivain.writerows(sorted([*existantes, *nouvelles], key=lambda l: l["heure_utc"]))
        print(f"{fichier.name} : {len(nouvelles)} heures ajoutées pour le {jour}")


def main() -> int:
    config = json.loads((RACINE / "docs/lieux.json").read_text(encoding="utf-8"))
    for groupe in config["groupes"]:
        for lieu in groupe["lieux"]:
            if lieu.get("station"):
                try:
                    archiver(lieu, groupe["modeles"], datetime.now(timezone.utc))
                except Exception as e:  # nouvel essai à l'exécution suivante
                    print(f"::warning::Historique non mis à jour : {type(e).__name__} {e}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
