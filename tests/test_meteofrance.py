import unittest
from datetime import datetime, timezone

from meteofrance import convertir, etat, heures_manquantes, recentes

MAINTENANT = datetime(2026, 12, 26, 10, 25, tzinfo=timezone.utc)


class Releve(unittest.TestCase):
    def test_unites(self):
        m = convertir({"t": 275.15, "rr1": 0.2, "sss": 0.12, "ff": 10, "fxi": None})
        self.assertEqual(m, {"temperature": 2.0, "precipitations": 0.2, "neige": 12.0, "vent": 36.0, "rafales": None})
        self.assertIsNone(convertir({"t": None}))

    def test_heures(self):
        h = heures_manquantes({"2026-12-26T09:00:00Z": {}}, MAINTENANT)
        self.assertEqual((len(h), h[0], h[-1]), (23, "2026-12-26T10:00:00Z", "2026-12-25T11:00:00Z"))

    def test_etat(self):
        frais, vieux = {"2026-12-26T08:00:00Z": 1}, {"2026-12-25T08:00:00Z": 1}
        self.assertEqual(etat(frais, ["URLError"], 0, MAINTENANT), "ok")
        self.assertEqual(etat(frais, [403], 0, MAINTENANT), "refus")
        self.assertEqual(etat(vieux, [], 0, MAINTENANT), "sans_mesure")
        self.assertEqual(etat({}, ["URLError"], 0, MAINTENANT), "injoignable")

    def test_conservation(self):
        r = recentes({"2026-12-24T08:00:00Z": 1, "2026-12-24T09:00:00Z": 2, "2026-12-26T10:00:00Z": 3}, MAINTENANT)
        self.assertEqual(list(r.values()), [2, 3])
