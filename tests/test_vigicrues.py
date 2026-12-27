import unittest
from datetime import datetime, timezone

from vigicrues import extraire, insister


def flux(niveau=1):
    return {"DtHrInfoVigiCru": "2026-12-26T08:56:18+00:00", "features": [
        {"properties": {"CdEntCru": "GA17", "LbEntCru": "Ardèche amont", "NivInfViCr": 1}},
        {"properties": {"CdEntCru": "GA22", "LbEntCru": "Ardèche aval", "NivInfViCr": niveau}}]}


class Extraire(unittest.TestCase):
    def test_niveaux(self):
        r = extraire(flux(3), datetime(2026, 12, 26, 9, tzinfo=timezone.utc))
        self.assertEqual([t["niveau"] for t in r["troncons"]], [1, 3])
        self.assertEqual(r["releve"], "2026-12-26T09:00:00+00:00")

    def test_refus(self):
        for f in (flux(9), {"DtHrInfoVigiCru": "2026-12-26T08:56:18+00:00", "features": []}):
            with self.assertRaises((ValueError, KeyError)):
                extraire(f, datetime.now(timezone.utc))


class Insister(unittest.TestCase):
    def essayer(self, *resultats):
        suite = iter(resultats)
        self.appels = 0

        def lecture():
            self.appels += 1
            r = next(suite)
            if isinstance(r, Exception):
                raise r
            return r
        return insister(lecture, (0, 0))

    def test_reussite_au_troisieme_essai(self):
        self.assertEqual(self.essayer(TimeoutError(), TimeoutError(), {"ok": 1}), {"ok": 1})
        self.assertEqual(self.appels, 3)

    def test_un_seul_appel_si_tout_va_bien(self):
        self.essayer({"ok": 1})
        self.assertEqual(self.appels, 1)

    def test_abandon_apres_trois_echecs(self):
        with self.assertRaises(TimeoutError):
            self.essayer(*[TimeoutError()] * 3)
        self.assertEqual(self.appels, 3)
