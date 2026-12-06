import { describe, expect, it } from 'vitest';
import { Photo, SectionInstance } from '../model/data';
import { ResolvedSection } from '../model/template';
import { planCandidates, referenceLibrary, resolveReferencePlan } from './reference-plan';

function photo(id: string, partial: Partial<Photo>): Photo {
  return {
    id, projectId: 'p1', blobId: `b-${id}`, instanceId: null, itemId: null, kind: 'plan', number: 1, caption: '',
    order: 0, annotations: [], addedInRevision: 0, createdAt: 0, updatedAt: 0, ...partial,
  };
}

const section = (referencePlan?: ResolvedSection['referencePlan']): ResolvedSection =>
  ({ id: 'couverture', label: 'Couverture', items: [], ...(referencePlan ? { referencePlan } : {}) });
const inst = (partial: Partial<SectionInstance> = {}): SectionInstance => ({ id: 'bat-b', sectionId: 'couverture', label: 'Bâtiment B', order: 1, ...partial });

const photos: Photo[] = [
  photo('toiture', { instanceId: 'generalites', itemId: 'gen-plan-toiture', number: 1 }),
  photo('typesA', { instanceId: 'bat-a', itemId: 'couv-plan-types', number: 2 }),
  photo('typesB', { instanceId: 'bat-b', itemId: 'couv-plan-types', number: 3 }),
  photo('desordresB', { instanceId: 'bat-b', itemId: 'couv-plan-desordres', number: 4 }),
  photo('photoB', { instanceId: 'bat-b', itemId: 'couv-plan-types', kind: 'photo', number: 5 }),
];

describe('plan de référence d’une fiche', () => {
  const config = { items: ['couv-plan-types', 'couv-plan-desordres', 'gen-plan-toiture'] };

  it('liste les plans candidats : ceux de la fiche d’abord, puis par ordre de préférence', () => {
    expect(planCandidates(section(config), 'bat-b', photos).map((p) => p.id)).toEqual(['typesB', 'desordresB', 'typesA', 'toiture']);
    expect(planCandidates(section(), 'bat-b', photos)).toEqual([]);
  });

  it('prend le premier candidat, ou celui choisi sur la fiche', () => {
    expect(resolveReferencePlan(section(config), inst(), photos)).toMatchObject({ plan: { id: 'typesB' }, needsChoice: false });
    expect(resolveReferencePlan(section(config), inst({ referencePlanId: 'toiture' }), photos).plan?.id).toBe('toiture');
    // choix devenu invalide (plan supprimé) : retour au premier candidat
    expect(resolveReferencePlan(section(config), inst({ referencePlanId: 'disparu' }), photos).plan?.id).toBe('typesB');
  });

  it('choose : plusieurs plans possibles (niveaux) → choix obligatoire sur la fiche', () => {
    const levels = { items: ['gen-plans-niveaux'], choose: true };
    const plans = [
      photo('rdc', { instanceId: 'generalites', itemId: 'gen-plans-niveaux', caption: 'RDC' }),
      photo('r1', { instanceId: 'generalites', itemId: 'gen-plans-niveaux', caption: 'R+1', order: 1 }),
    ];
    const room = inst({ id: 'cuisine', sectionId: 'pieces' });
    expect(resolveReferencePlan(section(levels), room, plans)).toMatchObject({ plan: undefined, needsChoice: true });
    expect(resolveReferencePlan(section(levels), { ...room, referencePlanId: 'r1' }, plans).plan?.id).toBe('r1');
    expect(resolveReferencePlan(section(levels), room, plans.slice(0, 1)).plan?.id).toBe('rdc');
  });
});

describe('plans de repérage propres à chaque fiche (lot 7d, remarque 4)', () => {
  const reperage = { id: 'reperage', label: 'Plans de repérage', type: 'photo' as const, photoKind: 'plan' as const, required: false, copyFromReference: true };
  const withCopies = (choose = false): Pick<ResolvedSection, 'referencePlan' | 'items'> => ({
    referencePlan: { items: ['reperage', 'couv-plan-types', 'gen-plan-toiture'], ...(choose ? { choose } : {}) }, items: [reperage],
  });
  const lib = photo('toiture', { instanceId: 'generalites', itemId: 'gen-plan-toiture' });
  const typesA = photo('typesA', { instanceId: 'bat-a', itemId: 'couv-plan-types' });
  const a = photo('a', { instanceId: 'bat-b', itemId: 'reperage' });
  const b = photo('b', { instanceId: 'bat-b', itemId: 'reperage', order: 1 });

  it('sans plan dans la fiche : aucun plan, ceux des autres fiches sont proposés à la copie', () => {
    const r = resolveReferencePlan(withCopies(), inst(), [lib, typesA]);
    expect(r).toMatchObject({ plan: undefined, candidates: [], needsChoice: false });
    expect(r.library.map((p) => p.id)).toEqual(['typesA', 'toiture']);
  });

  it('un plan dans la fiche : il est pris, la bibliothèque n’est plus proposée', () => {
    expect(resolveReferencePlan(withCopies(), inst(), [lib, a])).toMatchObject({ plan: { id: 'a' }, candidates: [{ id: 'a' }], library: [] });
  });

  it('plusieurs : le premier ou celui choisi ; choix imposé pour les pièces', () => {
    expect(resolveReferencePlan(withCopies(), inst(), [lib, a, b]).plan?.id).toBe('a');
    expect(resolveReferencePlan(withCopies(), inst({ referencePlanId: 'b' }), [lib, a, b]).plan?.id).toBe('b');
    // un plan de la bibliothèque choisi avant la reprise ne compte plus
    expect(resolveReferencePlan(withCopies(), inst({ referencePlanId: 'toiture' }), [lib, a, b]).plan?.id).toBe('a');
    expect(resolveReferencePlan(withCopies(true), inst(), [lib, a, b])).toMatchObject({ plan: undefined, needsChoice: true });
    expect(resolveReferencePlan(withCopies(true), inst(), [lib, a]).plan?.id).toBe('a');
  });

  it('sans question « Plans de repérage » (dossier non repris) : comportement du lot 5c', () => {
    const r = resolveReferencePlan({ referencePlan: { items: ['couv-plan-types', 'gen-plan-toiture'] } }, inst(), [lib, typesA]);
    expect(r.plan?.id).toBe('typesA');
    expect(r.library).toEqual([]);
  });

  it('bibliothèque : images des fiches non imprimées, dans l’ordre des questions puis d’ajout', () => {
    const sections = [
      { id: 'generalites', label: 'Plans et photos de référence', print: false, items: [
        { id: 'gen-plan-masse', label: 'Plan de masse', type: 'photo' as const, required: false },
        { id: 'gen-plans-niveaux', label: 'Plans des niveaux', type: 'photo' as const, required: false },
      ] },
      section(),
    ];
    const instances = [inst({ id: 'generalites', sectionId: 'generalites' }), inst()];
    const list = [
      photo('r1', { instanceId: 'generalites', itemId: 'gen-plans-niveaux', order: 1 }),
      photo('masse', { instanceId: 'generalites', itemId: 'gen-plan-masse' }),
      photo('rdc', { instanceId: 'generalites', itemId: 'gen-plans-niveaux' }),
      photo('vue', { instanceId: 'generalites', itemId: 'gen-plan-masse', kind: 'photo', order: 1 }),
      a,
    ];
    expect(referenceLibrary(sections, instances, list).map((p) => p.id)).toEqual(['masse', 'vue', 'rdc', 'r1']);
  });
});
