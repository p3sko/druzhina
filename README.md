<div align="center">

<img src="_app/icone-512.png" width="128" alt="Blason Druzhina">

# Дружина · Druzhina

**Compagnon de raid pour Escape from Tarkov, au style Bogatyr.**
Quêtes, cartes, itinéraires, planque, objets — zéro contact avec le jeu, pensé pour un second écran.

![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011-2b2f1f?style=flat-square&logo=windows&logoColor=c3d285)
![Python](https://img.shields.io/badge/Python-3.11%2B-2b2f1f?style=flat-square&logo=python&logoColor=c3d285)
![Node](https://img.shields.io/badge/esbuild-Node%2024-2b2f1f?style=flat-square&logo=node.js&logoColor=c3d285)
![Mode](https://img.shields.io/badge/PvE%20·%20PvP%20·%20Saison-séparés-2b2f1f?style=flat-square)
![Licence](https://img.shields.io/badge/code-MIT-2b2f1f?style=flat-square)

<img src="docs/demo.gif" alt="Démo : accueil, sortie, Labo, Usine, histoire, objet, planque" width="900">

</div>

---

## ✠ Ce qu'il fait

| | |
|---|---|
| **Tableau de bord** | Niveau, quêtes en cours / à rendre / à prendre, carte conseillée, dernier raid, prochaine étape de l'histoire, planque et courses — d'un coup d'œil. |
| **Sortie (avant et pendant le raid)** | Coche les quêtes du raid : la carte n'affiche qu'elles, trace l'itinéraire numéroté jusqu'à ta sortie, liste le paquetage et les conteneurs à fouiller. |
| **Raid à la main** | « Je pars en raid » lance le chrono et ses alertes ; « Je suis ici » sur un point de la carte et ✓ sur une étape recalculent l'itinéraire ; Survécu / Mort donne le bilan. |
| **Quêtes et histoire** | Objectifs à cocher ou à compter dans l'appli, synchronisés dans les deux sens avec TarkovTracker, arbre des quêtes, chapitres de l'histoire avec guide par étape et fins possibles. |
| **Cartes** | Plans vectoriels unifiés pour toutes les cartes, étages, vue 3D, zones de boss, serrures des clés, recherche de lieux. |
| **Objets** | Garder ou vendre, où le trouver (conteneurs × cartes), source la plus simple selon ta fidélité, trocs et crafts utiles, tendance des prix. |
| **Planque** | Ordre de construction conseillé, liste d'achats consommables. |
| **Fenêtre de préparation** | Clés, objets, sortie, boss et quêtes du raid, sur le deuxième écran, avec cases à cocher. |
| **Léger et fiable** | 170 Ko au démarrage (la 3D se charge à la demande), données perso jamais écrasées par une lecture ratée, alerte si le serveur local ne répond plus, navigation au clavier. |

<table>
<tr>
<td><img src="docs/accueil.png" alt="Tableau de bord"></td>
<td><img src="docs/quetes.png" alt="Quêtes"></td>
</tr>
<tr>
<td><img src="docs/histoire.png" alt="Histoire"></td>
<td><img src="docs/planque.png" alt="Planque"></td>
</tr>
</table>

## ◆ Comment ça marche

```mermaid
flowchart LR
  TT[(TarkovTracker)] <--> S[sync_progression.py<br/>priorité basse]
  TD[(tarkov.dev)] --> I[import_tarkov.py] --> D[(_data/db.json)]
  W[(Wiki)] --> H[import_histoire.py] --> D
  S --> P[(progression)]
  M([Mes clics<br/>raids, quêtes, planque]) --> A
  D --> A[serveur_app.py<br/>127.0.0.1:8787]
  P --> A --> E[Druzhina<br/>fenêtre Edge]
```

- **Zéro contact avec le jeu** : aucun de ses fichiers (logs, captures, réglages) n'est lu ni écrit, aucun processus n'est regardé, rien ne s'affiche par-dessus, aucune touche n'est simulée. `zero_contact.py` le contrôle et bloque la publication sinon.
- La synchro tourne en **priorité basse** et le serveur n'écoute que sur `127.0.0.1`.
- **PvE, PvP et Saison** restent séparés partout (progression, plans, planque).

## ◆ Installation (Windows 10 / 11)

1. Installe [Python](https://www.python.org/downloads/) 3.11 ou plus récent.
2. Télécharge ce dépôt (**Code → Download ZIP**) et décompresse-le où tu veux qu'il reste.
3. Double-clique **`Installer.bat`**.

Compte 5 à 15 minutes : il télécharge les données de jeu, les images et les guides (environ 250 Mo), pose un raccourci
**Druzhina** sur le bureau et ouvre l'appli. En cas de coupure, relance-le : il reprend où il en était.
Ensuite, les données se mettent à jour seules une fois par jour. Pour désinstaller, supprime le dossier et le raccourci.

**Optionnel — TarkovTracker** : crée un jeton sur [tarkovtracker.org](https://tarkovtracker.org) avec la lecture *et l'écriture*
de la progression, puis colle-le dans `Mon profil/tarkovtracker-pve.token` (un fichier par mode : `-pvp`, `-saison`).
Il ne quitte ce fichier que vers TarkovTracker et n'est jamais versionné. Sans lui, tout se coche dans l'appli.

## ◆ Développement

```powershell
cd _outils/tarkov-db
npm install
npm run build:app        # src/app → _app/app.js (esbuild)
node test.mjs; node test-route.mjs
cd ..; foreach ($t in "installer","serveur_app","sync_progression","import_histoire","exporter_depot") { py -3.13 -X utf8 "$t.py" --test }; py -3.13 -X utf8 zero_contact.py
```

```
_outils/            scripts Python (import, synchro, serveur) et sources de l'appli (tarkov-db/src)
_app/               appli construite (servie telle quelle)
_data/              traductions faites main, polices ; le reste est généré
Mon profil/         tes réglages, plans et jetons — créé à l'usage, jamais versionné
```

## ◆ Crédits et licences

- Code : **MIT** (voir `LICENSE`). Les données et textes ci-dessous gardent leur propre licence ; détail dans `LICENCES-DONNEES.md`.
- Données de jeu : [tarkov.dev](https://tarkov.dev) — CC BY-NC-SA 4.0 (plans de cartes compris).
- Fonds de carte détaillés : [RE3MR](https://reemr.se) — CC BY-NC-SA 4.0.
- Guides et textes d'histoire : [Escape from Tarkov Wiki](https://escapefromtarkov.fandom.com) — CC BY-NC-SA.
- Pictogrammes : [Tabler Icons](https://tabler.io/icons) — MIT. Polices : Oswald, PT Sans Narrow, Ruslan Display, Share Tech Mono (SIL OFL).

Projet de fan, gratuit et non commercial, sans lien avec Battlestate Games ni approbation de sa part. *Escape from Tarkov* est une marque de Battlestate Games.
