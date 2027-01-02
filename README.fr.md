<div align="center">

<img src="docs/img/logo.svg" width="72" alt="">

# Homeplot

**Avec un lit de 160 cm de large, pourrez-vous encore ouvrir la porte en grand ? Faites l’essai dans Homeplot avant de passer commande.**

[English](README.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · **Français**

![macOS](https://img.shields.io/badge/macOS-b4552d) ![MIT](https://img.shields.io/badge/MIT-b4552d) ![Python 3.9+](https://img.shields.io/badge/Python_3.9%2B-b4552d) ![sans compte](https://img.shields.io/badge/sans_compte-b4552d)

**[Télécharger](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) · [Voir la vidéo](#homeplot-intro) · [Guide (anglais)](docs/GUIDE.md)**

</div>

![La même chambre sous le même angle : la vue 3D à gauche, le rendu par IA à droite](docs/img/readme-hero.webp)

![Un lit de 160 cm déplacé sur le plan : il devient rouge devant la porte du balcon, puis l’alerte disparaît](docs/img/readme-fit.webp)

Homeplot est une application libre d’aménagement intérieur qui fonctionne dans votre navigateur sur macOS : dessinez votre logement à l’échelle, placez les meubles et promenez-vous dans les pièces. Vos projets restent sur votre Mac, et vous pouvez concevoir votre intérieur sans créer de compte ni utiliser l’IA.

<a id="homeplot-intro"></a>

## Présentation de 35 secondes

Narration en anglais.

https://github.com/user-attachments/assets/ba391dd0-9689-454b-b788-7748400c2890

## Installation

1. [Téléchargez Homeplot pour macOS](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) et décompressez l’archive.
2. Double-cliquez sur `Homeplot.command`. macOS le bloque la première fois : ouvrez *Réglages Système → Confidentialité et sécurité*, faites défiler vers le bas et cliquez sur *Ouvrir quand même*. Sous macOS 14 ou une version antérieure, vous pouvez aussi cliquer sur le fichier en maintenant la touche Contrôle enfoncée et choisir *Ouvrir*. Le lanceur vérifie la présence de Python 3.9 ou d’une version ultérieure.
3. Dans le navigateur, ouvrez *Örnek daire*. Appuyez sur **1** pour le plan, **2** pour la vue 3D et **3** pour la visite.

L’interface est actuellement en turc. Les libellés de la vidéo des rendus IA sont en anglais.

Le logement meublé des images est un projet personnel et ses meubles sur mesure ne sont pas inclus dans le téléchargement. L’appartement témoin est plus simple et le catalogue intégré ne contient pas encore de lit. Importez un modèle GLB ou faites-en modéliser un par l’IA.

## De la première esquisse à la liste d’achats

1. **Tracez le plan.** Dessinez les murs, importez un fichier DXF ou confiez à l’IA une photo du plan à reproduire. Vérifiez l’échelle et placez les portes et les fenêtres.

   ![Un mur divise le salon en deux, puis une porte est ajoutée](docs/img/readme-wall.webp)

2. **Essayez vos meubles.** Choisissez un article du catalogue, importez un modèle GLB ou demandez à l’IA de modéliser un meuble à partir de photos et de mesures.

   ![Vue 3D de tout le logement, avec le nom et la surface des pièces](docs/img/readme-home.webp)

3. **Vérifiez les passages.** Mesurez l’espace à côté du lit, vérifiez le débattement de la porte et parcourez la chambre à hauteur des yeux. Placez le lit devant la porte du balcon : il devient rouge. Reculez-le : l’alerte disparaît.

   ![Visite de la chambre meublée à hauteur des yeux](docs/img/readme-walk.webp)

4. **Comparez deux variantes.** Dupliquez votre aménagement, changez le sol ou déplacez le lit. Faites glisser le séparateur pour comparer les deux versions sous le même angle.
5. **Partagez le résultat.** Enregistrez les rendus, exportez le plan coté au format SVG ou imprimez une liste d’achats avec les prix et les liens vers les produits.

   ![Liste d’achats classée par pièce, avec les dimensions](docs/img/readme-list.webp)

## Une chambre sous cinq angles

[![Voir la chambre en 3D puis son rendu par IA](docs/img/homeplot-tour.webp)](#homeplot-tour)

**Pour obtenir des rendus IA cohérents, Homeplot part de la même scène 3D.** Dans le studio de rendu, cadrez la vue puis cliquez sur *AI ile fotoğraf*. Homeplot transmet cette vue 3D au modèle de génération d’images comme référence. De la porte à la fenêtre, observez comment la lumière se pose sur la tête de lit, le plaid et les tables de chevet.

La vidéo compare chaque vue 3D au rendu IA correspondant. Certains détails peuvent varier. Avant tout achat, vérifiez les dimensions sur le plan coté.

<a id="homeplot-tour"></a>

Vidéo de 40 secondes sur les rendus IA :

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[Voir en Full HD avec le son](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

## Et aussi

| Fonction | Ce que vous pouvez faire |
|---|---|
| **Des notes que l’IA peut appliquer** | Épinglez une note avec photos sur le plan. Claude Code, Codex ou Gemini peut modifier le plan en conséquence, et vous pouvez annuler le résultat. |
| **Murs et sols** | Peignez chaque mur séparément et choisissez un sol par pièce. Cinq finitions en marbre et travertin permettent de régler la taille des dalles et les veines. |
| **Prises et interrupteurs** | Placez-les à leur hauteur réelle. La liste d’achats les compte par pièce. |
| **Lumière et vue** | Réglez le soleil, les lampes et la vue par la fenêtre, puis lancez le rendu par tracé de chemins intégré, sans IA. |

## IA, données et confidentialité

**Utilisez votre propre IA.** Claude Code, Codex ou Gemini avec leurs outils en ligne de commande, une API Anthropic ou compatible OpenAI, ou un modèle local avec Ollama ou LM Studio. Les fonctions disponibles dépendent du fournisseur.

Un serveur Python local enregistre les projets dans une base SQLite et des fichiers sous `~/.homeplot/`. Gérez les sauvegardes dans *Ayarlar → Veri ve Yedekleme* (Réglages → Données et sauvegardes). La restauration remplace tous les projets.

Le rendu par IA nécessite un outil en ligne de commande ou une API capable de générer des images. Si vous utilisez un service distant, le fournisseur choisi reçoit les références nécessaires à la tâche. Le navigateur charge les bibliothèques 3D depuis jsDelivr.

## Développement et contribution

```sh
npm install
npm test
```

L’application ne nécessite aucune compilation. Node.js 22.15 ou une version ultérieure ne sert qu’aux tests et à l’export des modèles de meubles, y compris la modélisation par IA.

Lisez [CONTRIBUTING.md](CONTRIBUTING.md) avant d’ouvrir une pull request et consultez la [feuille de route](ROADMAP.md) pour les tâches ouvertes. Pour en savoir plus : [architecture](ARCHITECTURE.md) · [API locale](docs/API.md) (en anglais).

## Remerciements

Homeplot s’appuie sur [three.js](https://threejs.org) et [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer). Les textures de sol et les vues par la fenêtre viennent de [Poly Haven](https://polyhaven.com) (CC0), celles de marbre et de travertin d’[ambientCG](https://ambientcg.com) (CC0, [sources](assets/marble/README.md)).

## Licence

[MIT](LICENSE)
