import { describe, expect, it } from 'vitest';
import { sampleTemplate } from '../testing/fixtures';
import { Answer, Visit } from '../model/data';
import { ChecklistTemplate } from '../model/template';
import { validateTemplate } from './template-validator';
import {
  collectActions,
  collectDefects,
  collectProbes,
  defectsWithActions,
  instanceDefects,
  linkActions,
  instanceProgress,
  isProbeRelated,
  observationsOf,
  isAnswered,
  interpretation,
  isOutOfRange,
  missingRequired,
  resolveTemplate,
  sectionItems,
  visitOverview,
} from './template-engine';

function answer(instanceId: string, itemId: string, partial: Partial<Answer>): Answer {
  return {
    visitId: 'v1', instanceId, itemId, value: null, observation: '',
    changedInRevision: 0, updatedAt: 0, ...partial,
  };
}

function visitWith(instances: Visit['instances']): Visit {
  return {
    id: 'v1', projectId: 'p1', revision: 0, fields: {}, instances, conclusion: '',
    status: 'draft', cursor: null, createdAt: 0, updatedAt: 0,
  };
}

describe('validateTemplate', () => {
  it('accepte un modèle correct', () => {
    const result = validateTemplate(sampleTemplate());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('refuse un objet qui n’est pas un modèle', () => {
    expect(validateTemplate(null).ok).toBe(false);
    expect(validateTemplate({ templateId: 'x' }).ok).toBe(false);
  });

  it('signale les identifiants d’items en double, y compris avec le pied de section', () => {
    const t = sampleTemplate();
    t.sections[1].items.push({ id: 'couv-etat', label: 'Doublon', type: 'text', required: false });
    t.sections[2].items.push({ id: 'commentaires', label: 'Conflit pied', type: 'text', required: false });
    const result = validateTemplate(t);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('couv-etat');
    expect(result.errors.join('\n')).toContain('commentaires');
  });

  it('signale les sections en double, les types inconnus et les optionSets absents', () => {
    const t = sampleTemplate() as ChecklistTemplate;
    t.sections.push({ ...t.sections[0], items: [] });
    (t.sections[1].items[1] as { type: string }).type = 'radio';
    t.sections[1].items[2].options = 'inexistant';
    const errors = validateTemplate(t).errors.join('\n');
    expect(errors).toContain('generalites');
    expect(errors).toContain('radio');
    expect(errors).toContain('inexistant');
  });

  it('exige des options pour enum/multi et une config pour measures', () => {
    const t = sampleTemplate();
    t.sections[1].items[3].options = [];
    delete t.sections[2].items[1].measures;
    const errors = validateTemplate(t).errors.join('\n');
    expect(errors).toContain('couv-patho');
    expect(errors).toContain('fac-humidite');
  });

  it('vérifie que le plan de référence désigne un item plan', () => {
    const t = sampleTemplate();
    t.sections[1].referencePlan = { items: ['gen-plan'] };
    expect(validateTemplate(t).ok).toBe(true);
    t.sections[1].referencePlan = { items: ['couv-etat', 'inconnu'] };
    const errors = validateTemplate(t).errors.join('\n');
    expect(errors).toContain('couv-etat');
    expect(errors).toContain('inconnu');
  });

  it('accepte un plan de référence pris dans l’en-tête de section, refuse un doublon (lot 7d)', () => {
    const t = sampleTemplate();
    t.sectionHeader = [{ id: 'reperage', label: 'Plans de repérage', type: 'photo', photoKind: 'plan', required: false }];
    t.sections[1].referencePlan = { items: ['reperage', 'gen-plan'] };
    expect(validateTemplate(t).errors).toEqual([]);
    t.sectionHeader.push({ id: 'gen-temps', label: 'Doublon', type: 'text', required: false });
    expect(validateTemplate(t).errors.join('\n')).toContain('gen-temps');
  });

  it('vérifie le format de templateId et de version', () => {
    const t = sampleTemplate();
    t.templateId = 'Mon Modèle';
    t.version = 'v1';
    const errors = validateTemplate(t).errors.join('\n');
    expect(errors).toContain('templateId');
    expect(errors).toContain('version');
  });
});

describe('resolveTemplate', () => {
  const resolved = resolveTemplate(sampleTemplate());

  it('remplace les références d’optionSet par les options', () => {
    const etat = resolved.sections[1].items.find((i) => i.id === 'couv-etat')!;
    expect(etat.options?.map((o) => o.value)).toEqual(['bon', 'moyen', 'mauvais']);
  });

  it('ajoute le pied de section sauf si footer: false', () => {
    expect(resolved.sections[0].items.map((i) => i.id)).toEqual(['gen-temps', 'gen-plan']);
    const couv = resolved.sections[1].items;
    expect(couv.slice(-3).map((i) => i.id)).toEqual(['commentaires', 'preconisations', 'securite']);
    expect(couv.slice(-3).every((i) => i.fromFooter)).toBe(true);
  });

  it('ajoute l’en-tête de section en tête des fiches, sauf si header: false (lot 7d)', () => {
    const t = sampleTemplate();
    const r = resolveTemplate({
      ...t,
      sectionHeader: [{ id: 'reperage', label: 'Plans de repérage', type: 'photo', photoKind: 'plan', required: false }],
      sections: t.sections.map((s) => (s.id === 'generalites' ? { ...s, header: false } : s)),
    });
    expect(r.sections[0].items.map((i) => i.id)).toEqual(['gen-temps', 'gen-plan']);
    expect(r.sections[1].items[0]).toMatchObject({ id: 'reperage', fromHeader: true });
    expect(r.sections[1].items.at(-1)!.fromFooter).toBe(true);
  });

  it('n’altère pas le modèle d’origine', () => {
    const t = sampleTemplate();
    resolveTemplate(t);
    expect(t.sections[1].items[2].options).toBe('etat');
  });

  it('sectionItems renvoie les items d’une section par son id', () => {
    expect(sectionItems(resolved, 'facades').map((i) => i.id)).toContain('fac-pente');
    expect(sectionItems(resolved, 'inconnue')).toEqual([]);
  });
});

describe('isAnswered', () => {
  const resolved = resolveTemplate(sampleTemplate());
  const item = (id: string) => resolved.sections.flatMap((s) => s.items).find((i) => i.id === id)!;

  it('ne compte jamais un heading', () => {
    expect(isAnswered(item('couv-titre'), answer('c', 'couv-titre', { observation: 'x' }))).toBe(false);
  });

  it('gère chaque type de valeur', () => {
    expect(isAnswered(item('couv-gouttiere'), answer('c', 'x', { value: false }))).toBe(true);
    expect(isAnswered(item('couv-gouttiere'), answer('c', 'x', { value: null }))).toBe(false);
    expect(isAnswered(item('couv-etat'), answer('c', 'x', { value: 'bon' }))).toBe(true);
    expect(isAnswered(item('couv-type'), answer('c', 'x', { value: '__autre', other: '' }))).toBe(false);
    expect(isAnswered(item('couv-type'), answer('c', 'x', { value: '__autre', other: 'Mansart' }))).toBe(true);
    expect(isAnswered(item('couv-patho'), answer('c', 'x', { value: [] }))).toBe(false);
    expect(isAnswered(item('couv-patho'), answer('c', 'x', { value: ['mousse'] }))).toBe(true);
    expect(isAnswered(item('gen-temps'), answer('g', 'x', { value: '   ' }))).toBe(false);
    expect(isAnswered(item('fac-pente'), answer('f', 'x', { value: 0 }))).toBe(true);
    expect(isAnswered(item('fac-humidite'), answer('f', 'x', {
      value: [{ id: 'r', point: '0 m', values: [null] }],
    }))).toBe(false);
    expect(isAnswered(item('fac-humidite'), answer('f', 'x', {
      value: [{ id: 'r', point: '0 m', values: [7.5] }],
    }))).toBe(true);
    expect(isAnswered(item('preconisations'), answer('c', 'x', {
      value: [{ id: 'a', text: 'Nettoyer le chéneau', urgency: 'short' }],
    }))).toBe(true);
  });

  it('considère une observation seule comme une réponse', () => {
    expect(isAnswered(item('couv-etat'), answer('c', 'x', { observation: 'Non visible' }))).toBe(true);
  });

  it('renvoie faux sans réponse', () => {
    expect(isAnswered(item('couv-etat'), undefined)).toBe(false);
  });
});

describe('progression, obligatoires, désordres, actions', () => {
  const resolved = resolveTemplate(sampleTemplate());
  const visit = visitWith([
    { id: 'generalites', sectionId: 'generalites', label: 'Généralités', order: 0 },
    { id: 'bat-a', sectionId: 'couverture', label: 'Bâtiment A', order: 1 },
    { id: 'nord', sectionId: 'facades', label: 'Nord', order: 2 },
  ]);
  const answers = [
    answer('bat-a', 'couv-type', { value: '2-pans' }),
    answer('bat-a', 'couv-etat', { value: 'mauvais', observation: 'Tuiles poreuses', defect: { urgency: 'short' } }),
    answer('bat-a', 'preconisations', { value: [
      { id: 'a1', text: 'Démousser', urgency: 'medium' },
      { id: 'a2', text: '   ', urgency: 'short' },
    ] }),
    answer('bat-a', 'securite', { value: [{ id: 's1', text: 'Étayer', urgency: 'immediate' }] }),
    answer('nord', 'fac-pente', { value: 4, defect: { urgency: 'monitor' } }),
  ];

  it('calcule la progression d’une instance (headings et photos exclus)', () => {
    const p = instanceProgress(sectionItems(resolved, 'couverture'), answers.filter((a) => a.instanceId === 'bat-a'));
    // type, etat, patho, gouttiere, commentaires, preconisations, securite = 7 ; 4 répondus
    expect(p).toEqual({ answered: 4, total: 7 });
  });

  it('résume une visite pour l’accueil : réponses, désordres par urgence, sondages, modifiés', () => {
    expect(visitOverview(resolved, visit, answers)).toEqual({
      answered: 5, total: 15,
      defects: { immediate: 0, short: 1, medium: 0, monitor: 1 },
      probes: 0, revised: 0,
    });
    const update = { ...visit, revision: 1 };
    const list = [
      answer('bat-a', 'couv-etat', { value: 'mauvais', probe: true, changedInRevision: 1,
        extra: [{ id: 'o2', text: 'Rive', defect: { urgency: 'immediate' } }] }),
      // repère levé dans la mise à jour : n'est plus en attente
      answer('nord', 'fac-pente', { value: 4, changedInRevision: 0,
        inherited: { value: 4, observation: '', changedInRevision: 0, probe: true } }),
    ];
    expect(visitOverview(resolved, update, list)).toEqual({
      answered: 2, total: 15,
      defects: { immediate: 1, short: 0, medium: 0, monitor: 0 },
      probes: 1, revised: 1,
    });
  });

  it('liste les obligatoires manquants par instance', () => {
    const missing = missingRequired(resolved, visit, answers);
    expect(missing.map((m) => `${m.instanceId}/${m.itemId}`)).toEqual(['generalites/gen-temps']);
  });

  it('compte un item photo obligatoire comme manquant tant qu’il n’a pas de photo', () => {
    const t = sampleTemplate();
    t.sections[0].items[1].required = true; // gen-plan
    const r = resolveTemplate(t);
    const ids = (photos: { instanceId: string | null; itemId: string | null }[]) =>
      missingRequired(r, visit, answers, photos).map((m) => m.itemId);
    expect(ids([])).toContain('gen-plan');
    expect(ids([{ instanceId: 'generalites', itemId: 'gen-plan' }])).not.toContain('gen-plan');
  });

  it('collecte les désordres triés par urgence', () => {
    const defects = collectDefects(resolved, visit, answers);
    expect(defects.map((d) => [d.instanceLabel, d.itemLabel, d.urgency])).toEqual([
      ['Bâtiment A', 'État des tuiles', 'short'],
      ['Nord', "Pente de l'appui", 'monitor'],
    ]);
    expect(defects[0].observation).toBe('Tuiles poreuses');
  });

  it('collecte les repères « À sonder » dans l’ordre de la visite, levés compris', () => {
    const list = [
      answer('nord', 'fac-pente', { value: 4, probe: true, observation: 'Appui creux' }),
      answer('bat-a', 'couv-etat', { value: 'mauvais', inherited: { value: 'mauvais', observation: '', changedInRevision: 0, probe: true } }),
      answer('bat-a', 'couv-type', { value: '2-pans', probe: true, defect: { urgency: 'short' } }),
    ];
    expect(collectProbes(resolved, visit, list).map((p) => [p.instanceLabel, p.itemId, p.done])).toEqual([
      ['Bâtiment A', 'couv-type', false],
      ['Bâtiment A', 'couv-etat', true],
      ['Nord', 'fac-pente', false],
    ]);
    expect(collectProbes(resolved, visit, list)[2].observation).toBe('Appui creux');
    expect(isProbeRelated(list[1])).toBe(true);
    expect(isProbeRelated(answers[0])).toBe(false);
  });

  it('plusieurs observations : liste complète, réponse, désordres et sondages par observation', () => {
    const a = answer('bat-a', 'couv-etat', {
      observation: 'Tuiles poreuses', defect: { urgency: 'short' },
      extra: [
        { id: 'o2', text: 'Rive : lattis pourri', defect: { urgency: 'immediate' }, probe: true },
        { id: 'o3', text: 'Noue encombrée' },
      ],
      inherited: { value: null, observation: '', changedInRevision: 0, extra: [{ id: 'o3', text: 'Noue', probe: true }] },
    });
    expect(observationsOf(a).map((o) => [o.id, o.text])).toEqual([['main', 'Tuiles poreuses'], ['o2', 'Rive : lattis pourri'], ['o3', 'Noue encombrée']]);
    const etat = sectionItems(resolved, 'couverture').find((i) => i.id === 'couv-etat')!;
    expect(isAnswered(etat, answer('bat-a', 'couv-etat', { extra: [{ id: 'x', text: 'seule' }] }))).toBe(true);
    expect(collectDefects(resolved, visit, [a]).map((d) => [d.obsId, d.urgency, d.observation])).toEqual([
      ['o2', 'immediate', 'Rive : lattis pourri'],
      ['main', 'short', 'Tuiles poreuses'],
    ]);
    expect(collectProbes(resolved, visit, [a]).map((p) => [p.obsId, p.done])).toEqual([['o2', false], ['o3', true]]);
    expect(isProbeRelated(a)).toBe(true);
  });

  it('collecte les actions par rôle en ignorant les lignes vides', () => {
    expect(collectActions(resolved, visit, answers, 'recommendation').map((a) => a.text)).toEqual(['Démousser']);
    expect(collectActions(resolved, visit, answers).map((a) => a.text)).toEqual(['Étayer', 'Démousser']);
  });

  describe('préconisations rattachées aux désordres (lot 7e, remarques 9 et 10)', () => {
    const etat = answer('bat-a', 'couv-etat', {
      value: 'mauvais', observation: 'Tuiles poreuses', defect: { urgency: 'short' },
      extra: [{ id: 'o2', text: 'Rive : lattis pourri', defect: { urgency: 'immediate' } }, { id: 'o3', text: 'Noue' }],
    });
    const type = answer('bat-a', 'couv-type', { value: '2-pans', observation: 'Pan nord affaissé', defect: { urgency: 'monitor' } });
    const recos = answer('bat-a', 'preconisations', { value: [
      { id: 'r1', text: 'Remplacer le lattis', urgency: 'immediate', defect: { itemId: 'couv-etat', obsId: 'o2' } },
      { id: 'r2', text: 'Démousser', urgency: 'medium' },
      { id: 'r3', text: 'Reprendre la rive', urgency: 'short', defect: { itemId: 'couv-etat', obsId: 'o2' } },
      // observation sans désordre : la préconisation redevient libre
      { id: 'r4', text: 'Dégager la noue', urgency: 'short', defect: { itemId: 'couv-etat', obsId: 'o3' } },
      { id: 'r5', text: 'Hydrofuger', urgency: 'medium', defect: { itemId: 'couv-etat', obsId: 'main' } },
      { id: 'r6', text: '  ', urgency: 'medium', defect: { itemId: 'couv-etat', obsId: 'main' } },
    ] });
    const list = [etat, type, recos, answer('nord', 'fac-pente', { value: 4, defect: { urgency: 'immediate' } })];

    it('désordres d’une fiche dans l’ordre des questions, puis des observations', () => {
      expect(instanceDefects(resolved, visit, list, 'bat-a').map((d) => [d.itemId, d.obsId, d.urgency])).toEqual([
        ['couv-type', 'main', 'monitor'],
        ['couv-etat', 'main', 'short'],
        ['couv-etat', 'o2', 'immediate'],
      ]);
      expect(instanceDefects(resolved, visit, list, 'nord').map((d) => d.itemId)).toEqual(['fac-pente']);
    });

    it('range chaque préconisation sous son désordre ; les autres sont libres, dans leur ordre', () => {
      const { linked, free } = linkActions(instanceDefects(resolved, visit, list, 'bat-a'), recos.value as never);
      expect(linked.map((g) => [g.defect.obsId, g.rows.map((r) => r.id)])).toEqual([
        ['main', []],
        ['main', ['r5', 'r6']],
        ['o2', ['r1', 'r3']],
      ]);
      expect(free.map((r) => r.id)).toEqual(['r2', 'r4']);
    });

    it('synthèse : chaque désordre, trié par urgence, avec ses préconisations non vides', () => {
      expect(defectsWithActions(resolved, visit, list).map((x) => [x.defect.instanceId, x.defect.obsId, x.actions.map((a) => a.text)])).toEqual([
        ['bat-a', 'o2', ['Remplacer le lattis', 'Reprendre la rive']],
        ['nord', 'main', []],
        ['bat-a', 'main', ['Hydrofuger']],
        ['bat-a', 'main', []],
      ]);
    });
  });

  it('isOutOfRange signale une valeur hors bornes', () => {
    const pente = sectionItems(resolved, 'facades').find((i) => i.id === 'fac-pente')!;
    expect(isOutOfRange(pente, 4)).toBe(true);
    expect(isOutOfRange(pente, 11)).toBe(false);
    expect(isOutOfRange(pente, null)).toBe(false);
  });
});

describe('seuils à plusieurs niveaux (lot 7c, remarque 25)', () => {
  const impedance = {
    bands: [
      { below: 95, level: 'ok' as const, message: 'Contrôle indicatif favorable' },
      { below: 100, level: 'warn' as const, message: 'Proche du seuil, à confirmer' },
      { level: 'alert' as const, message: 'Supérieure au seuil de référence' },
    ],
  };

  it('choisit la bande de la valeur ; 100 Ω exactement est supérieur au seuil', () => {
    expect(interpretation(impedance, 94.9)?.level).toBe('ok');
    expect(interpretation(impedance, 95)?.level).toBe('warn');
    expect(interpretation(impedance, 99.9)?.level).toBe('warn');
    expect(interpretation(impedance, 100)?.message).toBe('Supérieure au seuil de référence');
    expect(interpretation(impedance, null)).toBeUndefined();
    expect(interpretation({}, 120)).toBeUndefined();
  });

  it('message d’un « non » (terre non détectée)', () => {
    const terre = { whenFalse: { level: 'alert' as const, message: 'Anomalie apparente de raccordement à la terre' } };
    expect(interpretation(terre, false)?.message).toBe('Anomalie apparente de raccordement à la terre');
    expect(interpretation(terre, true)).toBeUndefined();
    expect(interpretation(terre, null)).toBeUndefined();
  });

  it('le validateur refuse des seuils dans le désordre', () => {
    const t = sampleTemplate();
    t.sections[0].items.push({
      id: 'z', label: 'Z', type: 'number', required: false,
      bands: [{ below: 100, level: 'ok', message: 'a' }, { below: 95, level: 'warn', message: 'b' }],
    });
    expect(validateTemplate(t).errors.join()).toContain('bands');
  });
});
