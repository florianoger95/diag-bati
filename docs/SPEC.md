# Spécification — App de diagnostic du bâti sur iPad (PWA hors ligne)

Version 0.3 — 25/10/2026 — statut : **à valider avant Lot 1**
v0.2 : refonte après lecture du dossier `DIAG`. v0.3 : intégration des réponses Q1–Q8.

---

## 0. Sources et décisions

### Ce que disent les documents

| Document | Ce que j'en retiens |
|---|---|
| `00 DIAG - PROCEDURE ET MEMO.docx` | Check-list matériel, préparation, études préalables ; légende des plans (6 catégories) ; rappels normatifs (rejingot ≥ 25 mm, pente d'appui ≥ 8 %, larmier ≥ 3 cm, détalonnage 1–3 cm, garde-corps 0,8/1 m…) ; sommaire standard du rapport. |
| `01`→`08 DIAG *.pages` | Les 8 fiches terrain. Chacune se termine par *Commentaires, préconisations* et *Mesures de sécurité à court terme*. |
| Rapport de diagnostic d'exemple `.docx` (54 p., 119 images) | Page de garde (logo, projet, conditions de visite, plan de masse) ; prose par item (« - Nature et état des appuis : … ») ; photos 2 colonnes dans le texte ; plans annotés ; *Mesures d'entretien* ; Conclusion ; Annexe lexique ; en-tête logo, pied « n / N ». Texte violet `#7030A0` = mise à jour après curage. Police : Maiandra GD. Styles Word : `Corps`, `Lgende`, `Titre4`, `Pieddepage`. |

### Décisions (réponses du 25/10/2026)

| # | Question | Décision | Effet sur la spec |
|---|---|---|---|
| Q1 | Rôle du rapport | **DOCX + PDF** | Un modèle de rapport intermédiaire unique, avec deux moteurs de rendu (§6). Le DOCX reprend les styles de ton Word. |
| Q2 | Mises à jour | **Oui, plusieurs successives** | Un dossier regroupe une visite initiale et N mises à jour (§2). Les ajouts et modifications apparaissent en violet. Les témoins de fissure gardent l'historique de leurs relevés. |
| Q3 | Plans | **PDF issu d'un logiciel de dessin** | pdf.js est embarqué. Le plan est gardé en vectoriel pour le PDF et en image pour l'annotation et le DOCX (§5). |
| Q4 | Désordres | **4 urgences : oui · auto-proposition : non · échéance par préconisation : oui** | Les désordres sont uniquement manuels. Les préconisations sont structurées (texte + échéance), ce qui produit le récapitulatif des travaux automatiquement. |
| Q5 | Couleurs de légende | **Choisies au moment de l'annotation** | Sélecteur de couleur libre ; chaque couleur utilisée reçoit un libellé de légende (§5). |
| Q6 | Volume | **≈ 100 photos / 15 Mo : ok** | Photos réduites à 1200 px dans le rapport. |
| Q7 | Police | **Maiandra GD** | Intégration PDF autorisée par la licence (`fsType = 8`). Le fichier n'est **pas** publié sur le site : tu l'importes une fois dans l'app. Repli sur Overlock (§6). |
| Q8 | Cible | **GitHub Pages · iPad Pro · iPadOS 26.5 · sans Pencil** | `base-href` + `404.html` ; annotation pensée pour le doigt (§5) ; tests sur WebKit actuel. |
| R1 | Lexique | **Annexe lexique toujours présente ; astérisque à chaque emploi d'un terme** | Lexique décrit en données ; astérisques posés automatiquement à la génération ; annexe ajoutée à chaque rapport (§6 bis). |

Choix appliqués par défaut (pas d'objection) :
- s'il manque des réponses obligatoires, la clôture avertit sans bloquer ;
- les modèles se modifient dans le code, avec un redéploiement ;
- l'import d'un modèle depuis l'iPad est une option au Lot 4.

---

## 1. Principes et choix techniques

| Principe | Conséquence |
|---|---|
| 100 % hors ligne après 1re ouverture | App-shell, modèles JSON, config rapport, police de repli, worker pdf.js et annexes précachés par `@angular/service-worker`. |
| Rien ne sort de l'iPad | Pas de backend, d'analytics ni de CDN. L'export est manuel. |
| **Pas de données personnelles dans le dépôt public** | Logo, coordonnées du cabinet et police Maiandra sont importés dans l'app (Réglages), stockés dans IndexedDB et inclus dans la sauvegarde. Le dépôt ne contient que la mise en page. |
| Rules-as-data | Fiches en JSON versionné, un seul `DynamicForm`. |
| Sauvegarde continue | Chaque modification est écrite immédiatement dans IndexedDB. |
| Dossier figé | Le dossier embarque une copie du modèle ; toutes ses visites l'utilisent. |

Stack :
- Angular 20 standalone + signals, TypeScript strict ;
- `@angular/pwa` ;
- Dexie 4 ;
- **pdf-lib** + `@pdf-lib/fontkit` pour le PDF ;
- **docx** pour le DOCX ;
- **pdfjs-dist** pour lire les plans PDF ;
- **fflate** pour l'archive de sauvegarde.

Tout est bundlé : aucune requête au runtime.
Tests : Vitest (Node + `fake-indexeddb` pour les données ; mode navigateur **Playwright WebKit** pour l'image, le canvas et les rendus) et E2E Playwright WebKit (`setOffline(true)`).

---

## 2. Modèle de données (Dexie)

```ts
// projects — un dossier = un bâtiment diagnostiqué
interface Project {
  id: string;
  reference: string;                  // "2026-10-007", auto, modifiable
  fields: Record<string, unknown>;    // projectFields : projet, adresse, client/contact
  templateId: string; templateVersion: string;
  templateSnapshot: ChecklistTemplate;
  legend: LegendEntry[];              // couleurs nommées au fil des annotations (§5)
  createdAt: number; updatedAt: number;
}

// visits — révision 0 = visite initiale, 1..n = mises à jour
interface Visit {
  id: string; projectId: string;
  revision: number;
  reason?: string;                    // "suite à curage"
  fields: Record<string, unknown>;    // visitFields : date-heure, T° ext, HR ext, temps
  instances: SectionInstance[];
  conclusion: string;
  status: 'draft' | 'closed' | 'exported';
  cursor: { instanceId: string; scrollY: number } | null;
  createdAt: number; updatedAt: number; closedAt?: number; exportedAt?: number;
}
interface SectionInstance { id: string; sectionId: string; label: string; order: number; }

// answers — clé [visitId+instanceId+itemId] ; copiées intégralement à chaque mise à jour
interface Answer {
  visitId: string; instanceId: string; itemId: string;
  value: AnswerValue;
  other?: string;                     // « Autre : … »
  observation: string;
  defect?: { urgency: Urgency };      // désordre signalé manuellement
  changedInRevision: number;          // dernière révision qui a modifié la réponse
  inherited?: { value: AnswerValue; other?: string; observation: string }; // état hérité → diff, annulation
  updatedAt: number;
}
type Urgency = 'immediate' | 'short' | 'medium' | 'monitor';
  // Immédiat · Court terme · Moyen terme · À surveiller
type AnswerValue = boolean | string | string[] | number | MeasureRow[] | ActionRow[] | null;
interface MeasureRow { id: string; point: string; values: (number | null)[]; note?: string; }
interface ActionRow  { id: string; text: string; urgency: Urgency; detail?: string; }

// photos — rattachées au dossier, visibles de la révision addedIn à removedIn (exclue)
interface Photo {
  id: string; projectId: string; blobId: string;
  instanceId: string | null; itemId: string | null;
  kind: 'photo' | 'plan' | 'sketch';
  number: number;                     // stable dans le dossier
  caption: string; order: number;
  annotations: Shape[];
  addedInRevision: number; removedInRevision?: number;
  createdAt: number; updatedAt: number;
}

// blobs — binaires partagés entre révisions (jamais dupliqués)
interface StoredBlob {
  id: string;
  image: Blob;                        // JPEG ≤ 1600 px (photo) / ≤ 2400 px (plan)
  thumb: Blob;                        // JPEG 320 px
  vector?: Blob;                      // plan : PDF d'une seule page, conservé pour le rapport
  width: number; height: number; byteSize: number;
}

// settings — clé/valeur : identité du cabinet, logo (Blob), police (Blob), compteur, dernier export…
interface Setting { key: string; value: unknown; }
```

```ts
db.version(1).stores({
  projects: 'id, reference, updatedAt',
  visits:   'id, projectId, [projectId+revision], status',
  answers:  '[visitId+instanceId+itemId], visitId, [visitId+instanceId]',
  photos:   'id, projectId, blobId, [projectId+number]',
  blobs:    'id',
  settings: 'key',
});
```

### Mises à jour (révisions)

- « Nouvelle mise à jour » n'est possible que si la dernière visite est clôturée. Elle crée la révision n+1 et y copie instances, réponses (avec `inherited`) et conclusion. Les visites précédentes passent en lecture seule.
- Modifier une réponse met `changedInRevision = n`. « Annuler la modification » restaure `inherited`.
- Photos en **copie à l'écriture** :
  - une photo ajoutée en révision n a `addedInRevision = n` ;
  - la supprimer depuis une mise à jour lui donne `removedInRevision = n` ;
  - modifier sa légende ou ses annotations crée une nouvelle ligne sur le **même blob**, avec le même numéro.
  Chaque révision reste ainsi reproductible à l'identique sans doubler le stockage.
- Supprimer un dossier supprime visites, réponses, photos et blobs orphelins en **une transaction**.

---

## 3. Schéma JSON des modèles

`src/assets/templates/index.json` + `<templateId>.json` + `checklist-template.schema.json` (JSON Schema 2020-12, validé au chargement ; un modèle invalide est écarté avec un message).

```ts
interface ChecklistTemplate {
  templateId: string; version: string; label: string;
  optionSets?: Record<string, EnumOption[]>;   // "etat" → bon / moyen / mauvais
  projectFields: Item[];              // page de garde : projet, adresse, client
  visitFields: Item[];                // par visite : date-heure, T°, HR, temps
  sectionFooter?: Item[];             // ajouté à chaque instance de section
  sections: Section[];
}

interface Section {
  id: string; label: string; helpText?: string;
  repeatable?: { noun: string; suggestions?: string[]; min?: number };
  footer?: boolean;                   // défaut true
  items: Item[];
}

interface Item {
  id: string;                         // unique dans tout le modèle
  label: string;
  type: 'heading' | 'boolean' | 'enum' | 'multi' | 'text' | 'number'
      | 'measures' | 'actions' | 'date' | 'datetime' | 'photo';
  required: boolean;
  helpText?: string;                  // rappel du mémo
  snippets?: string[];                // phrases types
  role?: 'comment' | 'recommendation' | 'safety' | 'maintenance';
  options?: EnumOption[] | string;    // liste ou nom d'optionSet
  allowOther?: boolean;
  unit?: string; min?: number; max?: number;   // number : repère visuel « hors norme », sans désordre auto
  measures?: { points?: string[]; columns: { label: string; unit?: string }[] };
      // humidité : points ["0 m","1 m","2 m"], columns [{label:"Humidité", unit:"%"}]
      // témoins  : points libres,           columns [{label:"H", unit:"mm"},{label:"V", unit:"mm"}]
  history?: boolean;                  // le rapport affiche l'historique des valeurs entre révisions
  photoKind?: 'photo' | 'plan';
  observation?: boolean;              // défaut true (sauf heading)
}

interface EnumOption { value: string; label: string; warn?: boolean; } // warn = style visuel seulement
```

| type | valeur | Rendu dans le rapport |
|---|---|---|
| `heading` | — | sous-titre (« Fenêtres », « Parois ») |
| `boolean` | `true / false / null` | « Oui » / « Non » |
| `enum` / `multi` | `string` / `string[]` (+ `other`) | libellés séparés par des virgules |
| `text` | `string` | paragraphe |
| `number` | `number` | `12 %` |
| `measures` | `MeasureRow[]` | « 0 m : 7,5 % – 1 m : 6,5 % – 2 m : 3,8 % » ; avec `history`, « État initial 0 ; −3 (05/10/2026) → 2 ; −1 (21/10/2026) » |
| `actions` | `ActionRow[]` | liste à puces avec échéance → alimente le **récapitulatif des travaux** |
| `date` / `datetime` | ISO | `17/09/2026 à 13h30` |
| `photo` | — (table `photos`) | grille de photos / plan pleine largeur |

Les **désordres** sont manuels (Q4). Le bouton « ⚠ Désordre » est présent sur chaque item ; son urgence est obligatoire, et l'observation de l'item sert de description.

### Modèles livrés au Lot 1

1. **`diagnostic-bati-ancien`** — les 8 fiches Pages :
   - `projectFields` : projet, adresse, client/contact.
   - `visitFields` : date et heure, T° extérieure (°C), hygrométrie extérieure (% HR), temps.
   - `sectionFooter` : Commentaires (`comment`, texte) · Préconisations (`recommendation`, `actions`) · Mesures de sécurité à court terme (`safety`, `actions`) · Mesures d'entretien (`maintenance`, `actions`).
   - Répétables : Couverture (par bâtiment), Façades (par façade), Intérieur (par pièce).
   - Rappels normatifs en `helpText`, relevés d'humidité et témoins de fissure en `measures`.
2. **`preparation-visite`** — check-list matériel, préparation du dossier, études préalables (`boolean` + `text`).

```json
{
  "id": "couv-tuiles-etat", "label": "État des tuiles", "type": "enum", "options": "etat",
  "required": true, "snippets": ["Présence de mousse en quantité", "Tuiles poreuses", "Tuiles cassées ou déplacées"]
}
```

---

## 4. Écrans

```
/                                   Dossiers : En cours / Terminés / Exportés · stockage        Lot 1
 │                                  · bandeau « non exporté »
 ├─ /dossiers/nouveau               Modèle + champs projet                                      Lot 1
 └─ /dossiers/:pid                  Fiche dossier : visites (initiale, MAJ 1, MAJ 2…)           Lot 1
     │                              · « Nouvelle mise à jour »                                  Lot 4
     └─ /v/:vid                     Saisie de la visite (conditions de visite en tête)          Lot 1
         ├─ /i/:instanceId          Items ; navigation sections → instances ; + ajouter,
         │                          dupliquer, renommer, réordonner
         ├─ /synthese               Désordres par urgence · mesures de sécurité ·
         │                          récap travaux · obligatoires manquants → Clôturer
         ├─ /conclusion             Texte libre + plans de conclusion                           Lot 2
         ├─ /plans                  Import PDF (choix de la page) · croquis vierge             Lot 2
         ├─ /photos[/:photoId]      Galerie · annotation plein écran                            Lot 2
         └─ /rapport                Générer PDF / DOCX · partager                               Lot 3
/reglages                           Cabinet (logo, coordonnées) · police · sauvegarde ·        Lot 3–4
                                    stockage · version
```

Dans une mise à jour, chaque item modifié porte un repère violet avec « Voir l'original » et « Annuler la modification ». Un filtre « Modifiés dans cette mise à jour » est disponible.

Ergonomie :
- cibles ≥ 48 px ;
- états en boutons segmentés pleine largeur ;
- observation qui s'agrandit avec le texte, compatible avec la dictée ;
- bouton photo sur chaque item ;
- contraste ≥ 7:1 ;
- en portrait, navigation en tiroir ; en paysage, colonne fixe.

---

## 5. Photos, plans, annotation

**Photo** : `<input type="file" accept="image/*" capture="environment">`
→ `createImageBitmap`
→ côté long ≤ 1600 px
→ `OffscreenCanvas`
→ JPEG q 0,8 + vignette de 320 px
→ libération (`close()`, canvas remis à 0×0, `revokeObjectURL`).

Une photo à la fois. L'original n'est jamais stocké.

**Plan PDF** (Q3) : `<input type="file" accept="application/pdf">` ouvre l'app Fichiers.
1. pdf.js affiche les pages en miniatures et tu choisis la page.
2. pdf-lib extrait **cette page seule** dans un petit PDF vectoriel (`blobs.vector`).
3. pdf.js en fait un rendu 2400 px, JPEG q 0,9 (`blobs.image`), qui sert à annoter et au DOCX.

Le worker pdf.js est servi localement et précaché.

**Croquis** : fond blanc A4 2400 × 1697 px.

**Formes** (coordonnées normalisées 0–1, épaisseurs en fraction de la largeur) :

```ts
type Shape =
  | { id; kind: 'arrow';   x1; y1; x2; y2; color; width }
  | { id; kind: 'rect';    x; y; w; h; color; width }
  | { id; kind: 'ellipse'; cx; cy; rx; ry; color; width }
  | { id; kind: 'free';    points: [x, y][]; color; width }
  | { id; kind: 'zone';    points: [x, y][]; color; fill: 'hatch' | 'tint' }
  | { id; kind: 'text';    x; y; text; color; size }
  | { id; kind: 'badge';   x; y; n; color; size; photoId?: string };
interface LegendEntry { color: string; label: string; }
```

**Couleurs (Q5)** : 6 couleurs récentes + un sélecteur libre (`<input type="color">`). La première utilisation d'une couleur dans le dossier propose de la nommer, avec les catégories du mémo en suggestion. Le PDF imprime sous chaque plan la légende des seules couleurs utilisées.

**Au doigt (Q8, pas de Pencil)** :
- un doigt dessine, deux doigts déplacent et zooment (jusqu'à ×4) ;
- les formes sont saisies par glisser, avec poignées de 44 px pour les ajuster ;
- le texte se saisit au clavier dans une boîte de dialogue ;
- annuler / rétablir jusqu'à 100 étapes ;
- appui long sur une forme pour la sélectionner.

**Rendu** : une seule description des formes, avec deux moteurs de rendu derrière une interface `ShapeSink` :
- **Canvas 2D** pour l'écran, le DOCX et les photos du PDF ;
- **pdf-lib vectoriel**, dessiné par-dessus la page de plan vectorielle, pour des plans nets et légers dans le PDF.

---

## 6. Rapports PDF et DOCX

```
buildReport(project, visit, answers, photos, config) → ReportModel   (pur, testé)
                    ├─ layoutPdf(model) → PageModel[] → renderPdf() → Uint8Array   (pdf-lib)
                    └─ renderDocx(model) → Blob                                    (docx)
```

`ReportModel` est un arbre sémantique : titre de section, titre d'instance, ligne d'item, paragraphe, grille de photos, plan, liste d'actions, saut de page. Les passages révisés y portent une marque `revised`.

| Bloc | Contenu |
|---|---|
| `cover` | Logo + coordonnées du cabinet · « PROJET {nom} » + adresse · « ÉTAT ET DIAGNOSTIC DE L'EXISTANT » · dates : « 01/10/2026 – Mise à jour suite à curage le 23/10/2026 – Mise à jour … » · conditions de la visite · plan de masse · note sur les astérisques |
| `body` | Section → instance → `- Libellé : valeur. Observation.` → photos 2 colonnes, numérotées, légende → Commentaires / Préconisations / Mesures de sécurité / Mesures d'entretien |
| `conclusion` | Texte libre + plans annotés |
| `defects` | Désordres par urgence, avec renvois section et photo |
| `works` | **Récapitulatif des travaux et échéances**, agrégé depuis toutes les préconisations (Q4) |
| `lexicon` | **ANNEXE – LEXIQUE**, voir §6 bis |

**Révisions dans le rapport** :
- Une observation modifiée est comparée mot à mot à `inherited` : seul le texte ajouté ou changé passe en violet `#7030A0`, comme dans ton Word.
- `revisionHighlight` en config : `latest` (seule la dernière mise à jour) ou `all` (tout ce qui a changé depuis la visite initiale).
- Un item avec `history` affiche tous les relevés datés.

**Police (Q7)** :
- **PDF** : Maiandra GD importée une fois (Réglages → choisir `MAIAN.TTF` depuis Fichiers), stockée dans IndexedDB et intégrée en sous-ensemble dans le PDF. La police n'existe qu'en Regular : le gras est simulé (contour du texte) et l'italique aussi (inclinaison de 12°), comme le fait Word. Si la police n'est pas importée, repli sur Overlock (licence libre, bundlée).
- **DOCX** : la police est référencée par son nom, sans intégration ; Word sur ton ordinateur l'affiche.

**DOCX (Q1)** :
- Les styles reprennent ceux de ton rapport (`Corps`, `Lgende`, `Titre4`…), extraits de son `styles.xml` puis passés à la bibliothèque `docx` par `externalStyles`.
- En-tête avec le logo, pied de page avec `PAGE / NUMPAGES`.
- Grilles de photos en tableaux sans bordure ; plans en image.

```json
{
  "page": { "size": "A4", "margins": [18, 20, 18, 20] },
  "title": "ÉTAT ET DIAGNOSTIC DE L'EXISTANT",
  "font": { "family": "Maiandra GD", "fallback": "assets/fonts/Overlock-Regular.ttf", "size": 10.5 },
  "colors": { "text": "#000000", "revision": "#7030A0", "defect": "#C00000", "accent": "#1F4E79" },
  "blocks": ["cover", "body", "conclusion", "defects", "works", "lexicon"],
  "revisionHighlight": "all",
  "photos": { "columns": 2, "maxLongSide": 1200, "jpegQuality": 0.72 },
  "emptyInstance": "omit",
  "lexicon": { "file": "assets/config/lexicon.json", "mark": "every", "annex": "all" },
  "docx": { "styles": "assets/config/styles-cabinet.xml" },
  "footer": { "center": "{page} / {pages}" }
}
```

La pagination « n / N » est calculée à la génération. Ton Word affiche « 54 / 50 », car le total de pages n'y avait pas été mis à jour.

Budget : ~150 Ko par photo, soit environ 100 photos pour 15 Mo (Q6). Les plans vectoriels pèsent généralement moins de 300 Ko chacun. Un rapport se génère en quelques dizaines de secondes, avec une barre de progression : photos aplaties une par une, avec une pause entre chaque pour garder l'interface réactive.

---

## 6 bis. Lexique et astérisques

Ce qu'on observe dans le rapport d'exemple :
- l'annexe (p. 50–54) est faite de **schémas légendés groupés par thème** : Fenêtres, Charpente, Fermes traditionnelles, Types de lucarnes, Lucarne, Types de combles, Planchers / Types de planchers, Types d'escaliers ;
- un mot suivi de `*` dans le texte renvoie à une étiquette de ces schémas : abouts de pannes*, chevrons*, chéneau*, souche*, solin*, appuis*, rejingots*, larmiers*, tableaux*, liteau sablier*, panne sablière*, entrait*, retroussé*, quart tournant bas*, limon français*, contremarches*… ;
- la page de garde porte la note « * Les mots signalés d'une astérisque présentent une définition en annexe du présent rapport ».

Les astérisques sont aujourd'hui posés à la main, ce qui laisse passer des oublis : « Le chêneau » apparaît sans astérisque, puis « chéneau* » avec. L'app les pose **automatiquement à la génération** du PDF et du DOCX. Tu écris normalement sur le terrain, sans astérisque.

**Données** : `src/assets/config/lexicon.json` (texte seul, versionné, modifiable comme les modèles) :

```json
{
  "version": "1.0.0",
  "note": "* Les mots signalés d'une astérisque présentent une définition en annexe du présent rapport",
  "groups": [
    { "id": "fenetres",  "label": "Fenêtres",           "annexPages": [1] },
    { "id": "charpente", "label": "Charpente",          "annexPages": [1, 2] },
    { "id": "lucarnes",  "label": "Types de lucarnes",  "annexPages": [2, 3] },
    { "id": "planchers", "label": "Planchers",          "annexPages": [4] },
    { "id": "escaliers", "label": "Types d'escaliers",  "annexPages": [5] }
  ],
  "terms": [
    { "id": "rejingot",       "group": "fenetres",  "forms": ["rejingot", "rejingots"] },
    { "id": "chenau",         "group": "charpente", "forms": ["chéneau", "chêneau", "chéneaux", "chêneaux"] },
    { "id": "panne-sabliere", "group": "charpente", "forms": ["panne sablière", "pannes sablières"] },
    { "id": "panne",          "group": "charpente", "forms": ["panne", "pannes"] },
    { "id": "souche",         "group": "charpente", "forms": ["souche", "souches"] },
    { "id": "quart-tournant-bas", "group": "escaliers", "forms": ["quart tournant bas"] }
  ]
}
```

Le lexique initial est rempli à partir des étiquettes des schémas de l'annexe et des termes marqués dans le rapport d'exemple, soit une centaine de termes à relire avec toi.

**Règles de marquage** (`applyLexicon`, fonction pure) :
- recherche par mot entier, sans tenir compte de la casse. La casse d'origine est conservée : « Chevrons* » ;
- **la forme la plus longue l'emporte** : « panne sablière* », et non « panne* sablière » ;
- les variantes d'accent et les pluriels sont listés explicitement dans `forms`. Il n'y a pas de pluriel deviné, pour éviter les faux positifs ;
- `mark: "every"` (ton usage) met un astérisque à chaque occurrence ; `"first"` seulement à la première occurrence du rapport ;
- textes concernés : observations, valeurs, préconisations, conclusion, légendes de photos. Ne sont pas concernés : les titres, la page de garde et la synthèse des désordres (option) ;
- un mot déjà suivi de `*` n'en reçoit pas un deuxième ;
- un astérisque dans un passage révisé reste violet.

**Homonymes**. « Souche » désigne la souche de cheminée (lexique) mais aussi la souche d'arbre : « Retirer les souches » ne doit pas être marqué.
- Pendant la saisie, les termes du lexique détectés sont **soulignés en pointillé** sous la zone d'observation.
- Un appui long sur l'un d'eux propose « Ne pas marquer ici ». L'app ajoute alors un caractère invisible (U+2060) juste après le mot ; le marquage l'ignore et il est retiré à l'export. Comme ce caractère est attaché au mot, il suit les modifications du texte.

> **Depuis le lot 7f**, le lexique et l'annexe sont gérés dans l'écran Lexique de l'app (images et mots propres à l'iPad) ; `lexicon.json` ne sert plus que de point de départ. Voir §9.4, lot 7f.

**Annexe** (jusqu'au lot 7e) :
- les schémas sont des images tierces, dont certaines portent la mention « reproduction interdite ». Comme la police, ils ne sont **pas publiés sur le site** : tu exportes une fois l'annexe de ton Word en PDF et tu l'importes dans Réglages → Lexique ;
- **PDF** : les pages de l'annexe sont fusionnées en vectoriel, sous le titre « ANNEXE – LEXIQUE », avec l'en-tête logo et la pagination de l'app ;
- **DOCX** : les pages sont converties en images par pdf.js, à pleine largeur ;
- `annex: "all"` (ton usage) joint l'annexe complète. `"used"` ne garde que les pages (`annexPages`) des groupes dont un terme apparaît ;
- la note de page de garde n'est imprimée que si au moins un terme est marqué.

---

## 7. Cas limites

**Stockage** :
- `navigator.storage.persist()` est appelé au 1er lancement (supporté par iPadOS 26) et son résultat est affiché ;
- un bandeau rouge reste visible tant qu'une visite n'a jamais été exportée, avec une page « Pourquoi ? » qui explique la purge Safari ;
- une `QuotaExceededError` donne un message explicite, sans perte silencieuse ;
- si la base ne s'ouvre pas, un écran d'erreur dédié s'affiche.

Ordre de grandeur : 120 photos ≈ 60 Mo par dossier.

**Saisie** :
- l'observation est écrite 300 ms après la dernière frappe, et immédiatement sur `visibilitychange` / `pagehide` ;
- *(Lot 1)* chaque modification en attente est d'abord notée de façon synchrone dans un **journal `localStorage`** (quelques octets), effacé dès que l'écriture dans IndexedDB a réussi, et rejoué à la réouverture. Les données restent dans IndexedDB : le journal protège seulement les frappes des 300 dernières millisecondes si Safari est tué. Un test E2E vérifie ce cas ;
- la position (instance + défilement) est restaurée ;
- les textes longs restent fluides ;
- supprimer une instance demande une confirmation avec le nombre de photos ;
- une visite précédente est en lecture seule et ne peut pas être modifiée par erreur.

**Révisions** :
- une mise à jour d'une mise à jour (n ≥ 2) fonctionne ;
- une instance ajoutée en mise à jour (nouvelle pièce visitée après curage) apparaît entièrement en violet ;
- une instance supprimée en mise à jour disparaît du rapport de cette révision uniquement ;
- annuler une modification retire le violet.

**Plans PDF** :
- un PDF protégé ou corrompu donne un message clair ;
- un très grand format (A0) est rendu à 2400 px maximum, sous la limite des canvas iPad (≈ 16,7 Mpx) ;
- pour un PDF de plusieurs pages, l'app demande laquelle importer.

**Mémoire** : jamais plus d'un canvas pleine taille ouvert à la fois. pdf.js est détruit après chaque import (`destroy()`).

**Rapport (choix de réalisation, Lot 3)** :
- **Plans dans le PDF** : la page vectorielle du plan est posée telle quelle. Les annotations sont posées par-dessus en calque PNG transparent, plutôt qu'en tracés vectoriels pdf-lib : le rendu reste identique à l'écran, avec un seul moteur de dessin.
- **Annexe** : aucun titre n'est ajouté, puisque la première page de l'annexe importée porte déjà « ANNEXE – LEXIQUE ». L'app ajoute le logo et la pagination sur ces pages.
- **Renvoi des photos** : « (État des tuiles) » sous la légende. La flèche « → » est absente de la police de repli.

**Mises à jour et sauvegarde (choix de réalisation, Lot 4)** :
- Chaque réponse d'une mise à jour garde deux états de référence :
  - `inherited`, l'état de la visite précédente, pour l'annulation et le mode `latest` ;
  - `baseline`, l'état de fin de visite initiale, pour le mode `all`.
- Le violet du rapport vient d'un diff mot à mot avec l'état de référence. Le texte supprimé n'apparaît pas.
- Archive `.diag.zip` (fflate) : `manifest.json` (format, version), `data.json` (dossier, visites, réponses, photos) et les binaires tels quels, sans recompression.
  - Restaurer un dossier déjà présent : « remplacer » ou « copie », avec de nouveaux identifiants et une référence suffixée « (copie) ».
- Exporter une visite en cours la marque sauvegardée sans la figer ; une visite clôturée passe « exportée ».
- « Prête hors ligne ✓ » s'affiche quand les fichiers essentiels sont présents dans le cache du service worker. Celui-ci les télécharge en tâche de fond après la première ouverture.

**Binaires en navigation privée** *(constaté au Lot 2)* : WebKit refuse d'enregistrer des `Blob` dans IndexedDB dans une session éphémère (navigation privée de Safari, contextes de test). L'app le détecte une fois par session ; dans ce cas, elle stocke le même binaire en `ArrayBuffer` (jamais en base64) et le relit en `Blob`. En usage normal, les images restent des `Blob`.

**Service worker / GitHub Pages** :
- `ng build --base-href /<repo>/` ;
- `404.html` = `index.html` ;
- une nouvelle version déclenche un bandeau, et l'app ne se recharge que sur action de l'utilisateur.

**Rapport** :
- une observation trop longue est coupée sur plusieurs pages ;
- une photo n'est jamais séparée de sa légende ;
- une instance vide est omise ;
- sans désordre, le bloc affiche « Aucun désordre relevé » ;
- si Maiandra n'est pas importée, un avertissement s'affiche et Overlock est utilisée.

**Lexique** :
- une annexe non importée affiche un avertissement : le rapport est généré sans annexe et sans astérisques, et la note de couverture est omise ;
- un terme collé à de la ponctuation (« chevrons*, » ou « (solin*) ») est bien marqué ;
- les apostrophes droites et typographiques sont équivalentes (« l'entrait* », « l’entrait* ») ;
- un terme inclus dans un autre mot n'est pas marqué (« panne » dans « dépanner ») ;
- le caractère d'exclusion n'apparaît jamais dans les fichiers exportés.

---

## 8. Plan de tests (écrits avant le code)

| Domaine | Lot | Exemples |
|---|---|---|
| Repository Dexie | 1 | création dossier + snapshot ; visite ; instances (ajout/duplication/suppression en cascade) ; upsert réponse ; progression ; suppression dossier atomique |
| Moteur de modèle | 1 | validation (ids dupliqués, optionSet inconnu) ; résolution optionSets ; sectionFooter injecté ; `actions` et `measures` ; désordre manuel |
| Compression image | 2 | 4000×3000 → 1600×1200 ; portrait ; pas d'agrandissement ; JPEG ; ressources libérées |
| Import plan PDF | 2 | extraction d'une page en PDF autonome ; rendu 2400 px ; PDF multi-pages |
| Annotations | 2 | pixels attendus par forme (Canvas) ; mêmes formes en opérateurs PDF (pdf-lib) ; annuler/rétablir |
| `buildReport` | 3 | ordre des blocs ; structure section/instance/item ; récap travaux par échéance ; diff mot à mot → segments `revised` ; historique des témoins |
| `applyLexicon` | 3 | mot entier ; casse conservée ; forme la plus longue ; variantes d'accent ; ponctuation ; apostrophes ; `every` / `first` ; pas de double `*` ; exclusion U+2060 ; segments violets conservés |
| PDF | 3 | rechargeable ; pagination « n / N » ; police importée vs repli ; plan vectoriel ; annexe lexique fusionnée (`all` / `used`) ; note de couverture conditionnelle ; 100 photos < 15 Mo |
| DOCX | 3 | archive valide ; `document.xml` contient titres, texte violet, images ; styles appliqués |
| Révisions | 4 | copie avec `inherited` ; copie à l'écriture des photos ; lecture seule des anciennes visites ; MAJ de MAJ |
| E2E WebKit | 1→4 | mode avion de bout en bout ; fermeture en pleine saisie puis réouverture |

---

## 9. Lots

| Lot | Contenu | Démo de validation |
|---|---|---|
| 1 | Squelette Angular 20 + PWA (GitHub Pages) + Dexie (modèle complet, révisions comprises) · dossiers et visites · moteur de formulaire (répétables, optionSets, observations, mesures, actions, désordres manuels) · synthèse / clôture · 2 modèles | Remplir Couverture pour 2 bâtiments en mode avion, tuer Safari, retrouver l'état |
| 2 | Photos par item · plans PDF · croquis · annotation au doigt · légende nommée · conclusion | Plan de couverture PDF annoté avec repères photos |
| 3 | `buildReport` + PDF + DOCX · lexique (astérisques automatiques, soulignement à la saisie, annexe) · Réglages cabinet (logo, coordonnées) · import de la police et de l'annexe | PDF et DOCX façon rapport d'exemple en mode avion, astérisques et annexe compris |
| 4 | Mises à jour successives (diff violet, historique des témoins) · sauvegarde / restauration `.diag.zip` · finitions | 2 mises à jour sur un dossier, puis restauration sur un iPad vierge |

| 5a | Retours terrain : légende lisible, vignettes annotées, plan importé en image, pivoter / recadrer un plan non annoté, trait droit, pastilles A-B-C, tampons, dupliquer, définitions des urgences | Plan pivoté, recadré et annoté avec les nouveaux outils |
| 5b | Repère « À sonder » · liste des sondages · numéros des photos dans l'ordre du rapport | Item « à sonder » retrouvé dans la mise à jour, puis levé ; numéros recalculés après déplacement d'une fiche |
| 5c | Plusieurs observations par item · localisation des photos sur le plan de référence de la fiche | Item à deux observations (désordre sur la seconde) ; photo d'une pièce située sur le plan de son niveau |

| 6a | Refonte UX 3DE — socle : polices et icônes embarquées, jetons et classes du design system, 4 couleurs d'urgence, accueil, fiche dossier, rapport, réglages | Accueil, dossier et rapport aux couleurs 3DE en mode avion ; plus aucun emoji ; fiche de saisie inchangée mais habillée |
| 6b | Refonte UX 3DE — visite en liste + détail : barre unique, plan de visite, liste des questions, une question à la fois, barre d'actions, portrait | Fiche Couverture saisie entièrement en paysage puis en portrait, en mode avion, sans perte de fonction |
| 6c | Refonte UX 3DE — annotateur, « Situer » en deux étapes, synthèse en liste + détail, plans, photos, conclusion | Photo annotée avec la nouvelle barre d'outils ; photo située sur le plan ; « Voir » de la synthèse ouvre la question |

| 7a | Retours utilisateurs de décembre 2026, ajustements rapides du rapport : légende des seules couleurs « de sens », récapitulatif des sondages déplacé, observations sans retrait, espace avant les sous-chapitres, reportage photographique retiré, synthèse des désordres sans n° de photos, encadré « Légende » en tête, deux logos, libellé façade | Rapport PDF et Word d'un dossier réel : deux logos, encadré « Légende » sur la page de garde, sondages entre désordres et travaux ; plan avec pastilles rouges sans ligne de légende rouge |
| 7b | Photos sous leur paragraphe, plans et vues d'ensemble en tête de fiche, synthèse de fiche en dernier, fenêtre de légende à chaque prise de vue, sommaire avec liste des plans | Rapport PDF et Word : sommaire paginé, photos sous leur paragraphe ; photo prise avec sa légende saisie |
| 7c | Modèle 1.2.0 : préambule et documents sur l'année de construction dans les Conditions de visite, dates de visite supplémentaires, mise à la terre avec seuils, caméra thermique fusionnée avec les relevés de température · reprise automatique des dossiers en cours | Dossier en cours repris au démarrage ; impédance de 100 Ω signalée « supérieure au seuil » à la saisie et dans le rapport |
| 7d | Modèle 1.3.0 : bibliothèque « Plans et photos de référence » non imprimée, plans de repérage copiés dans chaque fiche (zoom et recadrage), « Situer » sur un plan de la fiche, pastille petite · reprise proposée des dossiers en cours | Plan de niveau copié dans une pièce, recadré sur la pièce, photo située dessus ; rapport sans la bibliothèque |
| 7e | Préconisations rattachées aux désordres de la fiche, synthèse des désordres en tableau A3 paysage (PDF et Word, 6 colonnes), sondages avant désordres dans l'écran Synthèse | Fiche avec deux désordres, dont un à deux préconisations : tableau A3 paysage à cellules fusionnées dans le PDF et dans Word, sondages de nouveau en A4 |
| 7f | Écran Lexique : images de l'annexe consultées, ajoutées, remplacées, rognées ; mots et variantes associés à chaque image · reprise de l'annexe PDF en images · annexe du rapport en images pleine page | Mot nouveau associé à une image : astérisque dans le rapport et image agrandie en annexe, dans le PDF et dans Word |

### 9.1 Lot 5b — détail

**Repère « À sonder »** (réponse du 07/11/2026 : « simple repère sur l'observation »)
- `Answer.probe?: true` ; `AnswerPatch.probe?: boolean` (`false` retire le repère). Cumulable avec un désordre.
- Bouton « 🔍 À sonder » à côté de « ⚠ Désordre », sur les items qui ont une observation (pas sur les rubriques
  de synthèse). Pastille « À sonder » dans l'en-tête de l'item.
- Mise à jour : le repère est repris avec la réponse, et aussi gardé dans `inherited.probe`.
  Une fois retiré, l'item affiche « Était à sonder » ; « Annuler la modification » le rétablit.
- Filtre « À sonder seulement » sur chaque fiche, dès qu'un item de la fiche porte ou portait le repère.
- Synthèse de la visite : carte « Sondages à réaliser », avec un lien vers chaque item. En mise à jour,
  les repères levés y restent, marqués « Levé ».
- Rapport :
  - « — À sonder » après la ligne de l'item ;
  - bloc `probes` (« SONDAGES À RÉALISER », après le récapitulatif des travaux) qui liste
    « Fiche — Item : observation (photos n) » ;
  - le bloc est omis s'il n'y a aucun repère.

**Numéros des photos dans l'ordre du rapport** (réponse du 07/11/2026 : les numéros peuvent changer à l'écran)
- Le numéro affiché n'est plus le numéro de création (`Photo.number`, gardé comme ordre de secours) :
  il est calculé par `photoNumbers()` (pur, `core/report/photo-numbers.ts`), dans l'ordre où les images apparaissent dans le rapport.
  1. Page de garde : plan de masse.
  2. Corps : sections du modèle, fiches dans leur ordre ; dans chaque fiche, les photos des items, puis les plans et croquis.
  3. Reportage général, puis plans de la conclusion.
  4. Les images non imprimées viennent ensuite, par numéro de création.
- Une suite par nature : Photo 1…n, Plan 1…m, Croquis 1…k.
- `buildReport` numérote avec cette même fonction. Le test vérifie que les numéros se suivent dans l'ordre des blocs.
- Les pastilles reliées à une photo (`BadgeShape.photoId`) affichent son numéro courant à l'écran, sur les vignettes et dans le rapport.
  `withPhotoNumbers(shapes, numbers)` les réécrit avant le dessin.
- Déplacer une fiche, ajouter ou supprimer une photo renumérote aussitôt.

### 9.2 Lot 5c — détail

**Plusieurs observations par item** (réponse du 07/11/2026 : les photos restent rattachées à l'item)
- L'observation existante (`observation`, `defect`, `probe`) reste la première.
  Les suivantes vont dans `Answer.extra: { id, text, defect?, probe? }[]`. `observationsOf(answer)` renvoie la liste complète.
  - Aucune conversion n'est nécessaire : les dossiers, sauvegardes et mises à jour existants restent valables tels quels.
  - C'est la « migration automatique » prévue, sans réécriture de la base.
- `AnswerPatch.extra` remplace la liste entière ; un tableau vide la retire.
- Mises à jour :
  - `inherited.extra` et `baseline.extra` gardent l'état de référence ;
  - le diff violet compare chaque observation à celle de même `id` ;
  - « Annuler la modification » restaure la liste.
- Écran : chaque observation a son champ, son « 🔍 À sonder », son « ⚠ Désordre » et, à partir de la deuxième, « Retirer ».
  - « + Observation » en ajoute une.
  - Les phrases types vont dans l'observation qui a eu le focus en dernier.
- Rapport :
  - la première observation reste sur la ligne de l'item ;
  - chaque suivante forme un paragraphe en retrait, avec ses propres repères ;
  - synthèse des désordres et sondages : une entrée par observation.

**Plan de référence et localisation des photos**
- Modèle : `Section.referencePlan = { items: string[], choose?: boolean }`. Ce sont les items plan candidats, par ordre de préférence.
  Les plans de la fiche elle-même passent en premier, puis ceux des autres fiches (ex. « Plans des niveaux » des généralités).
  `choose: true` (pièces) : s'il y a plusieurs candidats, le plan se choisit sur la fiche ; il n'y a pas de choix par défaut.
- Un dossier créé avec un modèle sans `referencePlan` prend la configuration du modèle livré de même `templateId`.
- Choix enregistré dans `SectionInstance.referencePlanId`. Sélecteur « Plan de référence » en tête de fiche dès qu'il y a plus d'un candidat.
- Situer une photo (bouton « 📍 Situer » de l'item pour la dernière photo non située, ou « 📍 Situer sur le plan » dans l'annotateur) :
  1. le plan s'ouvre en mode localisation ;
  2. toucher l'endroit de la prise de vue pose la pastille ;
  3. glisser donne la direction (`BadgeShape.dir`, angle en radians dans le repère de l'image) ;
  4. au relâcher, la pastille reliée à la photo (`photoId`, numéro courant) remplace une localisation précédente, et l'on revient à l'item.
- Vignette d'une photo située : repère 📍.
- Rendu : pastille et flèche de direction de la couleur choisie, à l'écran, sur les vignettes et dans le rapport.

### 9.3 Lot 6 — refonte UX aux couleurs de 3DE

Source : livrable Claude Design du 17/11/2026 (dossier `UX/` hors dépôt), direction D « Atelier ».
- `diag-bati-3de-ds/` : design system, avec `styles.scss`, polices, sprite d'icônes et monogrammes.
- `diag-bati-3de-ecrans.html` : les écrans refondus.

Principes communs aux trois lots :
- **Aucune fonction retirée.** Le modèle de données, les modèles de fiches et le rapport ne changent pas.
- **Le rouge est réservé aux désordres.** Une réponse choisie est toujours vert foncé, même « Mauvais » (`.choice.warn` n'est plus rouge).
  Une action destructive (`.btn-danger`) est anthracite.
- **Quatre urgences distinctes**, chacune avec sa couleur, une jauge à 4 barres et un libellé, jamais par la couleur seule :
  - Immédiat `#a4000f` ;
  - Court terme `#8a3200` ;
  - Moyen terme `#6b4e00` ;
  - À surveiller `#3b434a`.
- **États métier :**
  - À sonder : `#1b4a85` ;
  - Modifié : `#7030a0`, inchangé ;
  - Enregistré : `.save-state`, toujours visible.
- **Contraste et tactile.** Texte ≥ 17 px, AA au minimum (AAA pour le texte courant), cibles ≥ 48 px et 56 px dans la barre d'actions.
  Un bouton désactivé reste lisible, sans opacité.
- **Hors ligne :**
  - Raleway (500–700) et Open Sans (400–700), en `.woff2` latin (OFL), sont livrées dans `public/fonts/` ;
  - URL relatives, à cause de la base `/diag-bati/`.

#### Lot 6a — socle visuel et pages hors visite

- **Styles.** `src/styles.scss` est remplacé par celui du design system.
  - Les noms de jetons et de classes existants sont conservés, avec de nouvelles valeurs. Les styles de composants qui les utilisent suivent donc sans modification.
  - Les rouges, bleus et emoji codés en dur dans les composants sont repris un à un.
- **Icônes.**
  - Composant `<app-icon name="camera" />`, qui dessine le tracé SVG en ligne, sans `<use href="#…">`. Raison : avec `<base href="/diag-bati/">`, Safari résout mal les références `#id`.
  - Les 52 icônes du sprite sont reprises dans `shared/ui/icons.ts`. Un test vérifie que chaque nom utilisé existe.
  - Plus aucun emoji d'interface : 📷 🖼 📍 🔍 ⚠ ☝ ✕ ⇪ ⇩ ⚙ deviennent des icônes. Un bouton qui n'a qu'une icône porte un `aria-label`.
- **Urgences.** Composant `<app-urgency [level] [solid]>`, avec la pastille `.urg--1…4` et sa jauge.
  Il est utilisé dans la fiche (badge de désordre, choix de l'urgence) et dans la synthèse.
- **Logo** (décision du 17/11/2026 : publié dans le dépôt).
  - Le monogramme 3DE (blanc, et anthracite) et le logo complet blanc sont livrés dans `public/brand/`.
  - C'est une exception à la règle « logo jamais dans le dépôt » : le logo du rapport reste importé dans les Réglages.
- **Barre d'app** (`.appbar`, anthracite) :
  - contenu : monogramme 3DE, « Diag bâti », Réglages ;
  - en visite, elle reste au-dessus de la barre de visite jusqu'au lot 6b, qui fusionne les deux.
- **Accessibilité des libellés** : les noms accessibles ne contiennent plus de symbole (« À sonder », « Situer la photo 1 », « Générer le PDF », « Fiches »).
- **Accueil :**
  - onglets `.tabs` ;
  - chaque dossier est une carte avec :
    - avancement (réponses / total, jauge) ;
    - désordres par urgence et nombre d'items à sonder ;
    - état d'export et date de dernière modification ;
    - actions « Reprendre la visite » (dernière visite), « Dossier » et « Exporter » ;
  - barre d'état en bas : « Prête hors ligne », stockage, avertissement de stockage non persistant ;
  - les chiffres de chaque carte viennent de `visitOverview(template, visit, answers)`, une fonction pure. Elle renvoie :
    - les réponses et le total ;
    - les désordres par urgence ;
    - les sondages en attente ;
    - les items modifiés dans la mise à jour.
  - « Supprimer » reste sur la carte, en bouton icône discret.
- **Fiche dossier** sur deux colonnes :
  - à gauche, les visites et leurs actions ;
  - à droite, les informations du projet regroupées en cartes Projet / Bâtiment / Client ;
  - « Nouvelle mise à jour » désactivée garde son explication juste en dessous.
- **Rapport.** Les contrôles avant génération forment une liste d'état (`.check-list`), avec un lien « Réglages » sur chaque point en avertissement. Les deux boutons de génération sont grands.
- **Réglages, nouveau dossier, boîtes de dialogue :** mêmes cartes, mêmes titres en capitales (`.section-title`), et dialogue `.dialog`.
- **Fiche de saisie, annotateur, synthèse :** seulement habillés (nouveaux jetons, icônes, urgences). Leur structure change aux lots 6b et 6c.

#### Lot 6b — visite en liste + détail

- **Barre de visite unique** (`.appbar`), qui remplace l'en-tête de l'app et la barre de visite. Elle contient :
  - le monogramme ;
  - le **sélecteur de fiche** (« Couverture · Bâtiment 1 », avec le compteur 5/19), qui ouvre le plan de visite ;
  - le projet et la visite ;
  - les outils Plans, Photos, Conclusion, Synthèse, Rapport ;
  - l'état d'enregistrement ;
  - un menu « … » : Réglages, Dossier, Renommer / Dupliquer / Supprimer la fiche.
- **Plan de visite** (remplace le menu latéral), en surimpression.
  - Il est organisé en trois colonnes :
    - les fiches uniques ;
    - les fiches répétables, avec « + Bâtiment » sur l'en-tête de section ;
    - les outils, sur fond anthracite.
  - Chaque fiche a un anneau de progression, un compteur et le nombre de désordres.
  - Les filtres « Modifiés seulement » et « À sonder seulement » y figurent.
- **Liste des questions** (colonne de 400 px).
  - Chaque ligne affiche :
    - la question ;
    - la réponse résumée (« Mauvais · 2 observations ») ou « Non renseigné » ;
    - les compteurs de désordres et de sondages ;
    - jusqu'à 3 vignettes ;
    - le repère violet si l'item est modifié ;
    - l'astérisque si l'item est obligatoire.
  - Les rubriques (`heading`) deviennent des intertitres de la liste.
  - En pied de liste :
    - **Synthèse de la fiche**, qui regroupe les rubriques de pied (commentaires, préconisations, sécurité, entretien) dans un même panneau ;
    - fiche précédente / suivante.
  - Avec un filtre actif, la tête de liste l'indique (« Modifiés · 3 sur 19 ») et propose « Tout ».
- **Panneau de détail** : une question à la fois.
  - En-tête : « Question 5 sur 19 », le titre, l'aide (ⓘ), et les flèches question précédente / suivante.
  - Puis la réponse en grands choix (`.choice-lg`, 56 px).
  - Puis les photos, numérotées avec les repères « annotée » et « située ». Toucher une vignette la sélectionne ; la toucher à nouveau l'ouvre.
  - Puis les observations (`.obs`).
    - Chacune montre ses repères (urgence, À sonder) et ses termes du lexique, qu'un toucher marque ou démarque.
    - Une observation est toujours sélectionnée (la première par défaut, ou celle qui a le focus).
    - Les phrases types s'affichent en puces `.chip-suggest` sous l'observation sélectionnée.
    - « Retirer » apparaît dans l'en-tête d'une observation sélectionnée à partir de la deuxième.
  - Dans une mise à jour :
    - bandeau violet « Modifié », avec « Voir / Masquer l'original » et « Annuler la modification » ;
    - la réponse d'origine est cerclée en pointillé violet (`.was-chosen`).
- **Barre d'actions**, en bas du panneau, sous le pouce. Elle agit sur l'observation sélectionnée :
  - Photo (appareil) et photothèque ;
  - Désordre, ou l'urgence en cours : le choix de l'urgence (`.urg-picker`) s'ouvre en surimpression au-dessus du bouton, avec les définitions et « Retirer » ;
  - À sonder ;
  - + Observation ;
  - « Situer photo n », actif quand une vignette est sélectionnée, sinon sur la dernière photo non située.

  Une action sans objet est désactivée et reste lisible.
- **Adresse de la question.** La question ouverte est dans l'adresse (`?q=<itemId>`).
  Le retour de « Situer », les liens de la synthèse et le rechargement rouvrent la même question.
- **Plan de référence de la fiche :** son sélecteur est en tête de la liste quand il faut choisir, et dans le menu « … » sinon.
- **Portrait** (`@media (orientation: portrait)`) :
  - le panneau prend toute la largeur ;
  - « Questions 5/19 » ouvre la liste en tiroir ;
  - la question précédente / suivante devient de grands boutons nommés, en bas de l'écran ;
  - les outils passent par « … » et par le plan de visite ;
  - dans une fiche, le nom du projet quitte la barre : il figure sous « Dossier » dans le menu « … ».
- **Conditions de visite et Conclusion :** ces pages restent des formulaires d'une page, dans la nouvelle barre.
- **Tests E2E :**
  - nouvelle aide `openItem(page, itemId)` ;
  - les scénarios existants sont réécrits sans changer ce qu'ils vérifient ;
  - test portrait (tiroir des questions, choix de l'urgence).

#### Lot 6c — annotateur, synthèse, médias

- **Annotateur** (toujours sombre) :
  - outils libellés et groupés par famille (sélection · tracés · formes · libre / hachures / texte · pastille / tampon) ;
  - outil actif en vert clair 3DE ;
  - Annuler / Rétablir à droite ;
  - couleurs en 48 px, avec la légende nommée à côté (« Rouge = Désordres ») ;
  - zone de réglages de l'outil actif (`.tool-ctx`) ;
  - zoom en surimpression ;
  - état d'enregistrement visible ;
  - « Supprimer » dans « … ».
- **« Situer »** : bandeau vert foncé en deux étapes numérotées (toucher l'endroit, puis glisser).
  - La vignette de la photo à situer reste visible, et le cône de vue se dessine en direct.
  - Le geste ne change pas, et l'emplacement est enregistré au lever du doigt.
  - Changement par rapport au lot 5c : au lieu de revenir aussitôt à la question, le bandeau propose « Recommencer » et « Terminé ».
- **Synthèse et clôture** en liste + détail :
  - à gauche, les rubriques avec leur compte : Désordres, Sondages, Sécurité, Travaux, Réponses obligatoires ;
  - à droite, le détail, avec les désordres groupés par urgence ;
  - chaque ligne a un lien « Voir » vers sa question ;
  - « Clôturer la visite » est en bas à gauche, avec son effet expliqué.
- **Plans et croquis, Photos, Conclusion :** cartes, bandes de vignettes `.thumbs` et barre de visite communes.

```
src/app/
  core/db/            dexie.ts, project.repository.ts, revision.service.ts
  core/templates/     loader, validator, option-sets
  features/projects/  accueil, nouveau dossier, fiche dossier
  features/checklist/ dynamic-form, renderers/*, instances, synthese
  features/photos/    capture, image-compress, gallery, plans (pdfjs), annotator/ (shapes, canvas-sink, pdf-sink)
  features/report/    build-report.ts (pur), layout-pdf.ts, render-pdf.ts, render-docx.ts, text-diff.ts, lexicon.ts (pur)
  features/settings/
  shared/ui/
src/assets/templates/ index.json, diagnostic-bati-ancien.json, preparation-visite.json, schema
src/assets/config/    report.config.json, lexicon.json, styles-cabinet.xml
src/assets/fonts/     Overlock-*.ttf (OFL)
                      (police Maiandra, logo, annexe lexique : importés dans l'app, jamais dans le dépôt)
```

### 9.4 Lot 7 — retours utilisateurs de décembre 2026

Source : 27 remarques manuscrites, analysées puis validées une à une par les utilisateurs (`docs/RETOURS-UTILISATEURS-2026-12.md`, §5 et §6). Six lots, de 7a à 7f.

#### Lot 7a — ajustements rapides du rapport

Remarques 5, 24, 21, 18, 17, 19, 20, 14, 12 et 23. Elles s'appliquent à tous les dossiers dès qu'un rapport est régénéré, sauf la 23, qui passe par le modèle.

- **Légende des couleurs (5, 24) :**
  - seules les formes « de sens » comptent : flèche, trait, rectangle, ellipse, trait libre, zone ;
  - les pastilles (repérage des photos compris), tampons et textes n'y entrent jamais ;
  - même règle pour la légende du rapport (plans) et la légende en surimpression de l'annotateur ;
  - l'annotateur ne propose de nommer une couleur qu'au premier tracé « de sens » (`legendColors()`, `isLegendShape()` dans `core/annotation/shapes.ts`).
- **Récapitulatif des sondages (21) :**
  - titre « RÉCAPITULATIF DES SONDAGES À RÉALISER » ;
  - ordre des blocs : `cover, body, conclusion, defects, probes, works, lexicon` ;
  - les sondages suivent la synthèse des désordres sans saut de page.
- **Observations 2…n (18) :** à la ligne, sans retrait.
- **Sous-chapitres (17) :** une ligne d'espace supplémentaire avant chaque titre d'instance (niveau 2), dans le PDF et dans le Word.
- **Reportage photographique (19) :** section supprimée. Les images rattachées à aucune question ne s'impriment plus.
- **Synthèse des désordres (20) :** plus de « (photos n, m) ». Le récapitulatif des sondages les garde.
- **Encadré « Légende » (14) :**
  - nouveau bloc `box`, placé en fin de page de garde ;
  - il contient les quatre urgences et leur définition, une par ligne ;
  - il contient aussi la note sur l'astérisque, si des mots du lexique sont marqués ;
  - la ligne grise des définitions disparaît des récapitulatifs, et l'ancienne note isolée de la page de garde aussi ;
  - PDF : cadre fin ; Word : tableau d'une cellule bordée.
- **Deux logos (12) :**
  - Réglages : « Logo de la page de garde » (`logo`) et « Logo des autres pages » (`logoSmall`, imprimé plus petit) ;
  - PDF : le premier en tête de la page 1, le second en tête des pages suivantes et de l'annexe ;
  - Word : en-tête de première page distinct (`titlePage`) ;
  - un logo absent n'est pas remplacé par l'autre ;
  - la page Rapport signale chaque logo manquant, avec un lien vers Réglages ;
  - les deux logos font partie de la sauvegarde.
- **Libellé (23) :**
  - « Nature et état de la maçonnerie — pierres » devient « Nature et état de la façade » ;
  - le modèle passe en 1.1.1 ;
  - les dossiers existants recevront le libellé avec la reprise automatique du lot 7c.

Tests écrits avant le code :
- unitaires :
  - `shapes.spec` : `legendColors` ;
  - `build-report.spec` : légende sans pastille, ordre, titre, retrait, reportage, n° de photos, encadré ;
  - `layout-pdf.spec` : logos par page, espace avant le niveau 2, cadre ;
- E2E `lot7a.spec` :
  - deux logos importés puis signalés sur la page Rapport ;
  - Word : ordre et titres, encadré, aucun reportage ;
  - annotateur : une pastille d'une couleur nouvelle ne demande pas de nom.

#### Lot 7b — photos à leur place, légende à la prise de vue, sommaire

Remarques 1, 15, 16, 27 et 13. Les remarques 1, 15, 16 et 13 s'appliquent à tous les dossiers dès qu'un rapport est régénéré. La remarque 27 concerne les photos prises à partir de cette version.

- **Photos sous leur paragraphe (1) :**
  - dans une fiche, les photos d'une question s'impriment juste après son paragraphe et ses observations 2…n ;
  - une question sans texte mais avec des photos les imprime à sa place, sous le titre qui la précède ;
  - la légende d'une image est sa légende saisie, sinon le libellé de la question (« Photo 3 — État des tuiles ») ;
  - la ligne « (libellé de la question) » sous chaque photo disparaît (champ `ref` retiré).
- **Plans et vues d'ensemble en tête (16) :**
  - en tête de chaque fiche, avant tout sous-titre : d'abord les plans et croquis de la fiche, quelle que soit la question ;
  - puis les photos des questions de type « photo » (vues d'ensemble), en grille ;
  - les numéros suivent ce nouvel ordre (`reportPhotoOrder` : plans, vues d'ensemble, puis photos question par question) ;
  - les images rattachées à aucune question ne prennent plus de numéro avant la conclusion (elles ne s'impriment plus depuis le lot 7a).
- **Synthèse de la fiche en dernier (15) :** les rubriques de synthèse (commentaires, préconisations) restent après toutes les photos de la fiche.
- **Légende à chaque prise de vue (27) :**
  - après chaque photo prise ou choisie dans la photothèque, une fenêtre « Légende de la photo n » s'ouvre, une par photo ;
  - le champ est prérempli avec le libellé de la question (vide pour une photo de la page Photos, « Conclusion » pour la conclusion) ;
  - la première frappe efface le texte prérempli (option `replaceOnType` de `DialogService.prompt`) ;
  - « Valider » enregistre la légende si elle diffère du texte prérempli ; « Garder le libellé » ferme sans rien enregistrer : le rapport imprime alors le libellé de la question ;
  - les plans, PDF et croquis ne sont pas concernés.
- **Sommaire (13) :**
  - nouveau bloc `toc` après la page de garde, sur sa propre page, titré « SOMMAIRE » ;
  - une ligne par chapitre (niveau 1) et par sous-chapitre (niveau 2, en retrait), avec son numéro de page ;
  - puis « LISTE DES PLANS » : une ligne par plan (« Plan n — légende »), plan de masse de la page de garde compris ;
  - puis l'annexe lexique, si elle est imprimée ;
  - PDF : points de conduite et numéro aligné à droite, numéros calculés à la mise en page, pages de l'annexe comprises (`annexPageCount`) ;
  - Word : signets sur les titres et les plans, renvois de page (`PAGEREF`) avec tabulation à points ; Word propose de mettre les champs à jour à l'ouverture (`updateFields`).

Tests écrits avant le code :
- unitaires :
  - `photo-numbers.spec` : plans puis vues d'ensemble puis photos question par question, images libres en fin ;
  - `build-report.spec` : photos après leur paragraphe, légende par défaut, plans en tête, synthèse en dernier, entrées du sommaire ;
  - `layout-pdf.spec` : sommaire avec numéros de page justes, annexe comprise ;
  - `render-docx.spec` : signets et renvois de page, plus de ligne « (libellé) » ;
- E2E `lot7b.spec` :
  - photo prise : fenêtre de légende préremplie, effacée à la frappe, légende enregistrée ;
  - Word : sommaire et liste des plans, photo sous son paragraphe, plan en tête de fiche.

#### Lot 7c — fiches, modèle 1.2.0, reprise des dossiers en cours

Remarques 2, 6, 25, 26 et 7, et décision G. Le modèle « Diagnostic du bâti ancien » passe en **1.2.0**.

- **Préambule (2) :**
  - « Préambule, remarques générales » quitte la fiche Généralités ;
  - il devient un champ des Conditions de visite (`preambule`, plusieurs lignes), après le temps ;
  - le rapport l'imprime sur la page de garde, après la date et la météo, un paragraphe par bloc de texte.
- **Documents sur l'année de construction (7) :**
  - nouveau champ photo des Conditions de visite (`documents-construction`), juste après le préambule ;
  - il accepte des photos (appareil, photothèque) et des PDF (une page importée par PDF) ;
  - le rapport les imprime après le préambule : photos en grille, PDF en pleine largeur ;
  - les légendes suivent la règle du lot 7b (légende saisie, sinon le libellé du champ).
- **Dates de visite (6) :**
  - la première date garde ses champs (date, température et hygrométrie extérieures), complétés par la température et l'hygrométrie intérieures ;
  - un tableau « Dates de visite supplémentaires » ajoute des lignes : date, T° et HR extérieures, T° et HR intérieures (`measures` avec `pointType: "date"`) ;
  - ces relevés ne sont pas demandés pour les mises à jour : les champs marqués `firstVisitOnly` sont masqués quand la révision est supérieure à 0 ;
  - page de garde : une ligne par date supplémentaire (« Visite du 18/09/2026 : … »).
- **Mise à la terre (25) :**
  - Intérieur général, Électricité et plomberie : « Terre détectée » (oui / non) et « Impédance de boucle de terre mesurée » (relevés libres : emplacement et valeur en Ω) ;
  - seuils à plusieurs niveaux, décrits dans le modèle (`bands`, `whenFalse`) :
    - moins de 95 Ω : contrôle indicatif favorable ;
    - de 95 à moins de 100 Ω : proche du seuil, à confirmer ;
    - 100 Ω et plus : supérieure au seuil de référence ;
    - terre non détectée : anomalie apparente de raccordement à la terre ;
  - le message s'affiche à la saisie, à côté de chaque relevé, et s'imprime dans le rapport entre parenthèses.
- **Caméra thermique (26) :**
  - « Résultat caméra thermique » est retiré de la rubrique Fenêtres ;
  - une seule question « Caméra thermique et relevés de température (périphérie des fenêtres, angles, pieds de plancher) », relevés et observation, juste avant « Autres » (identifiant `pie-temperatures` conservé).
- **Reprise automatique (G) :**
  - au démarrage, et après une restauration, chaque dossier **non clôturé** (dernière visite en cours) dont le modèle est antérieur au modèle livré passe à la nouvelle version ;
  - les dossiers clôturés gardent leur modèle ;
  - la reprise est une fonction pure (`core/templates/migrations.ts`), appliquée en une transaction, sur toutes les visites du dossier :
    - le texte du préambule (valeur et observation) passe dans le champ `preambule` de la visite ; les photos qui y étaient jointes passent dans les documents ;
    - le résultat caméra thermique passe en tête de l'observation de la question fusionnée, avec ses repères (désordre, à sonder) et ses photos ; idem pour l'état repris et l'état initial des mises à jour ;
    - le modèle du dossier est remplacé par le modèle livré (libellés compris, dont celui du lot 7a) ;
  - un message indique le nombre de dossiers repris ; une visite ouverte attend la fin de la reprise avant de se charger ;
  - pour les prochaines évolutions, la reprise sera proposée et non automatique (lot 7d).

Tests écrits avant le code :
- unitaires :
  - `shipped-templates.spec` : contenu du modèle 1.2.0 ;
  - `template-engine.spec` : seuils (94,9 / 95 / 99,9 / 100 Ω) et terre non détectée ;
  - `migrations.spec` : préambule, fusion caméra thermique, photos, dossiers clôturés laissés tels quels, version déjà à jour ;
  - `build-report.spec` : préambule et documents sur la page de garde, dates supplémentaires, messages des seuils ;
  - `diag-repository` : reprise en une transaction ;
- E2E `lot7c.spec` : préambule et document joint dans les Conditions de visite, message de seuil à la saisie, Word avec préambule, documents et interprétation.

#### Lot 7d — plans et photos de référence

Remarques 3 et 4, précisions de la relecture : copie propre à chaque fiche, zoom et recadrage, pastille petite. Le modèle passe en **1.3.0**.

- **Bibliothèque (3) :**
  - la fiche « Visite sur site — généralités » devient « Plans et photos de référence » ;
  - elle n'est pas imprimée (`print: false` sur la section) ; le plan de masse reste en page de garde ;
  - elle contient les plans de masse, des toitures, des façades (plans ou photos), des niveaux, des pièces (plans ou photos, nouvelle question), des combles, les coupes, et les vues générales ;
  - ses images ne prennent pas de numéro avant les fiches imprimées.
- **Plans de repérage (4) :**
  - chaque fiche imprimée commence par la question « Plans de repérage » (`sectionHeader` du modèle, comme `sectionFooter`) ;
  - « Depuis les plans de référence » ouvre la bibliothèque ; on coche un ou plusieurs plans ou photos ;
  - chaque image cochée devient une **copie propre à la fiche** : même image (`blobId` partagé, rien n'est dupliqué en mémoire), annotations vides, légende reprise de l'original (sinon le libellé de sa question), `sourceId` vers l'original ;
  - l'original reste vierge dans la bibliothèque ;
  - une copie de plan encore vierge peut être pivotée, **zoomée et recadrée** (outil du lot 5a ; la nouvelle image ne remplace que celle de la copie) ;
  - on peut aussi importer directement un plan dans « Plans de repérage » ;
  - rapport : les copies s'impriment en tête de la fiche (lot 7b), avec les seules annotations de la fiche ; elles figurent dans la liste des plans.
- **« Situer » (4) :**
  - le plan de la fiche est choisi parmi ses propres plans (copies et plans de la fiche) ;
  - un seul : il est pris ; plusieurs : le premier, modifiable par le sélecteur en tête de la liste des questions (choix imposé pour les pièces, comme au lot 5c) ;
  - aucun : « Situer » propose de copier un plan de la bibliothèque dans la fiche, puis y situe la photo ;
  - la pastille de repérage est **petite** par défaut.
- **Reprise des dossiers en cours :**
  - comme décidé pour les évolutions suivantes, elle est **proposée** : au démarrage, une fenêtre annonce le modèle 1.3.0 et le nombre de dossiers en cours ; « Reprendre » ou « Plus tard » (la question revient au démarrage suivant) ;
  - la reprise copie dans chaque fiche les plans de la bibliothèque où ses photos sont situées, avec leurs seules pastilles (et les autres annotations du plan) ; le plan de référence choisi suit sa copie ;
  - un dossier encore en 1.1 reçoit les deux reprises (1.2.0 et 1.3.0) avec le même accord.

Tests écrits avant le code :
- unitaires :
  - `shipped-templates.spec` : modèle 1.3.0 (bibliothèque non imprimée, en-tête de fiche, plans de référence) ;
  - `template-engine.spec` : `sectionHeader` en tête des fiches, sauf `header: false` ;
  - `reference-plan.spec` : plans propres d'abord, copie proposée sans plan propre, ancien comportement sans en-tête ;
  - `build-report.spec`, `photo-numbers.spec` : section non imprimée ;
  - `migrations.spec` : copies des plans situés par fiche, étape à confirmer ;
  - `diag-repository` : copie d'une image (blob partagé), recadrage d'une copie sans toucher l'original ;
- E2E `lot7d.spec` : copie depuis la bibliothèque, recadrage, « Situer » sur la copie avec une petite pastille, bibliothèque absente du rapport.

#### Lot 7e — désordres et préconisations

Remarques 9, 10 et 11, précisions de la relecture : échéance de la préconisation, colonne d'urgence en plus (6 colonnes), A3 paysage dans le PDF et dans Word. Pas de nouvelle version du modèle : le lien est une donnée facultative de la préconisation, les dossiers en cours le reçoivent sans reprise.

- **Préconisations rattachées (9) :**
  - une préconisation (`ActionRow`) peut désigner un désordre de sa fiche : `defect: { itemId, obsId }` (la question et l'observation qui portent le désordre) ;
  - dans la synthèse de la fiche, la rubrique « Préconisations » liste d'abord les désordres de la fiche, **dans l'ordre des questions** (puis des observations) : question, observation, urgence ;
  - sous chaque désordre, ses préconisations (texte, échéance) et « + Préconisation », qui en ajoute une rattachée ; son échéance part de l'urgence du désordre ;
  - puis « Autres préconisations » : les préconisations libres, les phrases types et « + Ajouter » comme aujourd'hui ;
  - une préconisation dont le désordre a disparu (désordre retiré, observation supprimée) redevient libre, sans perte de texte ;
  - sans désordre dans la fiche, la rubrique est inchangée ; les mesures de sécurité et d'entretien ne sont pas concernées ;
  - le récapitulatif des travaux et les préconisations imprimées dans la fiche sont inchangés.
- **Synthèse des désordres en tableau (10) :**
  - le chapitre « SYNTHÈSE DES DÉSORDRES » est imprimé sur des pages **A3 paysage** (bloc `pageFormat`), dans le PDF et dans Word ; le chapitre suivant reprend en A4 portrait, sur une nouvelle page ;
  - tableau à 6 colonnes : **N°** · **Localisation et dénomination** (fiche en gras, puis question) · **Observation** · **Urgence** (du désordre) · **Préconisation** · **Échéance** (de la préconisation) ;
  - une ligne par désordre, triées par urgence puis dans l'ordre de la visite (comme avant), numérotées 1…n ;
  - un désordre à plusieurs préconisations occupe plusieurs sous-lignes ; ses quatre premières cellules sont fusionnées verticalement ; un désordre sans préconisation garde ses deux dernières cellules vides ;
  - la ligne d'en-tête est répétée en haut de chaque page ; un désordre n'est pas coupé entre deux pages ;
  - les astérisques du lexique s'appliquent aux observations et aux préconisations ;
  - sans désordre : « Aucun désordre relevé. », toujours en A4.
- **Écran Synthèse et clôture (11) :** la rubrique « Sondages à réaliser » passe avant « Désordres » ; la rubrique ouverte par défaut reste « Désordres ». L'ordre du rapport (désordres → sondages → travaux, remarque 21) ne change pas.

Tests écrits avant le code :
- unitaires :
  - `template-engine.spec` : désordres d'une fiche dans l'ordre des questions ; préconisations rattachées à chaque désordre, orphelines rendues libres ;
  - `build-report.spec` : chapitre en A3 paysage puis retour en A4, tableau à 6 colonnes, cellules fusionnées, numéros, échéance de la préconisation ;
  - `layout-pdf.spec` : taille de chaque page, en-tête répété, désordre gardé sur une page, retour en A4 sur une nouvelle page ;
  - `render-docx.spec` : deuxième section en A3 paysage, fusion verticale (`vMerge`), retour en A4 ;
- E2E `lot7e.spec` : « + Préconisation » sous un désordre de la fiche, préconisation libre, rubriques de la Synthèse (sondages avant désordres), tableau dans le PDF (page A3 paysage) et dans Word.

#### Lot 7f — écran Lexique, annexe en images

Remarques 8 et 22, précisions de la relecture et du 6 décembre : **aucune liste n'est fournie** ; les utilisateurs consultent, modifient et ajoutent eux-mêmes les images, et y associent les mots que l'app ne détecte pas (variantes, pluriels). L'annexe PDF est remplacée par ces images.

- **Lexique de l'iPad** (`UserLexicon`, réglages de l'iPad, jamais dans le dépôt) :
  - des **images** (`LexiconImage` : titre, dimensions), dans l'ordre de l'annexe ; chaque image est un JPEG gardé dans la base, comme le logo ;
  - des **mots** (`LexiconWord` : formes reconnues, exceptions, images associées) ; un mot peut renvoyer à plusieurs images ;
  - seuls les mots associés à au moins une image sont repérés : astérisque dans le rapport, soulignés à la saisie ;
  - la note « * Les mots signalés… » est reprise du lexique livré.
- **Reprise (une fois, au démarrage) :**
  - les mots du lexique livré (`config/lexicon.json`) deviennent les mots de l'iPad, avec le numéro des pages de l'annexe qui les illustrent ;
  - si l'annexe PDF a été importée, chaque page devient une image (rognée), titrée d'après les groupes de la page ; chaque mot est associé aux images de ses pages ; le PDF est ensuite retiré des Réglages ;
  - sans annexe importée, les mots restent sans image jusqu'à ce qu'on les associe ;
  - « Importer un PDF » dans l'écran Lexique refait la même chose : une image par page, et les mots encore sans image sont associés d'après leurs pages ; une sauvegarde de réglages ancienne (avec annexe PDF) est reprise de même.
- **Écran Lexique** (Réglages → « Ouvrir le lexique ») :
  - chaque image en grand, avec son titre modifiable et ses mots ;
  - « + Image » (photo ou fichier) et « Importer un PDF » ; chaque image est **rognée automatiquement** (marges blanches retirées) ;
  - par image : « Remplacer », « Monter », « Descendre », « Supprimer » (après confirmation ; ses mots restent, sans cette image) ;
  - « + Mot » : le mot et ses variantes, séparés par des virgules (« jouée, jouées ») ; s'il existe déjà, ses formes sont complétées et l'image lui est associée ;
  - un mot touché propose : « Modifier les variantes », « Associer aux images » (choix sur vignettes), « Retirer de cette image », « Supprimer le mot » ;
  - « Chercher un mot » filtre les images ; « Mots sans image » liste les mots à associer.
- **Annexe du rapport (22) :**
  - chaque image sur sa propre page, agrandie à toute la zone utile sans déformation (petit logo et pagination comme les autres pages), dans le PDF et dans Word ;
  - `annex: "all"` : toutes les images, dans l'ordre de l'écran ; `"used"` : celles des mots marqués ;
  - sans image, pas d'annexe ni d'astérisque ; la page Rapport le signale et renvoie au Lexique.
- **Sauvegarde des réglages :** elle emporte le lexique (mots et images) : c'est ainsi qu'on le copie sur un autre iPad.

Tests écrits avant le code :
- unitaires :
  - `lexicon.spec` : reprise du lexique livré, association par pages, mots actifs seulement s'ils ont une image, ajout d'un mot (formes fusionnées), suppression d'une image, ordre de l'annexe (`all`, `used`), découpage des variantes, rognage des marges blanches ;
  - `build-report.spec` : annexe en images, astérisques seulement avec une image ;
  - `layout-pdf.spec` : une page par image, image agrandie sans déformation ;
  - `render-docx.spec` : une image par page en annexe ;
  - `backup.spec` : le lexique suit la sauvegarde des réglages ;
- E2E `lot7f.spec` : import d'un PDF dans le Lexique, ajout d'une image et d'un mot, astérisque et annexe dans le PDF et dans Word.
