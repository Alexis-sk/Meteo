import unittest
from datetime import datetime, timezone

from vigicrues import extraire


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
