// Reprise des dossiers en cours vers une nouvelle version d'un modèle (lot 7c, décision G ; docs/SPEC.md §9.4).
// Fonction pure : le repository l'applique en une transaction. Les dossiers clôturés gardent leur modèle.
// Depuis le lot 7d, une reprise marquée `ask` n'est faite qu'avec l'accord de l'utilisateur.
import { Answer, ObservationEntry, Photo, Project, Visit } from '../model/data';
import { ChecklistTemplate } from '../model/template';
import { isPhotoVisible, resolveTemplate } from './template-engine';

export interface ProjectData {
  project: Project;
  visits: Visit[];
  answers: Answer[];
  photos: Photo[];
}

export interface MigrationOutcome {
  project: Project;
  /** Visites modifiées. */
  visits: Visit[];
  /** Réponses modifiées ou créées. */
  answers: Answer[];
  /** Réponses supprimées. */
  removed: Answer[];
  /** Photos modifiées ou créées. */
  photos: Photo[];
}

export interface MigrationOptions {
  /** L'utilisateur a accepté la reprise (étapes `ask`). */
  confirmed?: boolean;
  /** Identifiants des images créées. */
  uuid?: () => string;
}

/** Compare deux versions « 1.2.0 » (négatif si a < b). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Dossier non clôturé : sa dernière visite est en cours de saisie. */
export function isOpenProject(visits: readonly Visit[]): boolean {
  const last = [...visits].sort((a, b) => b.revision - a.revision)[0];
  return last?.status === 'draft';
}

interface Step {
  templateId: string;
  to: string;
  /** Reprise proposée, faite seulement avec l'accord de l'utilisateur (lot 7d). */
  ask?: boolean;
  apply(data: Working): void;
}

/** Données en cours de reprise, indexées. */
class Working {
  readonly answers = new Map<string, Answer>();
  readonly removed = new Map<string, Answer>();
  readonly changedAnswers = new Set<string>();
  readonly visits: Map<string, Visit>;
  readonly changedVisits = new Set<string>();
  readonly photos: Map<string, Photo>;
  readonly changedPhotos = new Set<string>();
  readonly addedPhotos: Photo[] = [];

  constructor(data: ProjectData, readonly target: ChecklistTemplate, readonly now: number, readonly uuid: () => string) {
    for (const a of data.answers) this.answers.set(Working.key(a), a);
    this.visits = new Map(data.visits.map((v) => [v.id, v]));
    this.photos = new Map(data.photos.map((p) => [p.id, p]));
  }

  static key(a: Pick<Answer, 'visitId' | 'instanceId' | 'itemId'>): string {
    return `${a.visitId}|${a.instanceId}|${a.itemId}`;
  }

  answersOf(itemId: string): Answer[] {
    return [...this.answers.values()].filter((a) => a.itemId === itemId);
  }

  put(a: Answer): void {
    const key = Working.key(a);
    this.answers.set(key, a);
    this.changedAnswers.add(key);
  }

  remove(a: Answer): void {
    const key = Working.key(a);
    this.answers.delete(key);
    this.changedAnswers.delete(key);
    this.removed.set(key, a);
  }

  setVisitField(visitId: string, id: string, value: unknown): void {
    const visit = this.visits.get(visitId);
    if (!visit) return;
    this.visits.set(visitId, { ...visit, fields: { ...visit.fields, [id]: value } });
    this.changedVisits.add(visitId);
  }

  putPhoto(p: Photo): void {
    if (!this.photos.has(p.id)) this.addedPhotos.push(p);
    else this.changedPhotos.add(p.id);
    this.photos.set(p.id, p);
  }

  setVisit(v: Visit): void {
    this.visits.set(v.id, v);
    this.changedVisits.add(v.id);
  }

  movePhotos(from: { instanceId?: string | null; itemId: string }, to: { instanceId?: string | null; itemId: string }): void {
    for (const p of this.photos.values()) {
      if (p.itemId !== from.itemId || (from.instanceId !== undefined && p.instanceId !== from.instanceId)) continue;
      this.photos.set(p.id, { ...p, itemId: to.itemId, ...(to.instanceId !== undefined ? { instanceId: to.instanceId } : {}), updatedAt: this.now });
      this.changedPhotos.add(p.id);
    }
  }
}

const join = (sep: string, ...parts: (string | undefined)[]) => parts.map((p) => (p ?? '').trim()).filter(Boolean).join(sep);
const asText = (v: unknown) => (typeof v === 'string' ? v : '');

/** 1.2.0 : préambule dans les conditions de visite, caméra thermique fusionnée avec les relevés de température. */
function step120(w: Working): void {
  // préambule (texte et observation) → champ de la visite ; ses photos → documents de la visite
  for (const a of w.answersOf('gen-preambule')) {
    const text = join('\n\n', asText(a.value), a.observation);
    const visit = w.visits.get(a.visitId);
    if (visit && text) {
      const current = asText(visit.fields['preambule']).trim();
      w.setVisitField(a.visitId, 'preambule', current && current !== text ? join('\n\n', current, text) : text);
    }
    w.remove(a);
  }
  w.movePhotos({ itemId: 'gen-preambule' }, { instanceId: null, itemId: 'documents-construction' });

  // résultat caméra thermique → en tête de l'observation de la question fusionnée, repères compris
  for (const src of w.answersOf('pie-thermique')) {
    const key = Working.key({ ...src, itemId: 'pie-temperatures' });
    const target: Answer = w.answers.get(key) ?? {
      visitId: src.visitId, instanceId: src.instanceId, itemId: 'pie-temperatures', value: null, observation: '',
      changedInRevision: src.changedInRevision, updatedAt: src.updatedAt,
    };
    const merged: Answer = {
      ...target,
      observation: join('\n', asText(src.value), src.observation, target.observation),
      changedInRevision: Math.max(target.changedInRevision, src.changedInRevision),
      updatedAt: w.now,
    };
    const defect = target.defect ?? src.defect;
    if (defect) merged.defect = defect;
    if (target.probe || src.probe) merged.probe = true;
    const extra: ObservationEntry[] = [...(target.extra ?? []), ...(src.extra ?? [])];
    if (extra.length) merged.extra = extra;
    // état repris et état initial des mises à jour : même fusion (pas de faux passage en violet)
    if (src.inherited || target.inherited) {
      const t = target.inherited;
      const s = src.inherited;
      merged.inherited = {
        ...(t ?? { value: null, changedInRevision: s!.changedInRevision }),
        observation: join('\n', asText(s?.value), s?.observation, t?.observation),
      };
    }
    if (src.baseline || target.baseline) {
      const t = target.baseline;
      const s = src.baseline;
      merged.baseline = { ...(t ?? { value: null }), observation: join('\n', asText(s?.value), s?.observation, t?.observation) };
    }
    w.put(merged);
    w.remove(src);
  }
  w.movePhotos({ itemId: 'pie-thermique' }, { itemId: 'pie-temperatures' });
}

/**
 * 1.3.0 : plans de repérage propres à chaque fiche. Un plan (de la bibliothèque ou d'une autre fiche) où sont situées
 * des photos d'une fiche est copié dans ses « Plans de repérage », avec les seules pastilles de cette fiche et les autres
 * annotations ; le plan de référence choisi suit sa copie. L'original de la visite en cours perd les pastilles copiées.
 */
function step130(w: Working): void {
  const template = resolveTemplate(w.target);
  const draft = [...w.visits.values()].sort((a, b) => b.revision - a.revision)[0];
  const revision = draft.revision;
  const sectionOf = new Map(draft.instances.map((i) => [i.id, template.sections.find((s) => s.id === i.sectionId)]));
  const reperage = (instanceId: string) => sectionOf.get(instanceId)?.items.find((i) => i.copyFromReference)?.id;
  const itemLabel = (itemId: string | null) => template.sections.flatMap((s) => s.items).find((i) => i.id === itemId)?.label ?? '';
  let number = Math.max(0, ...[...w.photos.values()].map((p) => p.number));
  const plans = [...w.photos.values()].filter((p) => p.kind !== 'photo' && isPhotoVisible(p, revision)).sort((a, b) => a.number - b.number);
  for (const plan of plans) {
    // pastilles des photos d'une autre fiche (qui a des plans de repérage), par fiche
    const byInstance = new Map<string, Set<string>>();
    for (const s of plan.annotations) {
      if (s.kind !== 'badge' || !s.photoId) continue;
      const instanceId = w.photos.get(s.photoId)?.instanceId;
      if (!instanceId || instanceId === plan.instanceId || !reperage(instanceId)) continue;
      byInstance.set(instanceId, (byInstance.get(instanceId) ?? new Set()).add(s.id));
    }
    if (!byInstance.size) continue;
    const moved = new Set([...byInstance.values()].flatMap((ids) => [...ids]));
    for (const [instanceId, badges] of byInstance) {
      const itemId = reperage(instanceId)!;
      const order = [...w.photos.values()].filter((p) => p.instanceId === instanceId && p.itemId === itemId && isPhotoVisible(p, revision)).length;
      const { removedInRevision: _, ...source } = plan;
      const copy: Photo = {
        ...source, id: w.uuid(), instanceId, itemId, number: ++number, order, sourceId: plan.id,
        caption: plan.caption.trim() || itemLabel(plan.itemId),
        annotations: plan.annotations.filter((s) => !moved.has(s.id) || badges.has(s.id)),
        addedInRevision: revision, createdAt: w.now, updatedAt: w.now,
      };
      w.putPhoto(copy);
      const visit = w.visits.get(draft.id)!;
      if (visit.instances.some((i) => i.id === instanceId && i.referencePlanId === plan.id)) {
        w.setVisit({ ...visit, instances: visit.instances.map((i) => (i.id === instanceId ? { ...i, referencePlanId: copy.id } : i)) });
      }
    }
    // un plan d'une visite close n'est jamais modifié
    if (plan.addedInRevision === revision) {
      w.putPhoto({ ...plan, annotations: plan.annotations.filter((s) => !moved.has(s.id)), updatedAt: w.now });
    }
  }
}

const STEPS: Step[] = [
  { templateId: 'diagnostic-bati-ancien', to: '1.2.0', apply: step120 },
  { templateId: 'diagnostic-bati-ancien', to: '1.3.0', ask: true, apply: step130 },
];

/** Étapes de reprise à faire pour amener un dossier en cours à `target`. */
function pendingSteps(data: ProjectData, target: ChecklistTemplate): Step[] {
  const { project } = data;
  if (project.templateId !== target.templateId || !isOpenProject(data.visits)) return [];
  const from = project.templateSnapshot?.version ?? project.templateVersion;
  return STEPS.filter((s) => s.templateId === target.templateId
    && compareVersions(from, s.to) < 0 && compareVersions(s.to, target.version) <= 0);
}

/** La reprise vers `target` attend l'accord de l'utilisateur (lot 7d). */
export function needsConfirmation(data: ProjectData, target: ChecklistTemplate): boolean {
  return pendingSteps(data, target).some((s) => s.ask);
}

/**
 * Reprend un dossier non clôturé vers `target` (même modèle, version plus récente) ; null si rien à faire,
 * ou si une étape attend l'accord de l'utilisateur. Seules les versions pour lesquelles une reprise est écrite sont appliquées.
 */
export function migrateProject(data: ProjectData, target: ChecklistTemplate, now: number, options: MigrationOptions = {}): MigrationOutcome | null {
  const { project } = data;
  const steps = pendingSteps(data, target);
  if (!steps.length || (steps.some((s) => s.ask) && !options.confirmed)) return null;
  const w = new Working(data, target, now, options.uuid ?? (() => crypto.randomUUID()));
  for (const step of steps) step.apply(w);
  return {
    project: { ...project, templateVersion: target.version, templateSnapshot: structuredClone(target), updatedAt: now },
    visits: [...w.changedVisits].map((id) => w.visits.get(id)!),
    answers: [...w.changedAnswers].map((k) => w.answers.get(k)!),
    removed: [...w.removed.values()],
    photos: [...data.photos.filter((p) => w.changedPhotos.has(p.id)).map((p) => w.photos.get(p.id)!), ...w.addedPhotos],
  };
}
