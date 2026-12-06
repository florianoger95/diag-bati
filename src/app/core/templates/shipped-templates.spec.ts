import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateTemplate } from './template-validator';
import { resolveTemplate } from './template-engine';

const dir = join(process.cwd(), 'public', 'templates');
const read = (file: string) => JSON.parse(readFileSync(join(dir, file), 'utf-8'));
const index: { templates: string[] } = read('index.json');

describe('modèles livrés', () => {
  it('le manifeste liste au moins les deux modèles', () => {
    expect(index.templates).toEqual(['diagnostic-bati-ancien.json', 'preparation-visite.json']);
  });

  for (const file of index.templates) {
    it(`${file} est valide`, () => {
      const result = validateTemplate(read(file));
      expect(result.errors).toEqual([]);
      expect(result.template?.templateId).toBe(file.replace('.json', ''));
    });
  }

  it('le diagnostic reprend les 8 fiches et leurs sections répétables', () => {
    const t = resolveTemplate(read('diagnostic-bati-ancien.json'));
    expect(t.sections.map((s) => s.id)).toEqual([
      'generalites', 'couverture', 'facades', 'environnement', 'sous-sols', 'interieur-general', 'pieces', 'combles',
    ]);
    const repeatable = t.sections.filter((s) => s.repeatable).map((s) => s.id);
    expect(repeatable).toEqual(['couverture', 'facades', 'pieces', 'combles']);
    // chaque fiche (sauf généralités) se termine par commentaires, préconisations, sécurité, entretien
    for (const s of t.sections.slice(1)) {
      expect(s.items.slice(-4).map((i) => i.role)).toEqual(['comment', 'recommendation', 'safety', 'maintenance']);
    }
  });
});

describe('modèle 1.2.0 du diagnostic (lot 7c)', () => {
  const t = resolveTemplate(read('diagnostic-bati-ancien.json'));
  const ids = (items: { id: string }[]) => items.map((i) => i.id);
  const section = (id: string) => t.sections.find((s) => s.id === id)!;
  const field = (id: string) => t.visitFields.find((f) => f.id === id)!;

  it('porte la version 1.3.0 (lot 7d)', () => {
    expect(t.version).toBe('1.3.0');
  });

  it('conditions de visite : relevés intérieurs, dates supplémentaires, préambule puis documents (remarques 2, 6, 7)', () => {
    expect(ids(t.visitFields)).toEqual([
      'date-visite', 'temperature-ext', 'hygrometrie-ext', 'temperature-int', 'hygrometrie-int', 'temps',
      'dates-supplementaires', 'preambule', 'documents-construction',
    ]);
    expect(field('preambule')).toMatchObject({ type: 'text', multiline: true, label: 'Préambule, remarques générales' });
    expect(field('documents-construction')).toMatchObject({ type: 'photo', photoKind: 'document' });
    expect(field('dates-supplementaires').measures).toMatchObject({ pointType: 'date' });
    expect(field('dates-supplementaires').measures!.columns.map((c) => c.unit)).toEqual(['°C', '% HR', '°C', '% HR']);
    // relevés : pas demandés pour les mises à jour
    expect(t.visitFields.filter((f) => f.firstVisitOnly).map((f) => f.id)).toEqual([
      'temperature-ext', 'hygrometrie-ext', 'temperature-int', 'hygrometrie-int', 'dates-supplementaires',
    ]);
    expect(ids(section('generalites').items)).not.toContain('gen-preambule');
  });

  it('mise à la terre après le compteur électrique, avec ses seuils (remarque 25)', () => {
    const items = section('interieur-general').items;
    const i = ids(items).indexOf('int-compteur-elec');
    expect(ids(items).slice(i + 1, i + 3)).toEqual(['int-terre', 'int-terre-impedance']);
    expect(items[i + 1]).toMatchObject({ type: 'boolean', whenFalse: { level: 'alert', message: 'Anomalie apparente de raccordement à la terre' } });
    expect(items[i + 2]).toMatchObject({ type: 'measures', measures: { columns: [{ unit: 'Ω' }] } });
    expect(items[i + 2].measures!.points).toBeUndefined();
    expect(items[i + 2].bands!.map((b) => [b.below, b.level])).toEqual([[95, 'ok'], [100, 'warn'], [undefined, 'alert']]);
  });

  it('pièces : caméra thermique et relevés de température en une question, juste avant « Autres » (remarque 26)', () => {
    const items = ids(section('pieces').items);
    expect(items).not.toContain('pie-thermique');
    expect(items.indexOf('pie-temperatures')).toBe(items.indexOf('pie-autres') - 1);
    const merged = section('pieces').items.find((i) => i.id === 'pie-temperatures')!;
    expect(merged.label).toBe('Caméra thermique et relevés de température (périphérie des fenêtres, angles, pieds de plancher)');
    expect(merged.observation).not.toBe(false);
  });
});

describe('modèle 1.3.0 du diagnostic : plans et photos de référence (lot 7d)', () => {
  const t = resolveTemplate(read('diagnostic-bati-ancien.json'));
  const section = (id: string) => t.sections.find((s) => s.id === id)!;

  it('bibliothèque « Plans et photos de référence » non imprimée, sans en-tête ni pied (remarque 3)', () => {
    const g = section('generalites');
    expect(g).toMatchObject({ label: 'Plans et photos de référence', print: false, header: false, footer: false });
    expect(g.items.filter((i) => i.type === 'photo').map((i) => i.id)).toEqual([
      'gen-plan-masse', 'gen-plan-toiture', 'gen-plans-facades', 'gen-plan-sous-sol', 'gen-plans-niveaux', 'gen-plans-pieces',
      'gen-plan-combles', 'gen-plans-coupe', 'gen-photos-environnement', 'gen-photos-facades',
    ]);
    expect(g.items.find((i) => i.id === 'gen-plans-pieces')).toMatchObject({ label: 'Plans ou photos des pièces', photoKind: 'plan' });
    expect(g.items.find((i) => i.id === 'gen-plans-facades')!.label).toBe('Plans ou photos des façades');
    expect(g.items.find((i) => i.id === 'gen-plan-toiture')!.label).toBe('Plans des toitures');
  });

  it('chaque fiche imprimée commence par « Plans de repérage », copiables depuis la bibliothèque (remarque 4)', () => {
    for (const s of t.sections.slice(1)) {
      expect(s.items[0]).toMatchObject({
        id: 'reperage', label: 'Plans de repérage', type: 'photo', photoKind: 'plan', copyFromReference: true, fromHeader: true,
      });
      expect(s.referencePlan!.items[0]).toBe('reperage');
    }
    expect(section('generalites').items.some((i) => i.fromHeader)).toBe(false);
    expect(section('pieces').referencePlan).toMatchObject({ choose: true });
    expect(section('pieces').referencePlan!.items).toContain('gen-plans-pieces');
  });
});
