import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Answer, Photo, Project, Visit } from '../model/data';
import { Shape } from '../annotation/shapes';
import { ChecklistTemplate } from '../model/template';
import { compareVersions, isOpenProject, migrateProject, needsConfirmation, ProjectData } from './migrations';

// Lot 7c : reprise automatique des dossiers en cours vers le modèle 1.2.0 (décision G).

const target: ChecklistTemplate = JSON.parse(readFileSync(join(process.cwd(), 'public', 'templates', 'diagnostic-bati-ancien.json'), 'utf-8'));
const NOW = 1_000;

const project: Project = {
  id: 'p1', reference: '2026-11-004', fields: {}, templateId: 'diagnostic-bati-ancien', templateVersion: '1.1.1',
  templateSnapshot: { ...target, version: '1.1.1' }, legend: [], createdAt: 0, updatedAt: 0,
};

const instances = [
  { id: 'generalites', sectionId: 'generalites', label: 'Visite sur site — généralités', order: 0 },
  { id: 'salon', sectionId: 'pieces', label: 'Salon', order: 0 },
];
const visit = (id: string, revision: number, status: Visit['status']): Visit => ({
  id, projectId: 'p1', revision, fields: { 'date-visite': '2026-11-02T09:00' }, instances, conclusion: '', status,
  cursor: null, createdAt: 0, updatedAt: 0,
});

const answer = (visitId: string, instanceId: string, itemId: string, partial: Partial<Answer>): Answer => ({
  visitId, instanceId, itemId, value: null, observation: '', changedInRevision: 0, updatedAt: 0, ...partial,
});

const photo = (id: string, instanceId: string | null, itemId: string | null): Photo => ({
  id, projectId: 'p1', blobId: `b-${id}`, instanceId, itemId, kind: 'photo', number: 1, caption: '', order: 0,
  annotations: [], addedInRevision: 0, createdAt: 0, updatedAt: 0,
});

const data: ProjectData = {
  project,
  visits: [visit('v0', 0, 'closed'), visit('v1', 1, 'draft')],
  answers: [
    answer('v0', 'generalites', 'gen-preambule', { value: 'Maison de 1900.', observation: 'Visite partielle.' }),
    answer('v1', 'generalites', 'gen-preambule', { value: 'Maison de 1900.' }),
    answer('v0', 'salon', 'pie-thermique', { value: 'Linteau froid' }),
    answer('v1', 'salon', 'pie-thermique', {
      value: 'Pont thermique en linteau.', defect: { urgency: 'short' }, changedInRevision: 1,
      inherited: { value: 'Linteau froid', observation: '', changedInRevision: 0 },
    }),
    answer('v1', 'salon', 'pie-temperatures', {
      value: [{ id: 'r', point: 'Angle', values: [14] }], observation: 'Angle nord froid.',
      inherited: { value: [{ id: 'r', point: 'Angle', values: [14] }], observation: 'Angle nord froid.', changedInRevision: 0 },
    }),
    answer('v1', 'salon', 'pie-murs', { value: 'Pierre, 50 cm' }),
  ],
  photos: [photo('ph1', 'salon', 'pie-thermique'), photo('ph2', 'generalites', 'gen-preambule'), photo('ph3', 'salon', 'pie-murs')],
};

describe('reprise des dossiers en cours (lot 7c)', () => {
  const out = migrateProject(data, target, NOW, { confirmed: true })!;
  const key = (a: Pick<Answer, 'visitId' | 'instanceId' | 'itemId'>) => `${a.visitId}|${a.instanceId}|${a.itemId}`;
  const find = (visitId: string, itemId: string) => out.answers.find((a) => a.visitId === visitId && a.itemId === itemId);

  it('compare les versions et repère un dossier non clôturé', () => {
    expect(compareVersions('1.1.1', '1.2.0')).toBeLessThan(0);
    expect(compareVersions('1.10.0', '1.2.0')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    expect(isOpenProject(data.visits)).toBe(true);
    expect(isOpenProject([visit('v0', 0, 'closed'), visit('v1', 1, 'exported')])).toBe(false);
  });

  it('remplace le modèle du dossier par le modèle livré', () => {
    expect(out.project.templateVersion).toBe(target.version);
    expect(out.project.templateSnapshot).toEqual(target);
    expect(out.project.updatedAt).toBe(NOW);
  });

  it('préambule : texte et observation passent dans le champ de la visite, sur chaque visite (remarque 2)', () => {
    expect(out.visits.find((v) => v.id === 'v0')!.fields['preambule']).toBe('Maison de 1900.\n\nVisite partielle.');
    expect(out.visits.find((v) => v.id === 'v1')!.fields['preambule']).toBe('Maison de 1900.');
    expect(out.removed.map(key)).toEqual(expect.arrayContaining([
      'v0|generalites|gen-preambule', 'v1|generalites|gen-preambule', 'v0|salon|pie-thermique', 'v1|salon|pie-thermique',
    ]));
    expect(out.removed.length).toBe(4);
  });

  it('caméra thermique : en tête de l’observation de la question fusionnée, avec ses repères (remarque 26)', () => {
    const merged = find('v1', 'pie-temperatures')!;
    expect(merged.value).toEqual([{ id: 'r', point: 'Angle', values: [14] }]);
    expect(merged.observation).toBe('Pont thermique en linteau.\nAngle nord froid.');
    expect(merged.defect).toEqual({ urgency: 'short' });
    expect(merged.changedInRevision).toBe(1);
    // l'état repris suit la même règle : pas de faux passage en violet
    expect(merged.inherited?.observation).toBe('Linteau froid\nAngle nord froid.');
    // visite initiale sans relevé : la question fusionnée est créée
    expect(find('v0', 'pie-temperatures')).toMatchObject({ value: null, observation: 'Linteau froid' });
    // une réponse sans rapport n'est pas touchée
    expect(find('v1', 'pie-murs')).toBeUndefined();
  });

  it('photos : celles de la caméra thermique suivent la question fusionnée, celles du préambule vont dans les documents', () => {
    expect(out.photos.map((p) => [p.id, p.instanceId, p.itemId])).toEqual([
      ['ph1', 'salon', 'pie-temperatures'],
      ['ph2', null, 'documents-construction'],
    ]);
  });

  it('laisse tels quels un dossier clôturé, un dossier à jour et un autre modèle', () => {
    expect(migrateProject({ ...data, visits: [visit('v0', 0, 'closed')] }, target, NOW, { confirmed: true })).toBeNull();
    expect(migrateProject({ ...data, project: { ...project, templateVersion: '1.2.0', templateSnapshot: target } }, target, NOW, { confirmed: true })).toBeNull();
    expect(migrateProject({ ...data, project: { ...project, templateId: 'preparation-visite' } }, { ...target, templateId: 'preparation-visite' }, NOW, { confirmed: true })).toBeNull();
  });
});

describe('reprise 1.3.0 : plans de repérage copiés dans les fiches (lot 7d)', () => {
  const badge = (id: string, photoId?: string): Shape => ({ id, kind: 'badge', x: 0.5, y: 0.5, n: 1, size: 0.03, color: '#1F4E8C', ...(photoId ? { photoId } : {}) });
  const note: Shape = { id: 't', kind: 'text', x: 0.1, y: 0.1, text: 'Nord', size: 0.03, color: '#000000' };
  const rooms = [...instances, { id: 'cuisine', sectionId: 'pieces', label: 'Cuisine', order: 1 }];
  const v1: Visit = { ...visit('v1', 1, 'draft'), instances: rooms.map((i) => (i.id === 'salon' ? { ...i, referencePlanId: 'rdc' } : i)) };
  const plan = (id: string, partial: Partial<Photo>): Photo => ({ ...photo(id, 'generalites', 'gen-plans-niveaux'), kind: 'plan', ...partial });
  const d: ProjectData = {
    project: { ...project, templateVersion: '1.2.0', templateSnapshot: { ...target, version: '1.2.0' } },
    visits: [{ ...visit('v0', 0, 'closed'), instances: rooms }, v1],
    answers: [],
    photos: [
      plan('rdc', { number: 4, caption: 'RDC', addedInRevision: 1, annotations: [badge('bs', 'ph-salon'), badge('bc', 'ph-cuisine'), badge('libre'), note] }),
      plan('ancien', { number: 5, caption: '', addedInRevision: 0, order: 1, annotations: [badge('bo', 'ph-cuisine2')] }),
      { ...photo('ph-salon', 'salon', 'pie-murs'), number: 1, addedInRevision: 1 },
      { ...photo('ph-cuisine', 'cuisine', 'pie-murs'), number: 2, addedInRevision: 1 },
      { ...photo('ph-cuisine2', 'cuisine', 'pie-sols'), number: 3, addedInRevision: 0 },
      { ...photo('masse-vue', 'generalites', 'gen-photos-environnement'), number: 6 },
      plan('masse', { itemId: 'gen-plan-masse', number: 7, annotations: [badge('bm', 'masse-vue')] }),
    ],
  };
  let n = 0;
  const out = migrateProject(d, target, NOW, { confirmed: true, uuid: () => `new-${++n}` })!;
  const copies = out.photos.filter((p) => p.itemId === 'reperage');
  const copyOf = (instanceId: string, sourceId: string) => copies.find((p) => p.instanceId === instanceId && p.sourceId === sourceId)!;

  it('est proposée : rien sans accord', () => {
    expect(needsConfirmation(d, target)).toBe(true);
    expect(migrateProject(d, target, NOW)).toBeNull();
    expect(needsConfirmation({ ...d, visits: [visit('v0', 0, 'closed')] }, target)).toBe(false);
  });

  it('une copie par fiche et par plan où ses photos sont situées, avec ses seules pastilles', () => {
    expect(copies.map((p) => `${p.instanceId}:${p.sourceId}`).sort()).toEqual(['cuisine:ancien', 'cuisine:rdc', 'salon:rdc']);
    expect(copyOf('salon', 'rdc')).toMatchObject({
      blobId: 'b-rdc', kind: 'plan', caption: 'RDC', addedInRevision: 1, projectId: 'p1', createdAt: NOW,
    });
    expect(copyOf('salon', 'rdc').annotations.map((s) => s.id)).toEqual(['bs', 'libre', 't']);
    expect(copyOf('cuisine', 'rdc').annotations.map((s) => s.id)).toEqual(['bc', 'libre', 't']);
    // légende reprise du libellé de la question quand le plan n'en a pas
    expect(copyOf('cuisine', 'ancien').caption).toBe('Plans des niveaux');
    // numéros nouveaux, ordre dans la question
    expect(copies.map((p) => p.number).sort((a, b) => a - b)).toEqual([8, 9, 10]);
    expect(copies.filter((p) => p.instanceId === 'cuisine').map((p) => p.order).sort()).toEqual([0, 1]);
  });

  it('retire de l’original de la visite en cours les pastilles copiées ; un plan d’une visite close reste tel quel', () => {
    expect(out.photos.find((p) => p.id === 'rdc')!.annotations.map((s) => s.id)).toEqual(['libre', 't']);
    expect(out.photos.some((p) => p.id === 'ancien')).toBe(false);
  });

  it('une pastille d’une photo de la bibliothèque elle-même reste sur son plan', () => {
    expect(out.photos.some((p) => p.id === 'masse' || p.sourceId === 'masse')).toBe(false);
  });

  it('le plan de référence choisi suit sa copie', () => {
    const salon = out.visits.find((v) => v.id === 'v1')!.instances.find((i) => i.id === 'salon')!;
    expect(salon.referencePlanId).toBe(copyOf('salon', 'rdc').id);
    expect(out.project.templateVersion).toBe('1.3.0');
  });
});
