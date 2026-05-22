# Visual Asset Extractor v2

Extension Chrome de crawl complet — extrait toutes les images d'un site entier avec leur contexte sémantique, puis exporte un ZIP organisé + JSON.

---

## Installation

1. Va sur `chrome://extensions`
2. Active le **Mode développeur** (haut droite)
3. **Charger l'extension non empaquetée** → sélectionne le dossier `visual-asset-extractor-v2`

---

## Fonctionnement

### 1. Onglet Crawl
- Saisit l'URL racine du site (ex: `https://example.com`)
- Lance le crawl → l'extension :
  1. Cherche `/sitemap.xml`, `/sitemap_index.xml` etc.
  2. Parse les URLs du sitemap (y compris sitemaps imbriqués)
  3. Visite chaque page dans un onglet arrière-plan
  4. Attend le rendu JavaScript complet
  5. Scrolle la page pour déclencher le lazy-loading
  6. Extrait toutes les images + les liens internes trouvés
  7. Ajoute les nouveaux liens à la queue (BFS)
  8. Continue jusqu'à épuisement de la queue

### 2. Onglet Résultats
- Grille de toutes les images trouvées
- Filtres : format, rôle détecté, taille minimale, recherche texte
- Cliquer sur une page dans le log filtre les images de cette page
- Téléchargement individuel

### 3. Onglet Export
- **ZIP** : télécharge les images organisées par page + `_manifest.json` + `_manifest.csv`
- **JSON** : manifest complet sans les fichiers images
- Répartition par rôle détecté

---

## Nommage des fichiers

Chaque image est nommée :
```
{titre-page}__{chemin-sémantique}__{balise}__{index}.{ext}
```

Exemple :
```
accueil-bienvenue__header_nav__img__0.webp
produits__main_section.produits_article__img[srcset]__12.jpg
```

Le chemin sémantique reflète la hiérarchie DOM : `header › nav`, `main › section.hero › figure`, etc.

---

## Sources d'images détectées

| Source | Description |
|--------|-------------|
| `<img src>` | Images standards + naturalWidth/Height |
| `<img srcset>` | Images responsives |
| `data-src`, `data-lazy`… | Images lazy-loaded (7 attributs) |
| `<picture><source srcset>` | Images adaptatives |
| CSS `background-image` | Backgrounds de tous les éléments |
| `<video poster>` | Miniatures vidéo |
| SVG inline | Convertis en data:URL si > 16px |
| `<link rel="preload" as="image">` | Images préchargées |
| `og:image`, `twitter:image` | Meta Open Graph |
| `application/ld+json` | Champs image/logo du schéma JSON-LD |

---

## Rôles détectés automatiquement

- **hero** — grandes images de fond, banners (width > 1000 ou classe/id contenant "hero/banner")
- **logo** — détection par classe, id, alt, URL
- **product** — images produit (classe/path contenant "product/pdp/item")
- **avatar** — photos de profil
- **thumbnail** — miniatures de carte
- **icon** — petites images (< 60×60)
- **sprite** — sprites CSS
- **content** — tout le reste

---

## Structure du ZIP exporté

```
visual-assets_example-com_1234567890.zip
│
├── _manifest.json        ← Toutes les métadonnées
├── _manifest.csv         ← Version tableur
│
├── accueil/
│   ├── accueil__header__img__0.webp
│   └── accueil__main-section-hero__img__1.jpg
│
├── produits/
│   ├── produits__main-article__img[srcset]__4.webp
│   └── ...
│
└── ...
```

---

## Architecture technique

```
visual-asset-extractor-v2/
│
├── manifest.json       ← Config MV3
├── background.js       ← Service worker — orchestre le crawl
├── crawler.js          ← Logique sitemap + BFS (importé dans background)
├── content.js          ← Injecté dans chaque page — extraction enrichie
├── popup.html          ← Interface 3 onglets
├── popup.js            ← UI logic — filtres, rendu, export
├── export.js           ← ZIP + JSON builder (JSZip)
├── jszip.min.js        ← JSZip library
└── styles.css          ← Design system complet
```

---

## Notes importantes

- Le crawl ouvre des onglets en arrière-plan (non actifs) — tu peux continuer à naviguer
- Un délai de 400ms est respecté entre chaque page pour éviter de surcharger le serveur
- Les sites avec authentification sont supportés (l'onglet hérite des cookies Chrome)
- Les sites sans sitemap fonctionnent aussi (le crawler suit les liens depuis la page d'accueil)
- Les images en `data:` (SVG inline) sont incluses dans le JSON mais peuvent ne pas être téléchargeables via fetch
- CORS peut empêcher le téléchargement de certaines images dans le ZIP

---

## Roadmap

- [ ] Concurrence contrôlée (N onglets en parallèle)
- [ ] Filtre par domaine pour les CDN (images sur d'autres domaines)
- [ ] Déduplication par hash visuel (images identiques, URLs différentes)
- [ ] Taille de fichier réelle via HEAD request
- [ ] TensorFlow.js pour classification automatique avancée
- [ ] Publication Chrome Web Store
