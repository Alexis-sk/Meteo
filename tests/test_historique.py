import csv
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import historique as h

MODELES = ["ecmwf_ifs"]


def prevu(jour):
    t = [f"{jour}T{i:02}:00" for i in range(24)]
    return {"time": t, **{f"{c}_previous_day{a}_ecmwf_ifs": [a * 10 + i for i in range(24)] for c in h.VARIABLES.values() for a in h.AVANCES}}


class Historique(unittest.TestCase):
    def test_lignes(self):
        m = {"2026-12-25T10:00:00Z": {"temperature": 7.6, "precipitations": 1.4}, "2026-12-26T00:00:00Z": {"temperature": 1}}
        l = h.lignes(m, prevu("2026-12-25"), MODELES, "2026-12-25", ["temperature", "precipitations"])
        self.assertEqual(len(l), 1)
        self.assertEqual((l[0]["temperature_mesure"], l[0]["temperature_ecmwf_ifs_j1"], l[0]["temperature_ecmwf_ifs_j2"]), (7.6, 20, 30))

    def test_variables(self):
        self.assertEqual(h.variables_mesurees({"a": {"temperature": 1, "precipitations": None, "vent": 0}}), ["temperature", "vent"])

    def test_jours(self):
        m = {"2026-12-24T10:00:00Z": {}, "2026-12-25T10:00:00Z": {}}
        soir, nuit = datetime(2026, 12, 26, 10, tzinfo=timezone.utc), datetime(2026, 12, 26, 1, tzinfo=timezone.utc)
        self.assertEqual(h.jours_a_archiver(m, {"2026-12-24"}, soir), ["2026-12-25"])
        self.assertEqual(h.jours_a_archiver(m, set(), nuit), [])

    def test_sans_doublon_et_changement_de_mois(self):
        with tempfile.TemporaryDirectory() as d:
            racine = Path(d)
            (racine / "docs/data").mkdir(parents=True)
            m = {f"{j}T10:00:00Z": {"temperature": 1, "precipitations": 0} for j in ("2026-12-31", "2027-01-01")}
            (racine / "docs/data/station-1.json").write_text(json.dumps({"mesures": m}))
            lieu = {"station": "1"}
            with mock.patch.object(h, "RACINE", racine), mock.patch.object(h, "previsions", lambda l, mo, j, v: prevu(j)):
                for _ in range(2):
                    h.archiver(lieu, MODELES, datetime(2027, 1, 2, 10, tzinfo=timezone.utc))
            for mois in ("2026-12", "2027-01"):
                with (racine / f"historique/1-{mois}.csv").open() as f:
                    self.assertEqual(len(list(csv.DictReader(f))), 1)
