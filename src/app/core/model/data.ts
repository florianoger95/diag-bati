// Données stockées dans IndexedDB. Voir docs/SPEC.md §2.
import { Shape } from '../annotation/shapes';
import { ChecklistTemplate } from './template';

export type Urgency = 'immediate' | 'short' | 'medium' | 'monitor';

export const URGENCIES: readonly Urgency[] = ['immediate', 'short', 'medium', 'monitor'];

export const URGENCY_LABELS: Record<Urgency, string> = {
  immediate: 'Immédiat',
  short: 'Court terme',
  medium: 'Moyen terme',
  monitor: 'À surveiller',
};

/** Définition de chaque urgence, rappelée dans l'app et dans le rapport. */
export const URGENCY_DEFINITIONS: Record<Urgency, string> = {
  immediate: 'action dans les prochaines semaines',
  short: 'à prévoir dans le cadre des travaux',
  medium: 'à faire dans les 5 ans',
  monitor: 'action si l’état de dégradation évolue',
};

/** « Immédiat : action dans les prochaines semaines · Court terme : … » */
/** Niveau affiché (1 = Immédiat … 4 = À surveiller) : couleur `--urg-n` et jauge de 4 barres. */
export const URGENCY_LEVEL: Record<Urgency, 1 | 2 | 3 | 4> = { immediate: 1, short: 2, medium: 3, monitor: 4 };

export const URGENCY_LEGEND =URGENCIES.map((u) => `${URGENCY_LABELS[u]} : ${URGENCY_DEFINITIONS[u]}`).join(' · ');

export interface MeasureRow {
  id: string;
  point: string;
  values: (number | null)[];
  note?: string;
}

export interface ActionRow {
  id: string;
  text: string;
  /** Échéance de la mesure. */
  urgency: Urgency;
  detail?: string;
  /** Préconisation rattachée à un désordre de la même fiche (lot 7e) : sa question et son observation. */
  defect?: { itemId: string; obsId: string };
}

export type AnswerValue =
  | boolean
  | string
  | string[]
  | number
  | MeasureRow[]
  | ActionRow[]
  | null;

/** Valeur réservée d'une option « Autre : … » (enum avec allowOther). */
export const OTHER_VALUE = '__autre';

export interface LegendEntry {
  color: string;
  label: string;
}

export interface Project {
  id: string;
  reference: string;
  fields: Record<string, unknown>;
  templateId: string;
  templateVersion: string;
  templateSnapshot: ChecklistTemplate;
  legend: LegendEntry[];
  createdAt: number;
  updatedAt: number;
}

export type VisitStatus = 'draft' | 'closed' | 'exported';

export interface SectionInstance {
  id: string;
  sectionId: string;
  label: string;
  order: number;
  /** Plan de référence choisi sur la fiche (sinon : premier plan candidat du modèle). */
  referencePlanId?: string;
}

export interface VisitCursor {
  instanceId: string;
  scrollY: number;
  /** Question ouverte dans le panneau de détail (lot 6b). */
  itemId?: string;
}

export interface Visit {
  id: string;
  projectId: string;
  /** 0 = visite initiale, 1..n = mises à jour. */
  revision: number;
  reason?: string;
  fields: Record<string, unknown>;
  instances: SectionInstance[];
  conclusion: string;
  status: VisitStatus;
  cursor: VisitCursor | null;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  exportedAt?: number;
}

/** Observation supplémentaire d'un item (la première est `Answer.observation`). */
export interface ObservationEntry {
  id: string;
  text: string;
  defect?: { urgency: Urgency };
  probe?: true;
}

/** Identifiant de la première observation dans `observationsOf`. */
export const MAIN_OBSERVATION = 'main';

export interface Answer {
  visitId: string;
  instanceId: string;
  itemId: string;
  value: AnswerValue;
  other?: string;
  observation: string;
  defect?: { urgency: Urgency };
  /** Repère « À sonder » posé sur l'observation (cumulable avec un désordre). */
  probe?: true;
  /** Observations 2…n, chacune avec ses repères. */
  extra?: ObservationEntry[];
  changedInRevision: number;
  /** État repris de la visite précédente (diff « dernière mise à jour », annulation). */
  inherited?: { value: AnswerValue; other?: string; observation: string; changedInRevision: number; probe?: true; extra?: ObservationEntry[] };
  /** État à la fin de la visite initiale (diff « toutes les mises à jour »). */
  baseline?: { value: AnswerValue; other?: string; observation: string; extra?: ObservationEntry[] };
  updatedAt: number;
}

/** Modification partielle d'une réponse. */
export type AnswerPatch = Partial<Pick<Answer, 'value' | 'other' | 'observation'>> & {
  defect?: { urgency: Urgency } | null;
  /** `false` retire le repère « À sonder ». */
  probe?: boolean;
  /** Liste complète des observations supplémentaires (vide : retirées). */
  extra?: ObservationEntry[];
};

/** Applique un patch à une réponse (même règle dans l'écran et dans la base). */
export function applyAnswerPatch(answer: Answer, patch: AnswerPatch): void {
  if ('value' in patch) answer.value = patch.value ?? null;
  if ('other' in patch) answer.other = patch.other;
  if ('observation' in patch) answer.observation = patch.observation ?? '';
  if (patch.defect === null) delete answer.defect;
  else if (patch.defect) answer.defect = patch.defect;
  if (patch.probe === true) answer.probe = true;
  else if (patch.probe === false) delete answer.probe;
  if ('extra' in patch) {
    if (patch.extra?.length) answer.extra = patch.extra;
    else delete answer.extra;
  }
}

/** Toutes les observations d'une réponse : la première (`main`), puis les suivantes. */
export function observationsOf(answer: Pick<Answer, 'observation' | 'defect' | 'probe' | 'extra'> | undefined): ObservationEntry[] {
  if (!answer) return [];
  const main: ObservationEntry = {
    id: MAIN_OBSERVATION, text: answer.observation ?? '',
    ...(answer.defect ? { defect: answer.defect } : {}), ...(answer.probe ? { probe: true as const } : {}),
  };
  return [main, ...(answer.extra ?? [])];
}

export interface Photo {
  id: string;
  projectId: string;
  blobId: string;
  instanceId: string | null;
  itemId: string | null;
  kind: 'photo' | 'plan' | 'sketch';
  number: number;
  caption: string;
  order: number;
  annotations: Shape[];
  /** Copie d'une image de la bibliothèque de plans (plans de repérage, lot 7d) : l'original. */
  sourceId?: string;
  addedInRevision: number;
  removedInRevision?: number;
  createdAt: number;
  updatedAt: number;
}

export interface StoredBlob {
  id: string;
  image: Blob;
  thumb: Blob;
  vector?: Blob;
  width: number;
  height: number;
  byteSize: number;
}

export interface Setting {
  key: string;
  value: unknown;
}
