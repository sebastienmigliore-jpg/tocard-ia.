# TOCARD IA

Programme du jour et sélections indicatives de chevaux à grosse cote à partir
des pages publiques de Geny, avec recoupement des choix ZEturf.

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
  sur les pages publiques Geny. Le pronostic ZEturf est utilisé comme signal
  indépendant si sa page et son `robots.txt` autorisent la lecture. Canalturf et
  Equidia restent accessibles par liens manuels dans l’application.
- Les pages ne sont consultées qu'à la demande, mises en cache brièvement et
  lues avec un délai entre les requêtes. Les refus 403/429 et les interdictions
  de `robots.txt` ne sont jamais contournés.
- Le modèle exige une cote de référence Geny strictement supérieure à 20/1 et au moins une
  arrivée dans les trois premiers sur les cinq dernières performances. Les
  signaux complémentaires (choix ZEturf et statistiques de podium du driver ou
  de l’entraîneur) améliorent le classement quand ils sont disponibles, mais
  leur absence ne bloque pas les candidats confirmés par la cote et la forme.
  Les profils Geny ambigus ou ayant moins de 20 courses sont exclus.
- La cote de référence publiée par Geny est indicative et peut différer d’une
  cote gagnant finale. Une donnée absente n’est jamais inventée ni assimilée à
  zéro. Sans cote ou sans cinq performances lisibles, aucune sélection n’est
  affichée.
- Le classement est une heuristique transparente, pas une probabilité de
  victoire et ne garantit aucun gain. Les sources consultées et les limites de
  données sont affichées dans l’application.
- Le connecteur Geny est isolé dans `src/providers/`. Les pages publiques
  peuvent évoluer ; une source inaccessible ou modifiée est signalée au lieu
  d’être remplacée silencieusement.

## Vérifier

```sh
node --test
```