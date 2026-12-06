// Reprise des dossiers en cours vers une nouvelle version d'un modèle (lot 7c, décision G ; docs/SPEC.md §9.4).
// Fonction pure : le repository l'applique en une transaction. Les dossiers clôturés gardent leur modèle.
import { Answer, ObservationEntry, Photo, Project, Visit } from '../model/data';
import { ChecklistTemplate } from '../model/template';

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
  /** Photos modifiées. */
  photos: Photo[];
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

  constructor(data: ProjectData, readonly now: number) {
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

const STEPS: Step[] = [{ templateId: 'diagnostic-bati-ancien', to: '1.2.0', apply: step120 }];

/**
 * Reprend un dossier non clôturé vers `target` (même modèle, version plus récente) ; null si rien à faire.
 * Seules les versions pour lesquelles une reprise est écrite sont appliquées automatiquement.
 */
export function migrateProject(data: ProjectData, target: ChecklistTemplate, now: number): MigrationOutcome | null {
  const { project } = data;
  if (project.templateId !== target.templateId || !isOpenProject(data.visits)) return null;
  const from = project.templateSnapshot?.version ?? project.templateVersion;
  const steps = STEPS.filter((s) => s.templateId === target.templateId
    && compareVersions(from, s.to) < 0 && compareVersions(s.to, target.version) <= 0);
  if (!steps.length) return null;
  const w = new Working(data, now);
  for (const step of steps) step.apply(w);
  return {
    project: { ...project, templateVersion: target.version, templateSnapshot: structuredClone(target), updatedAt: now },
    visits: [...w.changedVisits].map((id) => w.visits.get(id)!),
    answers: [...w.changedAnswers].map((k) => w.answers.get(k)!),
    removed: [...w.removed.values()],
    photos: data.photos.filter((p) => w.changedPhotos.has(p.id)).map((p) => w.photos.get(p.id)!),
  };
}
