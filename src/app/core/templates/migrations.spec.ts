import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Answer, Photo, Project, Visit } from '../model/data';
import { ChecklistTemplate } from '../model/template';
import { compareVersions, isOpenProject, migrateProject, ProjectData } from './migrations';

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
  const out = migrateProject(data, target, NOW)!;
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
    expect(out.project.templateVersion).toBe('1.2.0');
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
    expect(migrateProject({ ...data, visits: [visit('v0', 0, 'closed')] }, target, NOW)).toBeNull();
    expect(migrateProject({ ...data, project: { ...project, templateVersion: '1.2.0', templateSnapshot: target } }, target, NOW)).toBeNull();
    expect(migrateProject({ ...data, project: { ...project, templateId: 'preparation-visite' } }, { ...target, templateId: 'preparation-visite' }, NOW)).toBeNull();
  });
});
