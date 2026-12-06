import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Answer, Photo, Project, Visit } from '../model/data';
import { sampleTemplate } from '../testing/fixtures';
import { resolveTemplate } from '../templates/template-engine';
import { buildReport, formatAnswer, ReportInput } from './build-report';
import { compileLexicon, UserLexicon } from './lexicon';
import { Block, ReportConfig } from './report-model';
import { ResolvedItem } from '../model/template';

const config: ReportConfig = JSON.parse(readFileSync(join(process.cwd(), 'public', 'config', 'report.config.json'), 'utf-8'));
const template = sampleTemplate();
const resolved = resolveTemplate(template);
const item = (id: string) => [...resolved.visitFields, ...resolved.sections.flatMap((s) => s.items)].find((i) => i.id === id)!;

function answer(instanceId: string, itemId: string, partial: Partial<Answer>): Answer {
  return { visitId: 'v1', instanceId, itemId, value: null, observation: '', changedInRevision: 0, updatedAt: 0, ...partial };
}

function photo(partial: Partial<Photo>): Photo {
  return {
    id: 'p', projectId: 'p1', blobId: 'b', instanceId: null, itemId: null, kind: 'photo', number: 1, caption: '',
    order: 0, annotations: [], addedInRevision: 0, createdAt: 0, updatedAt: 0, ...partial,
  };
}

const project: Project = {
  id: 'p1', reference: '2026-10-001', fields: { projet: 'PROJET MAISON DES TILLEULS', adresse: '12 rue des Lilas' },
  templateId: template.templateId, templateVersion: template.version, templateSnapshot: template,
  legend: [{ color: '#ff0000', label: 'Fissure structurelle' }, { color: '#0000ff', label: 'Eau' }],
  createdAt: 0, updatedAt: 0,
};

const visit: Visit = {
  id: 'v1', projectId: 'p1', revision: 0,
  fields: { 'date-visite': '2026-09-17T13:30', temperature: 21.6 },
  instances: [
    { id: 'generalites', sectionId: 'generalites', label: 'Généralités', order: 0 },
    { id: 'bat-a', sectionId: 'couverture', label: 'Bâtiment A', order: 0 },
    { id: 'bat-b', sectionId: 'couverture', label: 'Bâtiment B', order: 1 },
    { id: 'nord', sectionId: 'facades', label: 'Façade nord', order: 0 },
  ],
  conclusion: 'Fissures importantes - Les causes envisagées sont multiples.\n\nVégétation à contenir.',
  status: 'closed', cursor: null, createdAt: 0, updatedAt: 0,
};

const answers: Answer[] = [
  answer('generalites', 'gen-temps', { value: 'Couvert et sec' }),
  answer('bat-a', 'couv-type', { value: '2-pans' }),
  answer('bat-a', 'couv-etat', { value: 'mauvais', observation: 'Tuiles poreuses sous les chevrons', defect: { urgency: 'short' } }),
  answer('bat-a', 'commentaires', { value: 'Chéneau encombré.' }),
  answer('bat-a', 'preconisations', { value: [
    { id: 'a1', text: 'Démousser la couverture', urgency: 'medium' },
    { id: 'a2', text: 'Reprendre le chéneau', urgency: 'short' },
  ] }),
  answer('bat-a', 'securite', { value: [{ id: 's1', text: 'Surveiller la marquise', urgency: 'immediate' }] }),
  answer('nord', 'fac-pente', { value: 4 }),
];

const photos: Photo[] = [
  photo({ id: 'ph1', number: 1, instanceId: 'bat-a', itemId: 'couv-etat', caption: 'Souche' }),
  photo({ id: 'ph2', number: 2, instanceId: 'bat-a', itemId: 'couv-etat', order: 1 }),
  photo({ id: 'plan1', number: 3, instanceId: 'generalites', itemId: 'gen-plan', kind: 'plan', caption: 'Plan de masse',
    annotations: [
      { id: 's', kind: 'rect', x: 0, y: 0, w: 0.1, h: 0.1, color: '#FF0000', width: 0.005 },
      // pastille de repérage et texte : jamais dans la légende (lot 7a, remarques 5 et 24)
      { id: 'b', kind: 'badge', x: 0.5, y: 0.5, n: 1, size: 0.03, color: '#0000FF', photoId: 'ph1' },
      { id: 't', kind: 'text', x: 0.2, y: 0.2, text: 'Nord', size: 0.03, color: '#0000ff' },
    ] }),
];

const lexicon: UserLexicon = {
  note: '* Mots définis en annexe',
  images: [{ id: 'img-1', title: 'Fenêtres', width: 1000, height: 1400 }, { id: 'img-2', title: 'Charpente', width: 1400, height: 1000 }],
  words: [
    { id: 'chevron', forms: ['chevron', 'chevrons'], images: ['img-2'] },
    { id: 'chenau', forms: ['chéneau'], images: ['img-2'] },
    // sans image : jamais marqué (lot 7f)
    { id: 'commentaire', forms: ['encombré'], images: [] },
  ],
};

function input(partial: Partial<ReportInput> = {}): ReportInput {
  return {
    project, visit, template: resolved, answers, photos, config,
    lexicon: compileLexicon(lexicon),
    firm: { name: 'Cabinet Test', lines: ['1 rue du Test', 'contact@test.fr'] },
    reportDate: '2026-10-01', ...partial,
  };
}

const plain = (b: Block) => ('runs' in b ? b.runs.map((r) => r.text).join('') : '');
const texts = (blocks: Block[]) => blocks.map(plain).filter(Boolean);
type TableBlock = Extract<Block, { type: 'table' }>;
const tableOf = (blocks: Block[]) => blocks.find((b): b is TableBlock => b.type === 'table');
/** Texte de chaque cellule (paragraphes séparés par « / »), ligne par ligne. */
const cells = (t: TableBlock) => t.rows.map((row) => row.map((c) => c.paragraphs.map((p) => p.map((r) => r.text).join('')).join(' / ')));

describe('formatAnswer', () => {
  it('met en forme chaque type de réponse', () => {
    expect(formatAnswer(item('couv-gouttiere'), answer('x', 'x', { value: true }))).toBe('Oui');
    expect(formatAnswer(item('couv-etat'), answer('x', 'x', { value: 'mauvais' }))).toBe('Mauvais');
    expect(formatAnswer(item('couv-type'), answer('x', 'x', { value: '__autre', other: 'Mansart' }))).toBe('Mansart');
    expect(formatAnswer(item('couv-patho'), answer('x', 'x', { value: ['mousse', 'cassees'], other: 'lichens' })))
      .toBe('Mousse, Cassées, lichens');
    expect(formatAnswer(item('fac-pente'), answer('x', 'x', { value: 10.5 }))).toBe('10,5 %');
    expect(formatAnswer(item('fac-date'), answer('x', 'x', { value: '2026-10-05' }))).toBe('05/10/2026');
    expect(formatAnswer(item('date-visite'), answer('x', 'x', { value: '2026-09-17T13:30' }))).toBe('17/09/2026 à 13h30');
    expect(formatAnswer(item('fac-humidite'), answer('x', 'x', { value: [
      { id: '0', point: '0 m', values: [7.5] }, { id: '1', point: '1 m', values: [6.5] }, { id: '2', point: '2 m', values: [null] },
    ] }))).toBe('0 m : 7,5 % – 1 m : 6,5 %');
  });
});

describe('seuils à plusieurs niveaux dans le rapport (lot 7c, remarque 25)', () => {
  it('interprétation de chaque relevé entre parenthèses, et du « non » de la terre', () => {
    const impedance = {
      id: 'imp', label: 'Impédance de boucle de terre mesurée', type: 'measures', required: false,
      measures: { columns: [{ label: 'Impédance', unit: 'Ω' }] },
      bands: [
        { below: 95, level: 'ok', message: 'Contrôle indicatif favorable' },
        { below: 100, level: 'warn', message: 'Proche du seuil, à confirmer' },
        { level: 'alert', message: 'Supérieure au seuil de référence' },
      ],
    } as ResolvedItem;
    expect(formatAnswer(impedance, answer('x', 'x', { value: [
      { id: '1', point: 'Cuisine', values: [100] }, { id: '2', point: 'Garage', values: [92] },
    ] }))).toBe('Cuisine : 100 Ω (supérieure au seuil de référence) – Garage : 92 Ω (contrôle indicatif favorable)');
    const terre = {
      id: 't', label: 'Terre détectée', type: 'boolean', required: false,
      whenFalse: { level: 'alert', message: 'Anomalie apparente de raccordement à la terre' },
    } as ResolvedItem;
    expect(formatAnswer(terre, answer('x', 'x', { value: false }))).toBe('Non (anomalie apparente de raccordement à la terre)');
    expect(formatAnswer(terre, answer('x', 'x', { value: true }))).toBe('Oui');
  });
});

describe('conditions de visite du modèle 1.2.0 sur la page de garde (lot 7c)', () => {
  const withFields = resolveTemplate({
    ...template,
    visitFields: [
      ...template.visitFields,
      { id: 'dates-supplementaires', label: 'Dates de visite supplémentaires', type: 'measures', required: false, observation: false,
        firstVisitOnly: true, measures: { pointType: 'date', columns: [{ label: 'T° ext.', unit: '°C' }, { label: 'HR ext.', unit: '% HR' }] } },
      { id: 'preambule', label: 'Préambule, remarques générales', type: 'text', multiline: true, required: false, observation: false },
      { id: 'documents-construction', label: "Documents sur l'année de construction", type: 'photo', photoKind: 'document', required: false },
    ],
  });
  const v: Visit = { ...visit, fields: {
    ...visit.fields, preambule: ['Maison de 1900.', 'Visite partielle des combles.'].join(String.fromCharCode(10, 10)),
    'dates-supplementaires': [{ id: 'd', point: '2026-09-18', values: [12, 80] }],
  } };
  const docs = [
    photo({ id: 'doc1', number: 7, itemId: 'documents-construction', caption: 'Cadastre napoléonien' }),
    photo({ id: 'doc2', number: 8, itemId: 'documents-construction', kind: 'plan' }),
  ];
  const m = buildReport(input({ template: withFields, visit: v, photos: [...photos, ...docs] }));
  const all = texts(m.blocks);

  it('une ligne par date de visite supplémentaire (remarque 6)', () => {
    expect(all).toContain('Visite du 18/09/2026 : T° ext. 12 °C ; HR ext. 80 % HR');
  });

  it('préambule après la date et la météo, un paragraphe par bloc (remarque 2)', () => {
    const iTemp = all.indexOf('Température extérieure : 21,6 °C');
    const iPre = all.indexOf('Maison de 1900.');
    expect(iPre).toBeGreaterThan(iTemp);
    expect(all[iPre + 1]).toBe('Visite partielle des combles.');
    expect(all.some((t) => t.startsWith('Préambule'))).toBe(false);
  });

  it('documents après le préambule, sans numéro, hors liste des plans (remarque 7)', () => {
    const i = m.blocks.findIndex((b) => plain(b) === 'Visite partielle des combles.');
    expect(m.blocks[i + 1]).toMatchObject({ type: 'photos', photos: [{ photoId: 'doc1', number: 0, caption: 'Cadastre napoléonien' }] });
    expect(m.blocks[i + 2]).toMatchObject({ type: 'plan', photo: { photoId: 'doc2', number: 0, caption: "Documents sur l'année de construction" } });
    const toc = m.blocks.find((b) => b.type === 'toc') as Extract<Block, { type: 'toc' }>;
    expect(toc.plans.map((e) => e.text)).toEqual(['Plan 1 — Plan de masse']);
  });
});

describe('buildReport', () => {
  const model = buildReport(input());
  const all = texts(model.blocks);

  it('suit l’ordre des blocs de la configuration', () => {
    const headings = model.blocks.filter((b) => b.type === 'heading' && b.level <= 1).map(plain);
    expect(headings).toEqual([
      "ÉTAT ET DIAGNOSTIC DE L'EXISTANT", 'GÉNÉRALITÉS', 'DIAGNOSTIC COUVERTURE', 'DIAGNOSTIC FAÇADES',
      'CONCLUSION', 'SYNTHÈSE DES DÉSORDRES', 'RÉCAPITULATIF DES TRAVAUX ET ÉCHÉANCES',
    ]);
    const reordered = buildReport(input({ config: { ...config, blocks: ['cover', 'defects', 'body'] } }));
    const h = reordered.blocks.filter((b) => b.type === 'heading' && b.level === 1).map(plain);
    expect(h[0]).toBe('SYNTHÈSE DES DÉSORDRES');
    expect(h).not.toContain('CONCLUSION');
  });

  it('construit la page de garde : cabinet, projet, titre, date, conditions', () => {
    expect(all).toContain('Cabinet Test');
    const projet = model.blocks.find((b) => plain(b) === 'PROJET MAISON DES TILLEULS');
    expect(projet).toMatchObject({ align: 'right' });
    expect(all).toContain('Date et heure de visite : 17/09/2026 à 13h30');
    expect(all).toContain('Température extérieure : 21,6 °C');
  });

  it('rédige les items : « - Libellé : valeur. Observation. » avec désordre et renvoi photos', () => {
    const line = all.find((t) => t.startsWith('- État des tuiles'))!;
    expect(line).toBe('- État des tuiles : Mauvais. Tuiles poreuses sous les chevrons* — Désordre (court terme) — photos 1, 2');
    const p = model.blocks.find((b) => plain(b) === line) as Extract<Block, { type: 'paragraph' }>;
    expect(p.runs.some((r) => r.color === config.colors.defect && r.text.includes('Désordre'))).toBe(true);
  });

  it('titre chaque instance des sections répétables et omet les instances vides', () => {
    expect(all).toContain('BÂTIMENT A');
    expect(all).not.toContain('BÂTIMENT B');
    expect(all).toContain('FAÇADE NORD');
  });

  it('n’imprime un sous-titre que s’il est suivi de contenu', () => {
    expect(all).toContain('Tuiles'); // suivi de « Types de couverture »
    const onlyComment = buildReport(input({ answers: [answer('bat-a', 'commentaires', { value: 'RAS' })], photos: [] }));
    expect(texts(onlyComment.blocks)).not.toContain('Tuiles');
    expect(texts(onlyComment.blocks)).toContain('BÂTIMENT A');
  });

  it('imprime les photos d’une question sous son paragraphe : légende saisie, sinon libellé de la question (remarque 1)', () => {
    const i = model.blocks.findIndex((b) => plain(b).startsWith('- État des tuiles'));
    const grid = model.blocks[i + 1] as Extract<Block, { type: 'photos' }>;
    expect(grid.type).toBe('photos');
    expect(grid.photos.map((p) => [p.number, p.caption])).toEqual([[1, 'Souche'], [2, 'État des tuiles']]);
    expect(grid.photos.some((p) => 'ref' in p)).toBe(false);
    // la synthèse de la fiche vient après toutes les photos (remarque 15)
    expect(model.blocks.findIndex((b) => plain(b).includes('encombré'))).toBeGreaterThan(i + 1);
  });

  it('une question sans réponse mais avec des photos : sa ligne de renvoi, puis ses photos, sous son sous-titre', () => {
    const m = buildReport(input({
      answers: [answer('bat-a', 'commentaires', { value: 'RAS' })],
      photos: [photo({ id: 'x', instanceId: 'bat-a', itemId: 'couv-patho' })],
    }));
    const start = m.blocks.findIndex((b) => plain(b) === 'BÂTIMENT A');
    expect(plain(m.blocks[start + 1])).toBe('Tuiles');
    expect(plain(m.blocks[start + 2])).toBe('- Pathologies — photo 1');
    expect(m.blocks[start + 3]).toMatchObject({ type: 'photos', photos: [{ photoId: 'x', caption: 'Pathologies' }] });
  });

  it('ouvre chaque fiche par ses plans et croquis, puis ses vues d’ensemble (remarque 16)', () => {
    const m = buildReport(input({ photos: [
      ...photos,
      photo({ id: 'vue', number: 4, instanceId: 'generalites', itemId: 'gen-plan' }),
      photo({ id: 'planA', number: 5, instanceId: 'bat-a', itemId: 'couv-patho', kind: 'plan' }),
      photo({ id: 'cro', number: 6, instanceId: 'bat-a', itemId: 'couv-etat', kind: 'sketch' }),
    ] }));
    const after = (title: string) => {
      const start = m.blocks.findIndex((b) => plain(b) === title);
      return m.blocks.slice(start + 1, start + 4).map((b) => (b.type === 'plan' ? `plan:${b.photo.photoId}`
        : b.type === 'photos' ? `photos:${b.photos.map((p) => p.photoId).join()}` : plain(b).slice(0, 7)));
    };
    expect(after('GÉNÉRALITÉS')).toEqual(['plan:plan1', 'photos:vue', '- Temps']);
    expect(after('BÂTIMENT A')).toEqual(['plan:cro', 'plan:planA', 'Tuiles']);
    expect(m.photoNumbers).toMatchObject({ vue: 1, ph1: 2, ph2: 3 });
  });

  describe('sommaire (remarque 13)', () => {
    const toc = model.blocks.find((b) => b.type === 'toc') as Extract<Block, { type: 'toc' }>;

    it('suit la page de garde et son encadré « Légende »', () => {
      const i = model.blocks.indexOf(toc);
      expect(model.blocks[i - 1].type).toBe('box');
      expect(toc.title).toBe('SOMMAIRE');
    });

    it('liste chapitres et sous-chapitres, puis l’annexe, et à part les plans', () => {
      expect(toc.entries.map((e) => [e.level, e.text])).toEqual([
        [1, 'GÉNÉRALITÉS'], [1, 'DIAGNOSTIC COUVERTURE'], [2, 'BÂTIMENT A'], [1, 'DIAGNOSTIC FAÇADES'], [2, 'FAÇADE NORD'],
        [1, 'CONCLUSION'], [1, 'SYNTHÈSE DES DÉSORDRES'], [1, 'RÉCAPITULATIF DES TRAVAUX ET ÉCHÉANCES'], [1, 'ANNEXE – LEXIQUE'],
      ]);
      expect(toc.plansTitle).toBe('LISTE DES PLANS');
      expect(toc.plans.map((e) => e.text)).toEqual(['Plan 1 — Plan de masse']);
    });

    it('chaque entrée renvoie à un bloc ancré, une seule fois', () => {
      const anchors = model.blocks.flatMap((b) => ('anchor' in b && b.anchor ? [b.anchor] : []));
      expect(new Set(anchors).size).toBe(anchors.length);
      for (const e of [...toc.entries, ...toc.plans]) expect(anchors).toContain(e.anchor);
    });

    it('absent si la configuration ne le demande pas', () => {
      const without = buildReport(input({ config: { ...config, blocks: config.blocks.filter((b) => b !== 'toc') } }));
      expect(without.blocks.some((b) => b.type === 'toc')).toBe(false);
    });
  });

  it('imprime les plans en pleine largeur avec la légende des seules couleurs « de sens » (ni pastille, ni texte)', () => {
    const plan = model.blocks.find((b) => b.type === 'plan') as Extract<Block, { type: 'plan' }>;
    expect(plan.photo.number).toBe(1); // « Plan 1 » : suite propre aux plans
    expect(plan.legend).toEqual([{ color: '#ff0000', label: 'Fissure structurelle' }]);
  });

  it('rédige commentaires et préconisations avec leur échéance', () => {
    expect(all).toContain('Commentaires :');
    expect(all).toContain('Chéneau* encombré.');
    expect(all).toContain('Démousser la couverture (moyen terme)');
  });

  it('met en gras l’entrée des paragraphes de conclusion', () => {
    const p = model.blocks.find((b) => plain(b).startsWith('Fissures importantes')) as Extract<Block, { type: 'paragraph' }>;
    expect(p.runs[0]).toMatchObject({ text: 'Fissures importantes -', bold: true });
    expect(all).toContain('Végétation à contenir.');
  });

  it('synthétise les désordres et les travaux par échéance, sécurité en premier', () => {
    // tableau (lot 7e) : sans n° de photos (remarque 20), préconisation non rattachée absente
    expect(cells(tableOf(model.blocks)!)).toEqual([['1', 'Bâtiment A / État des tuiles', 'Tuiles poreuses sous les chevrons*', 'Court terme', '', '']]);
    const iWorks = all.indexOf('RÉCAPITULATIF DES TRAVAUX ET ÉCHÉANCES');
    expect(all.slice(iWorks + 1, iWorks + 7)).toEqual([
      'Mesures de sécurité à court terme', 'Surveiller la marquise (immédiat) — Bâtiment A',
      'Court terme', 'Reprendre le chéneau* — Bâtiment A',
      'Moyen terme', 'Démousser la couverture — Bâtiment A',
    ]);
    const none = buildReport(input({ answers: [] }));
    expect(texts(none.blocks)).toContain('Aucun désordre relevé.');
    // sans désordre : ni tableau ni changement de format
    expect(none.blocks.some((b) => b.type === 'table' || b.type === 'pageFormat')).toBe(false);
  });

  describe('synthèse des désordres en tableau A3 paysage (lot 7e, remarque 10)', () => {
    const linked = [
      ...answers.filter((a) => !(a.instanceId === 'bat-a' && ['couv-etat', 'preconisations'].includes(a.itemId))),
      answer('bat-a', 'couv-etat', { value: 'mauvais', observation: 'Tuiles poreuses sous les chevrons', defect: { urgency: 'short' },
        extra: [{ id: 'o2', text: 'Rive gauche : lattis pourri.', defect: { urgency: 'immediate' } }] }),
      answer('bat-a', 'preconisations', { value: [
        { id: 'a1', text: 'Démousser la couverture', urgency: 'medium', defect: { itemId: 'couv-etat', obsId: 'main' } },
        { id: 'a2', text: 'Reprendre le chéneau', urgency: 'short' },
        { id: 'a3', text: 'Remplacer le lattis', urgency: 'immediate', defect: { itemId: 'couv-etat', obsId: 'o2' } },
        { id: 'a4', text: 'Reprendre la rive', urgency: 'short', defect: { itemId: 'couv-etat', obsId: 'o2' } },
      ] }),
    ];
    const m = buildReport(input({ answers: linked }));
    const iHeading = m.blocks.findIndex((b) => plain(b) === 'SYNTHÈSE DES DÉSORDRES');
    const table = tableOf(m.blocks)!;

    it('chapitre seul en A3 paysage, puis retour au format du rapport', () => {
      expect(m.blocks[iHeading - 1]).toEqual({ type: 'pageFormat', format: 'A3-landscape' });
      expect(m.blocks[iHeading + 1]).toBe(table);
      expect(m.blocks[iHeading + 2]).toEqual({ type: 'pageFormat', format: 'A4' });
      expect(m.blocks.filter((b) => b.type === 'pageFormat').length).toBe(2);
    });

    it('6 colonnes : n°, localisation, observation, urgence du désordre, préconisation, échéance', () => {
      expect(table.columns.map((c) => c.title)).toEqual(['N°', 'Localisation et dénomination', 'Observation', 'Urgence', 'Préconisation', 'Échéance']);
      expect(table.columns.reduce((s, c) => s + c.width, 0)).toBeCloseTo(1);
    });

    it('une ligne par désordre, triées par urgence ; ses préconisations en sous-lignes, 4 premières cellules fusionnées', () => {
      expect(cells(table)).toEqual([
        ['1', 'Bâtiment A / État des tuiles', 'Rive gauche : lattis pourri.', 'Immédiat', 'Remplacer le lattis', 'Immédiat'],
        ['Reprendre la rive', 'Court terme'],
        ['2', 'Bâtiment A / État des tuiles', 'Tuiles poreuses sous les chevrons*', 'Court terme', 'Démousser la couverture', 'Moyen terme'],
      ]);
      expect(table.rows[0].map((c) => c.rowSpan ?? 1)).toEqual([2, 2, 2, 2, 1, 1]);
      expect(table.rows[2].every((c) => (c.rowSpan ?? 1) === 1)).toBe(true);
      // fiche en gras, puis la question
      expect(table.rows[0][1].paragraphs[0][0]).toMatchObject({ text: 'Bâtiment A', bold: true });
    });

    it('la préconisation libre reste au récapitulatif des travaux', () => {
      const t = texts(m.blocks);
      expect(t).toContain('Reprendre le chéneau* — Bâtiment A');
      expect(cells(table).flat()).not.toContain('Reprendre le chéneau*');
    });
  });

  it('encadré « Légende » en fin de page de garde : urgences définies une fois, note de l’astérisque (remarque 14)', () => {
    const iBox = model.blocks.findIndex((b) => b.type === 'box');
    const box = model.blocks[iBox] as Extract<Block, { type: 'box' }>;
    expect(box.title).toBe('Légende');
    const lines = box.paragraphs.map((runs) => runs.map((r) => r.text).join(''));
    expect(lines).toEqual([
      '* Mots définis en annexe',
      'Immédiat : action dans les prochaines semaines',
      'Court terme : à prévoir dans le cadre des travaux',
      'Moyen terme : à faire dans les 5 ans',
      'À surveiller : action si l’état de dégradation évolue',
    ]);
    expect(box.paragraphs[1][0]).toMatchObject({ text: 'Immédiat', bold: true });
    // avant le premier chapitre, et plus de ligne de définitions dans les récapitulatifs
    expect(iBox).toBeLessThan(model.blocks.findIndex((b) => plain(b) === 'GÉNÉRALITÉS'));
    expect(all.some((t) => t.startsWith('Immédiat : action dans les prochaines semaines ·'))).toBe(false);
    expect(all).not.toContain('* Mots définis en annexe');
    // sans mot du lexique, l’encadré ne garde que les urgences
    const noAnnex = buildReport(input({ lexicon: undefined })).blocks.find((b) => b.type === 'box') as Extract<Block, { type: 'box' }>;
    expect(noAnnex.paragraphs.length).toBe(4);
  });

  it('n’imprime plus de reportage photographique : les images rattachées à aucune question sont omises (remarque 19)', () => {
    const m = buildReport(input({ photos: [...photos, photo({ id: 'g1', number: 9 }), photo({ id: 'g2', number: 1, kind: 'plan' })] }));
    expect(texts(m.blocks)).not.toContain('REPORTAGE PHOTOGRAPHIQUE');
    expect(m.photoIds).not.toContain('g1');
    expect(m.photoIds).not.toContain('g2');
  });

  it('lexique : astérisques, note de couverture et annexe en images (lot 7f) ; rien sans image', () => {
    expect(model.lexiconTerms).toEqual(['chevron', 'chenau']);
    expect(all).toContain('Chéneau* encombré.'); // « encombré » n'a pas d'image : pas d'astérisque
    expect(model.blocks.at(-1)).toMatchObject({ type: 'annex', images: ['img-1', 'img-2'] });
    const used = buildReport(input({ config: { ...config, lexicon: { mark: 'every', annex: 'used' } } }));
    expect(used.blocks.at(-1)).toMatchObject({ type: 'annex', images: ['img-2'] });
    const noAnnex = buildReport(input({ lexicon: compileLexicon({ ...lexicon, images: [] }) }));
    expect(texts(noAnnex.blocks).join(' ')).not.toContain('*');
    expect(noAnnex.blocks.some((b) => b.type === 'annex')).toBe(false);
  });

  describe('visite de mise à jour', () => {
    const rev0: Visit = { ...visit, id: 'v0', revision: 0, fields: { 'date-visite': '2026-09-17T13:30' }, status: 'closed' };
    const rev1: Visit = { ...visit, id: 'v1b', revision: 1, reason: 'suite à curage', fields: { 'date-visite': '2026-10-23T09:00' }, status: 'closed' };
    const rev2: Visit = { ...visit, id: 'v2', revision: 2, reason: 'suite aux sondages', fields: { 'date-visite': '2026-11-05T10:00' } };
    const temoin = (h: number, v: number) => [{ id: 't1', point: 'Témoin 1', values: [h, v] }];
    const current: Answer[] = [
      answer('bat-a', 'couv-etat', {
        visitId: 'v2', value: 'mauvais', observation: 'Tuiles poreuses. Lattis pourri après curage.', changedInRevision: 2,
        inherited: { value: 'mauvais', observation: 'Tuiles poreuses.', changedInRevision: 1 },
        baseline: { value: 'moyen', observation: 'Tuiles poreuses.' },
      }),
      answer('bat-a', 'couv-type', {
        visitId: 'v2', value: '2-pans', changedInRevision: 1, inherited: { value: '2-pans', observation: '', changedInRevision: 1 },
      }),
      answer('bat-a', 'preconisations', {
        visitId: 'v2', changedInRevision: 2,
        value: [{ id: 'a1', text: 'Démousser', urgency: 'medium' }, { id: 'a2', text: 'Reprendre le lattis', urgency: 'short' }],
        inherited: { value: [{ id: 'a1', text: 'Démousser', urgency: 'medium' }], observation: '', changedInRevision: 0 },
        baseline: { value: [{ id: 'a1', text: 'Démousser', urgency: 'medium' }], observation: '' },
      }),
      answer('nord', 'fac-temoins', { visitId: 'v2', value: temoin(2, -1), changedInRevision: 1 }),
    ];
    const history = [
      { visit: rev0, answers: [answer('nord', 'fac-temoins', { visitId: 'v0', value: temoin(0, -3) })] },
      { visit: rev1, answers: [answer('nord', 'fac-temoins', { visitId: 'v1b', value: temoin(2, -1), changedInRevision: 1 })] },
    ];
    const build = (mode: 'latest' | 'all') => buildReport(input({
      visit: rev2, answers: current, photos: [], history, config: { ...config, revisionHighlight: mode },
    }));
    const para = (m: ReturnType<typeof build>, start: string) =>
      m.blocks.find((b) => plain(b).startsWith(start)) as Extract<Block, { type: 'paragraph' }>;
    const violet = (p: Extract<Block, { type: 'paragraph' }>) => p.runs.filter((r) => r.revised).map((r) => r.text).join('|');

    it('« dernière mise à jour » : seul le texte ajouté dans cette révision est en violet', () => {
      const m = build('latest');
      expect(violet(para(m, '- État des tuiles'))).toBe(' Lattis pourri après curage.');
      expect(violet(para(m, '- Types de couverture'))).toBe('');
      expect(violet(para(m, 'Reprendre le lattis'))).toBe('Reprendre le lattis (court terme)');
      expect(violet(para(m, 'Démousser'))).toBe('');
    });

    it('« toutes les mises à jour » : comparaison avec la visite initiale', () => {
      const m = build('all');
      expect(violet(para(m, '- État des tuiles'))).toBe('Mauvais| Lattis pourri après curage.');
      expect(violet(para(m, '- Types de couverture'))).toBe('2 pans');
    });

    it('page de garde : dates des mises à jour, en violet', () => {
      const m = build('all');
      const dates = para(m, '17/09/2026');
      expect(plain(dates)).toBe('17/09/2026 – Mise à jour suite à curage le 23/10/2026 – Mise à jour suite aux sondages le 05/11/2026');
      expect(violet(dates)).toBe(' – Mise à jour suite à curage le 23/10/2026| – Mise à jour suite aux sondages le 05/11/2026');
    });

    it('témoins de fissure : historique daté des relevés', () => {
      const line = plain(para(build('latest'), '- Témoins de fissure'));
      expect(line).toBe('- Témoins de fissure : Témoin 1 : H 0 mm ; V -3 mm (17/09/2026), puis H 2 mm ; V -1 mm (23/10/2026)');
    });
  });

  it('numérote les images dans l’ordre des pages, quel que soit leur numéro de création', () => {
    const shuffled: Photo[] = [
      photo({ id: 'f1', number: 1, instanceId: 'nord', itemId: 'fac-pente' }),
      photo({ id: 'b1', number: 2, instanceId: 'bat-a', itemId: 'couv-patho' }),
      photo({ id: 'a1', number: 3, instanceId: 'bat-a', itemId: 'couv-etat' }),
      photo({ id: 'g1', number: 4 }),
      photo({ id: 'pl', number: 5, instanceId: 'nord', itemId: 'fac-pente', kind: 'plan' }),
      photo({ id: 'pm', number: 6, instanceId: 'generalites', itemId: 'gen-plan', kind: 'plan' }),
    ];
    const m = buildReport(input({ photos: shuffled }));
    const seen: { kind: string; number: number }[] = [];
    for (const b of m.blocks) {
      if (b.type === 'photos') seen.push(...b.photos);
      if (b.type === 'plan') seen.push(b.photo);
    }
    expect(seen.filter((p) => p.kind === 'photo').map((p) => p.number)).toEqual([1, 2, 3]); // g1, non rattachée, n'est plus imprimée
    expect(seen.filter((p) => p.kind === 'plan').map((p) => p.number)).toEqual([1, 2]);
    // renvois du texte cohérents avec les légendes
    expect(texts(m.blocks).find((t) => t.startsWith('- État des tuiles'))).toMatch(/— photo 1$/);
    expect(texts(m.blocks).find((t) => t.startsWith('- Pathologies'))).toMatch(/— photo 2$/);
    expect(m.photoNumbers).toMatchObject({ a1: 1, b1: 2, f1: 3, g1: 4, pm: 1, pl: 2 });
  });

  describe('repère « À sonder »', () => {
    const probed = [
      ...answers,
      answer('bat-a', 'couv-patho', { value: ['mousse'], observation: 'Lattis à vérifier', probe: true }),
      answer('nord', 'fac-humidite', { observation: 'Remontées en pied de mur', probe: true, defect: { urgency: 'monitor' } }),
    ];
    const m = buildReport(input({ answers: probed }));
    const all2 = texts(m.blocks);

    it('ajoute « — À sonder » à la ligne de l’item, après le désordre', () => {
      expect(all2.find((t) => t.startsWith('- Pathologies'))).toBe('- Pathologies : Mousse. Lattis à vérifier — À sonder');
      expect(all2.find((t) => t.startsWith('- Humidité du mur'))).toBe('- Humidité du mur : Remontées en pied de mur — Désordre (à surveiller) — À sonder');
    });

    it('récapitule les sondages entre la synthèse des désordres et le récapitulatif des travaux (remarque 21)', () => {
      const i = all2.indexOf('RÉCAPITULATIF DES SONDAGES À RÉALISER');
      expect(i).toBeGreaterThan(all2.indexOf('SYNTHÈSE DES DÉSORDRES'));
      expect(i).toBeLessThan(all2.indexOf('RÉCAPITULATIF DES TRAVAUX ET ÉCHÉANCES'));
      expect(all2.slice(i + 1, i + 3)).toEqual([
        'Bâtiment A — Pathologies : Lattis à vérifier',
        'Façade nord — Humidité du mur : Remontées en pied de mur',
      ]);
      const heading = m.blocks.find((b) => plain(b) === 'RÉCAPITULATIF DES SONDAGES À RÉALISER');
      expect(heading).toMatchObject({ type: 'heading', level: 1 });
    });

    it('omet la liste sans repère', () => {
      expect(all.some((t) => t.includes('SONDAGES'))).toBe(false);
    });
  });

  describe('plusieurs observations par item', () => {
    const multi = answers.map((a) => (a.itemId === 'couv-etat' && a.instanceId === 'bat-a'
      ? { ...a, extra: [
        { id: 'o2', text: 'Rive gauche : lattis pourri.', defect: { urgency: 'immediate' as const }, probe: true as const },
        { id: 'o3', text: '' },
      ] }
      : a));
    const m = buildReport(input({ answers: multi }));
    const t = texts(m.blocks);

    it('imprime chaque observation suivante à la ligne, sans retrait, avec ses repères (remarque 18)', () => {
      const i = t.findIndex((x) => x.startsWith('- État des tuiles'));
      expect(t[i]).toBe('- État des tuiles : Mauvais. Tuiles poreuses sous les chevrons* — Désordre (court terme) — photos 1, 2');
      expect(t[i + 1]).toBe('Rive gauche : lattis pourri. — Désordre (immédiat) — À sonder');
      const p = m.blocks.find((b) => plain(b) === t[i + 1]) as Extract<Block, { type: 'paragraph' }>;
      expect(p.indent ?? 0).toBe(0);
    });

    it('une entrée par observation dans la synthèse des désordres et les sondages', () => {
      expect(cells(tableOf(m.blocks)!).map((r) => r.slice(0, 4))).toEqual([
        ['1', 'Bâtiment A / État des tuiles', 'Rive gauche : lattis pourri.', 'Immédiat'],
        ['2', 'Bâtiment A / État des tuiles', 'Tuiles poreuses sous les chevrons*', 'Court terme'],
      ]);
      const iProbes = t.indexOf('RÉCAPITULATIF DES SONDAGES À RÉALISER');
      expect(t[iProbes + 1]).toBe('Bâtiment A — État des tuiles : Rive gauche : lattis pourri. (photos 1, 2)');
    });

    it('mise à jour : seule l’observation ajoutée passe en violet', () => {
      const rev: Visit = { ...visit, id: 'v2', revision: 1, reason: 'suite à curage' };
      const current = answer('bat-a', 'couv-etat', {
        visitId: 'v2', value: 'mauvais', observation: 'Tuiles poreuses.', changedInRevision: 1,
        extra: [{ id: 'o2', text: 'Lattis sain.' }, { id: 'o3', text: 'Noue percée.' }],
        inherited: { value: 'mauvais', observation: 'Tuiles poreuses.', changedInRevision: 0, extra: [{ id: 'o2', text: 'Lattis sain.' }] },
        baseline: { value: 'mauvais', observation: 'Tuiles poreuses.', extra: [{ id: 'o2', text: 'Lattis sain.' }] },
      });
      const r = buildReport(input({ visit: rev, answers: [current], photos: [], history: [] }));
      const para = (s: string) => r.blocks.find((b) => plain(b).startsWith(s)) as Extract<Block, { type: 'paragraph' }>;
      expect(para('Lattis sain.').runs.some((x) => x.revised)).toBe(false);
      expect(para('Noue percée.').runs.filter((x) => x.revised).map((x) => x.text).join('')).toBe('Noue percée.');
    });
  });

  it('liste les photos à préparer et nomme le fichier', () => {
    expect(model.photoIds.sort()).toEqual(['ph1', 'ph2', 'plan1']);
    expect(model.fileBaseName).toBe('2026-10-001 PROJET MAISON DES TILLEULS');
  });
});

describe('bibliothèque de plans non imprimée et plans de repérage (lot 7d)', () => {
  const t = resolveTemplate({
    ...template,
    sectionHeader: [{ id: 'reperage', label: 'Plans de repérage', type: 'photo', photoKind: 'plan', required: false, copyFromReference: true }],
    sections: template.sections.map((s) => (s.id === 'generalites' ? { ...s, print: false, header: false } : s)),
  });
  const copy = photo({
    id: 'copie', number: 4, instanceId: 'bat-a', itemId: 'reperage', kind: 'plan', blobId: 'b', sourceId: 'plan1',
    annotations: [{ id: 'b', kind: 'badge', x: 0.5, y: 0.5, n: 1, size: 0.03, color: '#0000FF', photoId: 'ph1' }],
  });
  const report = buildReport(input({ template: t, photos: [...photos, copy] }));

  it('n’imprime pas la bibliothèque', () => {
    const all = texts(report.blocks);
    expect(all.some((s) => s.includes('Couvert et sec'))).toBe(false);
    expect(all).not.toContain('GÉNÉRALITÉS');
  });

  it('imprime la copie en tête de sa fiche, avec la légende de la question par défaut, et dans la liste des plans', () => {
    const i = report.blocks.findIndex((b) => plain(b) === 'BÂTIMENT A');
    expect(report.blocks[i + 1]).toMatchObject({ type: 'plan', photo: { photoId: 'copie', caption: 'Plans de repérage' } });
    const toc = report.blocks.find((b) => b.type === 'toc');
    expect(toc && toc.type === 'toc' && toc.plans.map((p) => p.text).join('|')).toContain('Plans de repérage');
  });
});
