# Photogramme

**Photogramme** est une application web locale pour extraire, analyser, organiser et exporter les images d'une vidéo directement depuis le navigateur.

Importez une vidéo, naviguez image par image, lancez une extraction automatique, évaluez la netteté des captures et exportez les résultats sans envoyer le fichier source vers un serveur.

## Fonctionnalités

- Import local de plusieurs vidéos : MP4, WebM, MOV, MKV et autres formats pris en charge par le navigateur.
- Lecture et navigation précise : lecture/pause, avance/recul d'une image, saut de 10 images ou de 2 secondes, vitesses de 0.1x à 2x.
- Six modes d'extraction :
  - Manuel : capture de l'image actuellement affichée.
  - Intervalle : une image toutes les secondes ou tous les nombres d'images choisis.
  - Nombre fixe : répartition uniforme sur chaque plage active.
  - Scènes : détection des changements de plan.
  - Meilleures images : conservation de l'image la plus nette dans chaque segment.
  - Images clés : détection des moments visuellement distincts.
- Plages temporelles multiples, marqueurs nommés et pellicule prévisualisée.
- Analyse locale de la netteté avec Laplacien, Tenengrad et anisotropie directionnelle.
- Histogrammes de luminance et RGB, courbe de netteté et motif de rejet pour les images noires, blanches ou plates.
- Détection des doublons via empreinte perceptuelle dHash 64 bits et seuil configurable.
- Affinage précis autour d'une capture pour sélectionner automatiquement la meilleure frame proche.
- Galerie avec favoris, collections, tags, corbeille, recherche, tri et comparaison côte à côte.
- Export non destructif en JPEG, PNG, WebP ou AVIF.
- Recadrage, redimensionnement, rotation, miroir, luminosité, contraste, netteté douce, désentrelacement et correction HDR vers SDR.
- Filigrane textuel ou logo, modèle de nommage dynamique et métadonnées JSON/CSV.
- Planche contact PNG ou PDF multipage.
- Export individuel, partage natif, archive ZIP ou export de la sélection.
- Bibliothèque de projets avec historique des exports.
- Sauvegardes JSON légères et archives ZIP complètes incluant les captures.
- Application installable en PWA avec mise à jour automatique du service worker.
- Interface disponible en français, anglais, allemand, espagnol, chinois et russe.

## Confidentialité et stockage

Les vidéos et les captures sont traitées localement dans le navigateur. Aucun téléversement de média vers un serveur n'est réalisé par l'application.

Les données sont enregistrées dans les API de stockage du navigateur :

- **IndexedDB** pour les projets, captures, réglages et métadonnées.
- **OPFS** pour le cache rapide des pellicules et des fichiers binaires lorsque cette API est disponible.
- Sauvegarde portable en JSON ou ZIP pour une restauration ultérieure.

Le réglage **Zéro historique** permet de limiter la conservation des données locales. Une purge complète reste disponible depuis les paramètres.

## Technologies

- React 19
- TypeScript
- Vite 8
- Tailwind CSS 4
- Mediabunny
- WebCodecs avec repli sur les technologies de décodage du navigateur
- IndexedDB et Origin Private File System
- PWA via vite-plugin-pwa
- JSZip et jsPDF

## Prérequis

- Node.js 20 ou supérieur recommandé.
- Bun, npm ou pnpm.
- Un navigateur moderne compatible avec les formats vidéo importés.

Pour les meilleurs résultats sur l'extraction accélérée, utilisez Chrome, Edge ou Safari sur une plateforme prenant en charge WebCodecs. Les codecs réellement disponibles dépendent du navigateur et du système.

## Installation

```bash
git clone https://github.com/tallv0/Photogramme-studio-.git
cd Photogramme-studio-
```

Avec npm :

```bash
npm install
npm run dev
```

Avec Bun :

```bash
bun install
bun run dev
```

L'application est ensuite disponible sur `http://localhost:3000`.

## Scripts

```bash
npm run dev      # Lance le serveur de développement sur le port 3000
npm run build    # Produit la version de production dans dist/
npm run preview  # Prévisualise la version compilée
npm run lint     # Vérifie les types TypeScript
npm run clean    # Supprime dist/ et server.js
```

## Utilisation

1. Importez une ou plusieurs vidéos depuis l'écran **Importer**.
2. Ouvrez une vidéo dans le **Studio**.
3. Placez la tête de lecture ou définissez une ou plusieurs plages temporelles.
4. Choisissez le mode d'extraction dans **Manuel, Intervalle, Nombre fixe, Scènes, Meilleure / segment ou Images-clés**.
5. Lancez l'extraction puis consultez les scores, les doublons et l'histogramme dans la galerie.
6. Sélectionnez les captures à retenir, appliquez les favoris, collections ou tags.
7. Utilisez l'écran **Export** pour choisir le format, les retouches, le filigrane, les métadonnées et la planche contact.
8. Exportez une image, une sélection, une archive ZIP ou une planche.

## Moteurs de décodage

Photogramme interroge d'abord les métadonnées locales avec Mediabunny, puis utilise WebCodecs lorsque l'environnement le prend en charge. Une session persistante permet l'extraction précise avec prise en compte des FPS variables.

Lorsque WebCodecs n'est pas disponible, l'application tente les autres moteurs compatibles avec le navigateur. Les performances, les codecs, l'affichage HDR et les formats exportables peuvent donc varier selon Chrome, Edge, Safari, Firefox, Android, iOS et le système d'exploitation.

## Sauvegarde et restauration

Depuis la bibliothèque :

- Exportez un fichier JSON pour sauvegarder les réglages et les métadonnées légères.
- Exportez une archive ZIP complète pour conserver les projets, réglages, collections, tags, historique et toutes les captures.
- Importez ensuite une sauvegarde JSON ou ZIP pour restaurer l'état de l'application.

Les mots de passe, clés API et informations sensibles ne sont pas nécessaires au fonctionnement local.

## Structure du projet

```text
src/
├── App.tsx                 # Orchestration principale de l'application
├── components/             # Import, Studio, Galerie, Export, Bibliothèque et Réglages
├── hooks/                  # Hooks PWA et autres comportements UI
└── lib/
    ├── analysis.ts         # Sélection des moteurs et analyse des frames
    ├── analysis.worker.ts  # Traitement dans un Web Worker
    ├── analysisCore.ts     # Netteté, histogrammes et empreinte dHash
    ├── exporter.ts         # Rendu, retouches, ZIP, PDF et sidecars
    ├── mediaEngine.ts      # Métadonnées et sondage vidéo
    ├── opfsCache.ts        # Cache disque OPFS
    ├── storage.ts          # IndexedDB, sauvegardes et restauration
    └── webcodecsEngine.ts  # Décodage WebCodecs
```

## Production

```bash
npm run build
npm run preview
```

Le dossier `dist/` peut être publié sur toute plateforme statique compatible HTTPS. Une origine HTTPS est recommandée pour l'installation PWA et l'utilisation correcte du service worker.
