# TOCARD IA

Programme du jour et outsiders indicatifs issus des pages publiques Geny, avec
recoupement des pronostics publiés par ZEturf et Canalturf.

## Lancer l'application

Prérequis : Node.js 20 ou plus récent. Aucune dépendance à installer.

```sh
node server.mjs
```

Ouvrir ensuite [http://localhost:3000](http://localhost:3000). La variable
`PORT` permet de changer le port.

## Déployer sur Render

Le fichier `render.yaml` configure le service Node. Dans Render, créer un
Blueprint depuis le dépôt GitHub `sebastienmigliore-jpg/tocard-ia.` puis
confirmer la création du service `tocard-ia`. Render déploiera la branche
connectée et redéploiera à chaque mise à jour.

## Méthode et limites

- Le programme, les partants, les musiques et les cotes de référence sont lus
  sur les pages publiques Geny. Les sélections éditoriales de Geny ainsi que
  les pronostics ZEturf et Canalturf sont intégrés comme signaux indépendants
  lorsque leurs pages et `robots.txt` autorisent la lecture. Equidia reste
  accessible par lien manuel.
- Les pages ne sont consultées qu'à la demande, mises en cache brièvement et
  lues avec un délai entre les requêtes. Les refus 403/429 et les interdictions
  de `robots.txt` ne sont jamais contournés.
- Le modèle ne garde que les cotes de référence Geny strictement supérieures à
  20/1. Il ne requiert pas un podium dans les dernières courses : une forme
  régulière, les gains carrière, le repos, les statistiques Geny du driver et
  de l’entraîneur, et le choix ZEturf sont combinés quand ces données existent.
  Les fiches de profil ambiguës ou ayant moins de 20 courses ne contribuent pas.
- La cote de référence publiée par Geny est indicative et peut différer d’une
  cote gagnant finale. Une donnée absente n’est jamais inventée ni assimilée à
  zéro. Sans cote ou sans cinq performances lisibles, aucune sélection n’est
  affichée.
- Le score de repos est une heuristique (14 à 60 jours favorisés) et les gains
  carrière sont un indicateur de classe, pas de forme actuelle. Le propriétaire
  est affiché s’il est publié, sans lui attribuer un taux de réussite non
  vérifié. Le classement n’est pas une probabilité de victoire et ne garantit
  aucun gain ; les preuves disponibles sont affichées dans l’application.
- Le programme et les outsiders des courses à venir sont analysés en arrière-
  plan et affichés dans une colonne dédiée. L’analyse se relance à l’ouverture
  du jour, sur actualisation manuelle, et au plus toutes les 15 minutes.
- Les connecteurs Geny, ZEturf et Canalturf sont isolés dans `src/providers/`.
  L’application n’aspire pas tous les sites existants : seules les sources
  publiques reconnues, lisibles et autorisées par leurs règles sont utilisées.
  Une source inaccessible ou modifiée est signalée au lieu d’être remplacée
  silencieusement.

## Vérifier

```sh
node --test
```