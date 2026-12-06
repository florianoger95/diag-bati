// Plan de référence d'une fiche, sur lequel on situe ses photos (docs/SPEC.md §9.2 et §9.4, lot 7d). Fonctions pures.
import { Photo, SectionInstance } from '../model/data';
import { ResolvedSection } from '../model/template';

/** Plans candidats : ceux de la fiche d'abord, puis par ordre de préférence du modèle, puis ordre d'ajout. */
export function planCandidates(section: Pick<ResolvedSection, 'referencePlan'>, instanceId: string, photos: readonly Photo[]): Photo[] {
  const items = section.referencePlan?.items ?? [];
  if (!items.length) return [];
  const rank = (p: Photo) => items.indexOf(p.itemId ?? '');
  return photos
    .filter((p) => p.kind !== 'photo' && rank(p) >= 0)
    .sort((a, b) => Number(a.instanceId !== instanceId) - Number(b.instanceId !== instanceId)
      || rank(a) - rank(b) || a.order - b.order || a.number - b.number);
}

export interface ReferencePlan {
  plan?: Photo;
  /** Plans entre lesquels choisir (avec les plans de repérage : ceux de la fiche seulement). */
  candidates: Photo[];
  /** Plusieurs plans possibles et aucun choisi (fiche à `choose`). */
  needsChoice: boolean;
  /** Aucun plan dans la fiche : plans des autres fiches et de la bibliothèque, à copier dans la fiche (lot 7d). */
  library: Photo[];
}

/**
 * Avec une question « Plans de repérage » (lot 7d), seuls les plans de la fiche comptent : copies et plans importés.
 * Sans plan dans la fiche, ceux de la bibliothèque sont proposés à la copie. Sinon (modèle antérieur), lot 5c.
 */
export function resolveReferencePlan(
  section: Pick<ResolvedSection, 'referencePlan'> & { items?: ResolvedSection['items'] },
  instance: SectionInstance, photos: readonly Photo[],
): ReferencePlan {
  const all = planCandidates(section, instance.id, photos);
  const copies = !!section.items?.some((i) => i.copyFromReference);
  const candidates = copies ? all.filter((p) => p.instanceId === instance.id) : all;
  if (copies && !candidates.length) return { plan: undefined, candidates, needsChoice: false, library: all };
  const chosen = instance.referencePlanId ? candidates.find((p) => p.id === instance.referencePlanId) : undefined;
  if (chosen) return { plan: chosen, candidates, needsChoice: false, library: [] };
  if (section.referencePlan?.choose && candidates.length > 1) return { plan: undefined, candidates, needsChoice: true, library: [] };
  return { plan: candidates[0], candidates, needsChoice: false, library: [] };
}

/** Bibliothèque de plans et photos de référence : images des fiches non imprimées, dans l'ordre des questions puis d'ajout. */
export function referenceLibrary(
  sections: readonly Pick<ResolvedSection, 'id' | 'print' | 'items'>[], instances: readonly SectionInstance[], photos: readonly Photo[],
): Photo[] {
  const result: Photo[] = [];
  for (const section of sections.filter((s) => s.print === false)) {
    const ids = new Set(instances.filter((i) => i.sectionId === section.id).map((i) => i.id));
    for (const item of section.items) {
      result.push(...photos.filter((p) => p.itemId === item.id && ids.has(p.instanceId ?? ''))
        .sort((a, b) => a.order - b.order || a.number - b.number));
    }
  }
  return result;
}
