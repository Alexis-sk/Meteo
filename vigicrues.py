"""Relaie la vigilance crues de l'Ardèche : Vigicrues n'autorise pas l'appel direct depuis un navigateur."""
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

URL = "https://www.vigicrues.gouv.fr/services/InfoVigiCru.geojson"
TRONCONS = ("GA17", "GA22")  # Ardèche amont, Ardèche aval
PAUSES = (5, 10)  # secondes entre les trois essais : Vigicrues ne répond pas toujours à temps
SORTIE = Path(__file__).parent / "docs/data/vigilance.json"


def extraire(flux: dict, releve: datetime) -> dict:
    par_code = {f["properties"]["CdEntCru"]: f["properties"] for f in flux["features"]}
    troncons = []
    for code in TRONCONS:
        p = par_code[code]  # tronçon absent : erreur, la page affichera « indisponible »
        if p["NivInfViCr"] not in (1, 2, 3, 4):
            raise ValueError(f"Niveau inattendu pour {code} : {p['NivInfViCr']}")
        troncons.append({"code": code, "nom": p["LbEntCru"], "niveau": p["NivInfViCr"]})
    datetime.fromisoformat(flux["DtHrInfoVigiCru"])
    return {"releve": releve.isoformat(timespec="seconds"), "bulletin": flux["DtHrInfoVigiCru"], "troncons": troncons}


def lire() -> dict:
    requete = urllib.request.Request(URL, headers={"User-Agent": "github.com/alexis-sk/meteo"})
    with urllib.request.urlopen(requete, timeout=20) as r:
        return extraire(json.load(r), datetime.now(timezone.utc))


def insister(lecture, pauses=PAUSES) -> dict:
    for n, pause in enumerate(pauses, 1):
        try:
            return lecture()
        except Exception as e:
            print(f"Vigicrues, essai {n} sans réponse valable : {e}")
            time.sleep(pause)
    return lecture()


def main() -> int:
    try:
        donnees = insister(lire)
    except Exception as e:  # l'ancien fichier reste en place et devient « indisponible » après 6 h
        print(f"::warning::Vigicrues illisible après {len(PAUSES) + 1} essais : {e}")
        return 0
    SORTIE.parent.mkdir(parents=True, exist_ok=True)
    SORTIE.write_text(json.dumps(donnees, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(donnees)
    return 0


if __name__ == "__main__":
    sys.exit(main())
