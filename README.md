# Météo

**Page en ligne : <https://alexis-sk.github.io/Meteo/>**

Page statique qui compare plusieurs modèles météo pour une liste de lieux, avec le niveau de l'Ardèche et la vigilance crues.

- **Prévisions** : [Open-Meteo](https://open-meteo.com/), appelé par le navigateur. La page affiche la médiane des modèles, leur fourchette et une pastille d'écart.
- **Rivière** : [Hub'Eau](https://hubeau.eaufrance.fr/page/api-hydrometrie), appelé par le navigateur.
- **Vigilance crues** : [Vigicrues](https://www.vigicrues.gouv.fr/), relayé toutes les heures par `vigicrues.py`. Au-delà de 6 h sans relevé, la page affiche « Indisponible ».

- **Mesures** : stations [Météo-France](https://portail-api.meteofrance.fr/), relevées toutes les heures par `meteofrance.py`, et [Infoclimat](https://www.infoclimat.fr/opendata/) pour le sommet du Ventoux, dont le fichier `docs/data/station-VENTOUX.json` est déposé par un collecteur externe. Demande un secret GitHub `METEOFRANCE_KEY` (abonnement « Données d'observation », v2). Pour suivre une station, ajouter à un lieu son identifiant (`station`) et `"reseau": "Météo-France"`.

- **Historique** : `historique.py` ajoute chaque jour à `historique/<station>-<mois>.csv` les mesures de la veille et ce que chaque modèle prévoyait 1 jour (`_j1`) et 2 jours (`_j2`) avant. Heures en UTC, températures en °C, précipitations en mm, vent en km/h.

Cette page ne remplace pas les services officiels en cas de crue ou de danger météo.

## Lancement

La planification de GitHub Actions peut prendre des heures de retard. Un collecteur externe envoie donc chaque heure un événement `repository_dispatch` de type `releve` ; la planification reste en secours.

## Ajouter un lieu

Compléter `docs/lieux.json` : `nom`, `lat`, `lon`, `alt` (en mètres), dans un groupe existant ou nouveau.

| Champ du groupe | Rôle |
| --- | --- |
| `variables` | `nuages`, `nuit`, `precipitations`, `vent` |
| `jours` | nombre de jours consécutifs du tableau (3 par défaut) |
| `weekends` | nombre de week-ends affichés ensuite |
| `historique_jours` | jours passés dans le graphique |
| `modeles` | modèles Open-Meteo à comparer |

`metno_seamless` (pays nordiques) et `dmi_seamless` ne servent que dans leur zone : ailleurs, Open-Meteo renvoie les valeurs d'ECMWF.

## Version texte

[previsions.txt](https://alexis-sk.github.io/Meteo/previsions.txt) reprend les tableaux de la page, déjà calculés, pour les outils qui n'exécutent pas de JavaScript. `texte.mjs` la recrée à chaque publication, avec les mêmes calculs que la page. Si Open-Meteo refuse la demande (limite par adresse IP, partagée entre les serveurs de GitHub), les dernières prévisions publiées sont gardées 24 h, avec leur heure.

## Tests

```
python3 -m unittest tests/test_vigicrues.py tests/test_meteofrance.py tests/test_historique.py
node --test tests/calcul.test.mjs
```

## Licences des données

Open-Meteo : CC BY 4.0. Hub'Eau, Infoclimat, Météo-France et Vigicrues : Licence Ouverte 2.0.
