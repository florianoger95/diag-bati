import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addWord,
  annexImages,
  applyLexicon,
  compileLexicon,
  findTerms,
  Lexicon,
  LEXICON_EXCLUDE,
  linkPages,
  moveImage,
  pageTitles,
  parseForms,
  removeImage,
  seedLexicon,
  setWordImages,
  stripExclusions,
  toggleExclusion,
  trimBox,
  UserLexicon,
} from './lexicon';

/** Lexique de l'iPad dont chaque mot est associé à une image. */
function illustrated(shipped: Lexicon): UserLexicon {
  const seed = seedLexicon(shipped);
  return { ...seed, images: [{ id: 'i1', title: 'Planche', width: 100, height: 140 }], words: seed.words.map((w) => ({ ...w, images: ['i1'] })) };
}

const lexicon: Lexicon = {
  version: '1.0.0',
  note: '* Les mots signalés…',
  groups: [{ id: 'charpente', label: 'Charpente', annexPages: [1] }],
  terms: [
    { id: 'panne', group: 'charpente', forms: ['panne', 'pannes'] },
    { id: 'panne-sabliere', group: 'charpente', forms: ['panne sablière', 'pannes sablières'] },
    { id: 'chenau', group: 'charpente', forms: ['chéneau', 'chêneau', 'chéneaux'] },
    { id: 'chevron', group: 'charpente', forms: ['chevron', 'chevrons'] },
    { id: 'entrait', group: 'charpente', forms: ['entrait', 'entraits'] },
    { id: 'avant-toit', group: 'charpente', forms: ['avant-toit'] },
    { id: 'tableau', group: 'charpente', forms: ['tableau', 'tableaux'], except: ['tableau électrique', 'tableau divisionnaire'] },
  ],
};
const compiled = compileLexicon(illustrated(lexicon));
const mark = (text: string, mode: 'every' | 'first' = 'every') => applyLexicon(text, compiled, { mode }).text;

describe('applyLexicon', () => {
  it('ajoute un astérisque après chaque terme, casse d’origine conservée', () => {
    expect(mark('Chevrons et pannes en bon état. Les chevrons sont secs.'))
      .toBe('Chevrons* et pannes* en bon état. Les chevrons* sont secs.');
  });

  it('privilégie l’expression la plus longue', () => {
    expect(mark('La panne sablière est attaquée.')).toBe('La panne sablière* est attaquée.');
  });

  it('reconnaît les variantes d’accent listées', () => {
    expect(mark('Le chêneau et le chéneau.')).toBe('Le chêneau* et le chéneau*.');
  });

  it('ne marque pas un terme inclus dans un autre mot', () => {
    expect(mark('Il faudra dépanner la pompe ; panneaux neufs.')).toBe('Il faudra dépanner la pompe ; panneaux neufs.');
  });

  it('gère la ponctuation, les parenthèses et les mots composés', () => {
    expect(mark('(chevrons), avant-toit; entrait.')).toBe('(chevrons*), avant-toit*; entrait*.');
  });

  it('traite les apostrophes droite et typographique de la même façon', () => {
    expect(mark("l'entrait et l’entrait")).toBe("l'entrait* et l’entrait*");
  });

  it('ne double pas un astérisque déjà saisi', () => {
    expect(mark('Les chevrons* sont sains.')).toBe('Les chevrons* sont sains.');
  });

  it('respecte les exceptions du lexique', () => {
    expect(mark('Le tableau électrique et le tableau de la fenêtre.'))
      .toBe('Le tableau électrique et le tableau* de la fenêtre.');
  });

  it('ignore une occurrence exclue par l’utilisateur et retire le marqueur invisible', () => {
    const text = `Retirer les souches. Le chevron${LEXICON_EXCLUDE} gauche et le chevron droit.`;
    expect(mark(text)).toBe('Retirer les souches. Le chevron gauche et le chevron* droit.');
  });

  it('mode « première occurrence » : un seul astérisque par terme dans tout le rapport', () => {
    const state = { mode: 'first' as const, seen: new Set<string>() };
    expect(applyLexicon('Chevrons et chevrons.', compiled, state).text).toBe('Chevrons* et chevrons.');
    expect(applyLexicon('Un chevron.', compiled, state).text).toBe('Un chevron.');
  });

  it('indique les termes marqués (pour la note de couverture et l’annexe)', () => {
    expect(applyLexicon('Le chéneau et les pannes.', compiled, { mode: 'every' }).terms).toEqual(['chenau', 'panne']);
  });
});

describe('findTerms et exclusions', () => {
  it('liste les occurrences avec leur état', () => {
    const text = `chevron, panne${LEXICON_EXCLUDE} sablière`;
    const found = findTerms(text, compiled);
    expect(found.map((f) => [text.slice(f.start, f.end), f.excluded])).toEqual([
      ['chevron', false],
      ['panne', true],
    ]);
  });

  it('bascule l’exclusion d’une occurrence et la retire', () => {
    const text = 'Le chevron et le chevron.';
    const excluded = toggleExclusion(text, compiled, 1);
    expect(excluded).toBe(`Le chevron et le chevron${LEXICON_EXCLUDE}.`);
    expect(toggleExclusion(excluded, compiled, 1)).toBe(text);
  });

  it('retire les marqueurs invisibles pour l’export', () => {
    expect(stripExclusions(`chevron${LEXICON_EXCLUDE} et panne`)).toBe('chevron et panne');
  });
});

describe('lexique livré', () => {
  const shipped = JSON.parse(readFileSync(join(process.cwd(), 'public', 'config', 'lexicon.json'), 'utf-8')) as Lexicon;

  it('a des identifiants uniques, des groupes connus et au moins 60 termes', () => {
    const ids = shipped.terms.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const groups = new Set(shipped.groups.map((g) => g.id));
    expect(shipped.terms.every((t) => groups.has(t.group) && t.forms.length > 0)).toBe(true);
    expect(shipped.terms.length).toBeGreaterThanOrEqual(60);
  });

  it('marque les termes du rapport d’exemple', () => {
    const c = compileLexicon(illustrated(shipped));
    const text = applyLexicon(
      "Débords de toit avec abouts de pannes et chevrons exposés. Le chéneau est encombré. La souche de cheminée. " +
      "Absence de rejingots et de larmiers. Escalier quart tournant bas, limon français et contremarches.",
      c, { mode: 'every' },
    ).text;
    for (const t of ['pannes*', 'chevrons*', 'chéneau*', 'souche*', 'rejingots*', 'larmiers*', 'quart tournant bas*', 'limon français*', 'contremarches*']) {
      expect(text).toContain(t);
    }
  });
});

describe('lexique de l’iPad (lot 7f)', () => {
  const shipped = JSON.parse(readFileSync(join(process.cwd(), 'public', 'config', 'lexicon.json'), 'utf-8')) as Lexicon;
  const base: UserLexicon = {
    note: '* note',
    images: [{ id: 'i1', title: 'Fenêtres', width: 100, height: 140 }, { id: 'i2', title: 'Charpente', width: 140, height: 100 }],
    words: [
      { id: 'chevron', forms: ['chevron', 'chevrons'], images: ['i2'] },
      { id: 'appui', forms: ['appui', 'appuis'], images: ['i1', 'i2'] },
      { id: 'linteau', forms: ['linteau'], images: [] },
      { id: 'jouee', forms: ['jouée'], images: ['perdue'] },
    ],
  };
  let n = 0;
  const uuid = () => `u${++n}`;

  it('reprend le lexique livré : mots, exceptions, pages de l’annexe, note ; aucune image', () => {
    const seed = seedLexicon(shipped);
    expect(seed.note).toBe(shipped.note);
    expect(seed.images).toEqual([]);
    expect(seed.words.length).toBe(shipped.terms.length);
    expect(seed.words.find((w) => w.id === 'chien-assis')).toMatchObject({ images: [], pages: [2, 3] });
    expect(seed.words.find((w) => w.id === 'tableau')!.except).toContain('tableau électrique');
  });

  it('titre chaque page d’après ses groupes', () => {
    expect(pageTitles(shipped, 6)).toEqual([
      'Fenêtres · Charpente et couverture', 'Fermes traditionnelles · Types de lucarnes', 'Types de lucarnes · Combles',
      'Types de planchers', "Types d'escaliers", 'Annexe — page 6',
    ]);
  });

  it('associe les mots encore sans image aux images de leurs pages', () => {
    const seed = seedLexicon(shipped);
    const linked = linkPages({ ...seed, words: seed.words.map((w) => (w.id === 'linteau' ? { ...w, images: ['deja'] } : w)) },
      new Map([[1, 'p1'], [2, 'p2'], [3, 'p3']]));
    expect(linked.words.find((w) => w.id === 'chien-assis')!.images).toEqual(['p2', 'p3']);
    expect(linked.words.find((w) => w.id === 'rejingot')!.images).toEqual(['p1']);
    expect(linked.words.find((w) => w.id === 'linteau')!.images).toEqual(['deja']);
    expect(linked.words.find((w) => w.id === 'escalier-helicoidal')!.images).toEqual([]); // page 5 non importée
  });

  it('ne repère que les mots associés à une image existante', () => {
    const c = compileLexicon(base);
    expect(findTerms('Chevrons, appuis, linteau et jouée.', c).map((t) => t.termId)).toEqual(['chevron', 'appui']);
    expect(compileLexicon({ ...base, images: [] }).forms).toEqual([]);
  });

  it('découpe les variantes saisies', () => {
    expect(parseForms(' jouée, Jouées ;jouée\nlinçoir , ')).toEqual(['jouée', 'Jouées', 'linçoir']);
  });

  it('ajoute un mot à une image, ou complète un mot existant', () => {
    const added = addWord(base, 'i1', ['Linçoir', 'linçoirs'], uuid);
    expect(added.words.at(-1)).toEqual({ id: 'u1', forms: ['Linçoir', 'linçoirs'], images: ['i1'] });
    const merged = addWord(base, 'i1', ['Chevrons', 'chevronnage'], uuid);
    expect(merged.words.length).toBe(base.words.length);
    expect(merged.words[0]).toEqual({ id: 'chevron', forms: ['chevron', 'chevrons', 'chevronnage'], images: ['i2', 'i1'] });
    expect(addWord(base, 'i2', ['chevron'], uuid).words[0].images).toEqual(['i2']);
    expect(setWordImages(base, 'linteau', ['i2', 'i1']).words[2].images).toEqual(['i2', 'i1']);
  });

  it('supprime ou déplace une image ; ses mots restent', () => {
    const removed = removeImage(base, 'i2');
    expect(removed.images.map((i) => i.id)).toEqual(['i1']);
    expect(removed.words.map((w) => [w.id, w.images])).toEqual([['chevron', []], ['appui', ['i1']], ['linteau', []], ['jouee', ['perdue']]]);
    expect(moveImage(base, 'i2', -1).images.map((i) => i.id)).toEqual(['i2', 'i1']);
    expect(moveImage(base, 'i2', 1).images.map((i) => i.id)).toEqual(['i1', 'i2']);
  });

  it('images de l’annexe : toutes dans l’ordre, ou celles des mots marqués', () => {
    expect(annexImages(base, 'all', [])).toEqual(['i1', 'i2']);
    expect(annexImages(base, 'used', ['chevron'])).toEqual(['i2']);
    expect(annexImages(base, 'used', ['jouee', 'linteau'])).toEqual([]);
  });

  it('rogne les marges blanches (presque blanc compris), avec une petite marge', () => {
    const w = 10;
    const h = 8;
    const data = new Uint8ClampedArray(w * h * 4).fill(250);
    const ink = (x: number, y: number) => data.set([30, 30, 30, 255], (y * w + x) * 4);
    ink(2, 3);
    ink(5, 6);
    expect(trimBox(data, w, h, 0)).toEqual({ x: 2, y: 3, width: 4, height: 4 });
    expect(trimBox(data, w, h, 1)).toEqual({ x: 1, y: 2, width: 6, height: 6 });
    expect(trimBox(new Uint8ClampedArray(w * h * 4).fill(255), w, h, 0)).toEqual({ x: 0, y: 0, width: w, height: h });
  });
});
