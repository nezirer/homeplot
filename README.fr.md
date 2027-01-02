# Homeplot

[English](README.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · **Français**

[homeplot.nezirer.com](https://homeplot.nezirer.com) (bientôt en ligne) · [Voir la démo de 40 secondes](#homeplot-tour)

**Avec un lit de 160 cm de large, pourrez-vous encore ouvrir la porte en grand ? Faites l’essai dans Homeplot avant de passer commande.**

[![Voir la chambre en 3D puis son rendu par IA](docs/img/homeplot-tour.webp)](#homeplot-tour)

Homeplot est une application libre d’aménagement intérieur qui fonctionne dans votre navigateur sur macOS. Dessinez votre logement à l’échelle, placez les meubles et promenez-vous dans les pièces. Vos projets restent sur votre Mac. Vous pouvez concevoir votre intérieur sans créer de compte ni utiliser l’IA.

## Une chambre sous cinq angles

**Pour obtenir des rendus IA cohérents, Homeplot part de la même scène 3D.** Dans le studio de rendu, cadrez la vue puis cliquez sur *AI ile fotoğraf*. Homeplot transmet cette vue 3D au modèle de génération d’images comme référence. De la porte à la fenêtre, observez comment la lumière se pose sur la tête de lit, le plaid et les tables de chevet.

La vidéo compare chaque vue 3D au rendu IA correspondant. Certains détails peuvent varier. Avant tout achat, vérifiez les dimensions sur le plan coté.

## De la première esquisse à la liste d’achats

1. **Tracez le plan.** Dessinez les murs, importez un fichier DXF ou confiez à l’IA une photo du plan à reproduire. Vérifiez l’échelle et placez les portes et les fenêtres.
2. **Essayez vos meubles.** Choisissez un article du catalogue, importez un modèle GLB ou demandez à l’IA de modéliser un meuble à partir de photos et de mesures.
3. **Vérifiez les passages.** Mesurez l’espace à côté du lit, vérifiez le débattement de la porte et parcourez la chambre à hauteur des yeux.
4. **Comparez deux variantes.** Dupliquez votre aménagement, changez le sol ou déplacez le lit. Faites glisser le séparateur pour comparer les deux versions sous le même angle.
5. **Partagez le résultat.** Enregistrez les rendus, exportez le plan coté au format SVG ou imprimez une liste d’achats avec les prix et les liens vers les produits.

## Visiter l’appartement témoin

1. [Téléchargez Homeplot pour macOS](https://github.com/nezirer/homeplot/archive/refs/heads/main.zip) et décompressez l’archive.
2. Double-cliquez sur `Homeplot.command`. Si macOS bloque le lancement, cliquez sur le fichier en maintenant la touche Contrôle enfoncée et choisissez *Ouvrir*. Le lanceur vérifie la présence de Python 3.9 ou d’une version ultérieure.
3. Dans le navigateur, ouvrez *Örnek daire*. Appuyez sur **1** pour le plan, **2** pour la vue 3D et **3** pour la visite.

L’interface est actuellement en turc. Les libellés de la vidéo sont en anglais.

## Données et fonctions d’IA facultatives

Un serveur Python local enregistre les projets dans une base SQLite et des fichiers sous `~/.homeplot/`. Gérez les sauvegardes dans *Ayarlar → Veri ve Yedekleme* (Réglages → Données et sauvegardes). La restauration remplace tous les projets.

Le rendu par IA nécessite un outil en ligne de commande ou une API capable de générer des images. Si vous utilisez un service distant, le fournisseur choisi reçoit les références nécessaires à la tâche. Le navigateur charge les bibliothèques 3D depuis jsDelivr.

<a id="homeplot-tour"></a>

## Vidéo

https://github.com/user-attachments/assets/1405913c-5f67-469d-acc3-445669e2fd41

[Voir en Full HD avec le son](https://cdn.jsdelivr.net/gh/nezirer/homeplot@be29423/docs/img/homeplot-tour.mp4)

---

[Guide complet (anglais)](docs/GUIDE.md) · [Architecture](ARCHITECTURE.md) · [API locale](docs/API.md) · [Feuille de route](ROADMAP.md) · [Licence MIT](LICENSE)
