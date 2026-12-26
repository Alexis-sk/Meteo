"""Relève les stations Météo-France citées dans lieux.json. L'API ne remonte que 24 h : le fichier cumule 50 h."""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

URL = "https://public-api.meteofrance.fr/public/DPObs/v2/station/horaire"
DOCS = Path(__file__).parent / "docs"
CONSERVER = timedelta(hours=50)


def convertir(obs: dict) -> dict | None:
    """Unités de la page : °C, mm, cm, km/h. None si l'heure ne contient aucune mesure utile."""
    def lire(champ, calcul):
        v = obs.get(champ)
        return None if v is None else round(calcul(float(v)), 1)

    m = {
        "temperature": lire("t", lambda v: v - 273.15),
        "precipitations": lire("rr1", lambda v: v),
        "neige": lire("sss", lambda v: v * 100),
        "vent": lire("ff", lambda v: v * 3.6),
        "rafales": lire("fxi", lambda v: v * 3.6),
    }
    return m if any(v is not None for v in m.values()) else None


def heures_manquantes(mesures: dict, maintenant: datetime) -> list[str]:
    pile = maintenant.replace(minute=0, second=0, microsecond=0)
    heures = [(pile - timedelta(hours=h)).strftime("%Y-%m-%dT%H:00:00Z") for h in range(24)]
    return [h for h in heures if h not in mesures]


def recentes(mesures: dict, maintenant: datetime) -> dict:
    limite = (maintenant - CONSERVER).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {h: mesures[h] for h in sorted(mesures) if h >= limite}


def etat(mesures: dict, echecs: list, ajouts: int, maintenant: datetime) -> str:
    if 401 in echecs or 403 in echecs:
        return "refus"
    recente = (maintenant - timedelta(hours=6)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if mesures and max(mesures) >= recente:
        return "ok"
    return "injoignable" if echecs and not ajouts else "sans_mesure"


def appeler(station: str, heure: str, cle: str) -> list:
    q = urllib.parse.urlencode({"id_station": station, "date": heure, "format": "json"})
    requete = urllib.request.Request(f"{URL}?{q}", headers={"apikey": cle, "accept": "application/json"})
    with urllib.request.urlopen(requete, timeout=30) as r:
        contenu = json.load(r)
    return contenu if isinstance(contenu, list) else []


def relever(station: str, cle: str, maintenant: datetime) -> None:
    sortie = DOCS / f"data/station-{station}.json"
    mesures = json.loads(sortie.read_text(encoding="utf-8"))["mesures"] if sortie.exists() else {}
    ajouts, echecs = 0, []
    for heure in heures_manquantes(mesures, maintenant):
        try:
            for obs in appeler(station, heure, cle):
                m = convertir(obs)
                if obs.get("validity_time") == heure and m:
                    mesures[heure] = m
                    ajouts += 1
        except urllib.error.HTTPError as e:
            echecs.append(e.code)
            if e.code in (401, 403):
                print(f"::warning::Météo-France refuse la clé (HTTP {e.code}) : clé expirée ou abonnement absent ?")
                break
        except Exception as e:
            echecs.append(type(e).__name__)
    mesures = recentes(mesures, maintenant)
    fichier = {"etat": etat(mesures, echecs, ajouts, maintenant), "verifie": maintenant.strftime("%Y-%m-%dT%H:%M:%SZ"), "mesures": mesures}
    sortie.parent.mkdir(parents=True, exist_ok=True)
    sortie.write_text(json.dumps(fichier, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Station {station} : {ajouts} heures ajoutées, {len(mesures)} conservées, échecs : {echecs}")
    if mesures:
        print("Dernière mesure :", max(mesures), mesures[max(mesures)])


def main() -> int:
    cle = os.environ.get("METEOFRANCE_KEY", "").strip()
    if not cle:
        print("::warning::Secret METEOFRANCE_KEY absent, relevé ignoré")
        return 0
    config = json.loads((DOCS / "lieux.json").read_text(encoding="utf-8"))
    for lieu in (l for g in config["groupes"] for l in g["lieux"] if l.get("reseau") == "Météo-France"):
        relever(lieu["station"], cle, datetime.now(timezone.utc))
    return 0


if __name__ == "__main__":
    sys.exit(main())
