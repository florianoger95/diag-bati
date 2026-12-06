// Lexique : astérisques automatiques sur les termes définis en annexe (docs/SPEC.md §6 bis).

export interface LexiconGroup {
  id: string;
  label: string;
  /** Pages (1-based) de l'annexe importée qui illustrent ce groupe. */
  annexPages: number[];
}

export interface LexiconTerm {
  id: string;
  group: string;
  /** Formes reconnues (pluriels, variantes d'accent) : rien n'est deviné. */
  forms: string[];
  /** Expressions où le terme ne doit pas être marqué (« tableau électrique »). */
  except?: string[];
}

/** Lexique livré (`config/lexicon.json`) : depuis le lot 7f, seulement le point de départ du lexique de l'iPad. */
export interface Lexicon {
  version: string;
  note: string;
  groups: LexiconGroup[];
  terms: LexiconTerm[];
}

/** Image de l'annexe (lot 7f) : JPEG gardé sur l'iPad sous son identifiant. */
export interface LexiconImage {
  id: string;
  title: string;
  width: number;
  height: number;
}

/** Mot du lexique : formes reconnues, exceptions, images de l'annexe qui l'illustrent. */
export interface LexiconWord {
  id: string;
  forms: string[];
  except?: string[];
  images: string[];
  /** Pages de l'annexe PDF qui l'illustraient (association lors de l'import d'un PDF). */
  pages?: number[];
}

/** Lexique de l'iPad (lot 7f) : modifiable dans l'écran Lexique, emporté par la sauvegarde des réglages. */
export interface UserLexicon {
  note: string;
  images: LexiconImage[];
  words: LexiconWord[];
}

/** Marqueur invisible (WORD JOINER) placé après un mot pour ne pas le marquer à cet endroit. */
export const LEXICON_EXCLUDE = '⁠';

export interface CompiledLexicon {
  lexicon: UserLexicon;
  /** Formes normalisées, de la plus longue à la plus courte. */
  forms: { form: string; termId: string }[];
  excepts: string[];
}

export interface TermOccurrence {
  start: number;
  end: number;
  termId: string;
  excluded: boolean;
}

/** Normalisation de même longueur : minuscules et apostrophe typographique → droite. */
function normalize(text: string): string {
  let out = '';
  for (const ch of text) {
    const lower = ch.toLocaleLowerCase('fr');
    out += ch === '’' ? "'" : lower.length === ch.length ? lower : ch;
  }
  return out;
}

const WORD = /[\p{L}\p{N}]/u;
const isWordChar = (ch: string | undefined) => !!ch && WORD.test(ch);

/** Mots repérés : seulement ceux qu'une image existante illustre (l'astérisque renvoie à l'annexe). */
export function activeWords(lexicon: UserLexicon): LexiconWord[] {
  const images = new Set(lexicon.images.map((i) => i.id));
  return lexicon.words.filter((w) => w.images.some((id) => images.has(id)));
}

export function compileLexicon(lexicon: UserLexicon): CompiledLexicon {
  const words = activeWords(lexicon);
  const forms = words
    .flatMap((t) => t.forms.map((form) => ({ form: normalize(form), termId: t.id })))
    .filter((f) => f.form)
    .sort((a, b) => b.form.length - a.form.length);
  const excepts = words.flatMap((t) => t.except ?? []).map(normalize);
  return { lexicon, forms, excepts };
}

// ---- lexique de l'iPad (lot 7f) ---------------------------------------------------

/** Reprise du lexique livré : mêmes mots, avec les pages de l'annexe de leur groupe ; aucune image. */
export function seedLexicon(shipped: Lexicon): UserLexicon {
  const pages = new Map(shipped.groups.map((g) => [g.id, g.annexPages]));
  return {
    note: shipped.note,
    images: [],
    words: shipped.terms.map((t) => ({
      id: t.id, forms: [...t.forms], ...(t.except ? { except: [...t.except] } : {}), images: [], pages: [...(pages.get(t.group) ?? [])],
    })),
  };
}

/** Titre de chaque page de l'annexe PDF : les groupes qu'elle illustre. */
export function pageTitles(shipped: Lexicon, pageCount: number): string[] {
  return Array.from({ length: pageCount }, (_, i) => {
    const labels = shipped.groups.filter((g) => g.annexPages.includes(i + 1)).map((g) => g.label);
    return labels.length ? labels.join(' · ') : `Annexe — page ${i + 1}`;
  });
}

/** Associe les mots encore sans image aux images créées depuis les pages de l'annexe (n° de page → image). */
export function linkPages(lexicon: UserLexicon, pages: Map<number, string>): UserLexicon {
  return {
    ...lexicon,
    words: lexicon.words.map((w) => {
      if (w.images.length || !w.pages?.length) return w;
      return { ...w, images: w.pages.map((p) => pages.get(p)).filter((id): id is string => !!id) };
    }),
  };
}

/** Variantes saisies : séparées par des virgules, points-virgules ou retours à la ligne ; doublons retirés. */
export function parseForms(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const form = raw.trim().replace(/\s+/g, ' ');
    if (form && !out.includes(form)) out.push(form);
  }
  return out;
}

const sameForm = (a: string, b: string) => normalize(a) === normalize(b);

/** Ajoute un mot à une image ; si l'une des formes est déjà connue, le mot existant est complété. */
export function addWord(lexicon: UserLexicon, imageId: string, forms: string[], uuid: () => string): UserLexicon {
  if (!forms.length) return lexicon;
  const existing = lexicon.words.find((w) => w.forms.some((f) => forms.some((g) => sameForm(f, g))));
  if (!existing) return { ...lexicon, words: [...lexicon.words, { id: uuid(), forms, images: [imageId] }] };
  return {
    ...lexicon,
    words: lexicon.words.map((w) => (w !== existing ? w : {
      ...w,
      forms: [...w.forms, ...forms.filter((g) => !w.forms.some((f) => sameForm(f, g)))],
      images: w.images.includes(imageId) ? w.images : [...w.images, imageId],
    })),
  };
}

export function setWordForms(lexicon: UserLexicon, wordId: string, forms: string[]): UserLexicon {
  return { ...lexicon, words: lexicon.words.map((w) => (w.id === wordId ? { ...w, forms } : w)) };
}

export function setWordImages(lexicon: UserLexicon, wordId: string, images: string[]): UserLexicon {
  return { ...lexicon, words: lexicon.words.map((w) => (w.id === wordId ? { ...w, images } : w)) };
}

export function removeWord(lexicon: UserLexicon, wordId: string): UserLexicon {
  return { ...lexicon, words: lexicon.words.filter((w) => w.id !== wordId) };
}

/** Retire une image ; ses mots restent, sans elle. */
export function removeImage(lexicon: UserLexicon, imageId: string): UserLexicon {
  return {
    ...lexicon,
    images: lexicon.images.filter((i) => i.id !== imageId),
    words: lexicon.words.map((w) => (w.images.includes(imageId) ? { ...w, images: w.images.filter((id) => id !== imageId) } : w)),
  };
}

/** Déplace une image d'un cran (-1 : plus tôt dans l'annexe). */
export function moveImage(lexicon: UserLexicon, imageId: string, delta: -1 | 1): UserLexicon {
  const images = [...lexicon.images];
  const i = images.findIndex((x) => x.id === imageId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= images.length) return lexicon;
  [images[i], images[j]] = [images[j], images[i]];
  return { ...lexicon, images };
}

/** Images de l'annexe du rapport, dans l'ordre du lexique : toutes, ou celles des mots marqués. */
export function annexImages(lexicon: UserLexicon, mode: 'all' | 'used', usedWords: string[]): string[] {
  if (mode === 'all') return lexicon.images.map((i) => i.id);
  const used = new Set(lexicon.words.filter((w) => usedWords.includes(w.id)).flatMap((w) => w.images));
  return lexicon.images.filter((i) => used.has(i.id)).map((i) => i.id);
}

/**
 * Cadre du contenu d'une image (pixels RGBA) : marges blanches ou presque blanches retirées, puis `margin` pixels
 * gardés autour. Image entièrement blanche : l'image entière.
 */
export function trimBox(data: ArrayLike<number>, width: number, height: number, margin: number, threshold = 235): { x: number; y: number; width: number; height: number } {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const ink = data[i + 3] > 16 && (data[i] < threshold || data[i + 1] < threshold || data[i + 2] < threshold);
      if (!ink) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { x: 0, y: 0, width, height };
  const x = Math.max(0, minX - margin);
  const y = Math.max(0, minY - margin);
  return { x, y, width: Math.min(width, maxX + margin + 1) - x, height: Math.min(height, maxY + margin + 1) - y };
}

/** Occurrences des termes dans un texte (mot entier, forme la plus longue d'abord). */
export function findTerms(text: string, compiled: CompiledLexicon): TermOccurrence[] {
  const norm = normalize(text);
  const found: TermOccurrence[] = [];
  // zones couvertes par une exception
  const blocked: [number, number][] = [];
  for (const ex of compiled.excepts) {
    for (let i = norm.indexOf(ex); i >= 0; i = norm.indexOf(ex, i + 1)) blocked.push([i, i + ex.length]);
  }
  let i = 0;
  while (i < norm.length) {
    if (isWordChar(norm[i - 1]) || !isWordChar(norm[i])) {
      i++;
      continue;
    }
    const match = compiled.forms.find(({ form }) => norm.startsWith(form, i) && !isWordChar(norm[i + form.length]));
    if (!match) {
      i++;
      continue;
    }
    const end = i + match.form.length;
    if (!blocked.some(([a, b]) => a <= i && end <= b)) {
      found.push({ start: i, end, termId: match.termId, excluded: text[end] === LEXICON_EXCLUDE });
    }
    i = end;
  }
  return found;
}

export interface LexiconState {
  mode: 'every' | 'first';
  /** Termes déjà marqués dans le rapport (mode « first »). */
  seen?: Set<string>;
}

/** Ajoute les astérisques ; renvoie aussi les termes marqués. Les marqueurs d'exclusion sont retirés. */
export function applyLexicon(text: string, compiled: CompiledLexicon, state: LexiconState): { text: string; terms: string[] } {
  const terms: string[] = [];
  let out = '';
  let last = 0;
  for (const occ of findTerms(text, compiled)) {
    out += text.slice(last, occ.end);
    last = occ.end;
    if (occ.excluded || text[occ.end] === '*') continue;
    if (state.mode === 'first') {
      state.seen ??= new Set();
      if (state.seen.has(occ.termId)) continue;
      state.seen.add(occ.termId);
    }
    out += '*';
    if (!terms.includes(occ.termId)) terms.push(occ.termId);
  }
  out += text.slice(last);
  return { text: stripExclusions(out), terms };
}

/** Exclut (ou ré-inclut) la n-ième occurrence trouvée dans le texte. */
export function toggleExclusion(text: string, compiled: CompiledLexicon, index: number): string {
  const occ = findTerms(text, compiled)[index];
  if (!occ) return text;
  return occ.excluded
    ? text.slice(0, occ.end) + text.slice(occ.end + 1)
    : text.slice(0, occ.end) + LEXICON_EXCLUDE + text.slice(occ.end);
}

export function stripExclusions(text: string): string {
  return text.split(LEXICON_EXCLUDE).join('');
}
