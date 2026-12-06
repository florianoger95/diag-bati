// Modèle de rapport intermédiaire, commun au PDF et au DOCX (docs/SPEC.md §6).
import { LegendEntry, Photo } from '../model/data';

export type BlockId = 'cover' | 'toc' | 'body' | 'conclusion' | 'defects' | 'works' | 'probes' | 'lexicon';

export interface ReportConfig {
  page: { size: 'A4'; marginsMm: [number, number, number, number] };
  title: string;
  font: { family: string; size: number };
  colors: { text: string; heading: string; revision: string; defect: string; accent: string; caption: string };
  blocks: BlockId[];
  sectionPageBreak: boolean;
  revisionHighlight: 'latest' | 'all';
  photos: { columns: number; maxLongSide: number; jpegQuality: number; planMaxLongSide: number };
  emptyInstance: 'omit' | 'show';
  masterPlanItem?: string;
  lexicon: { mark: 'every' | 'first'; annex: 'all' | 'used' };
  headings: { conclusion: string; defects: string; works: string; safety: string; maintenance: string; lexicon: string; probes?: string; toc?: string; plans?: string };
  footer: string;
}

export interface FirmInfo {
  name: string;
  lines: string[];
}

/** Morceau de texte avec sa mise en forme. */
export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** Couleur explicite (désordre, légende) ; sinon couleur du texte. */
  color?: string;
  /** Passage modifié lors d'une mise à jour (rendu en violet). */
  revised?: boolean;
}

export type ParagraphStyle = 'body' | 'caption' | 'firm' | 'note' | 'label';

export interface ReportPhoto {
  photoId: string;
  number: number;
  kind: Photo['kind'];
  /** Légende saisie, sinon libellé de la question (lot 7b, remarque 1). */
  caption: string;
}

/** Ligne du sommaire : renvoie au bloc portant la même ancre. */
export interface TocEntry {
  level: 1 | 2;
  text: string;
  anchor: string;
}

export type Block =
  | { type: 'heading'; level: 0 | 1 | 2 | 3; runs: Run[]; align?: 'left' | 'center' | 'right'; pageBreakBefore?: boolean; anchor?: string }
  | { type: 'paragraph'; runs: Run[]; style?: ParagraphStyle; align?: 'left' | 'center' | 'right'; bullet?: boolean; indent?: number }
  | { type: 'photos'; photos: ReportPhoto[] }
  | { type: 'plan'; photo: ReportPhoto; legend: LegendEntry[]; anchor?: string }
  | { type: 'spacer'; lines: number }
  /** Encadré (« Légende » en tête du rapport) : un titre et des lignes. */
  | { type: 'box'; title: string; paragraphs: Run[][] }
  | { type: 'pageBreak' }
  | { type: 'annex'; pages: 'all' | number[]; anchor?: string }
  /** Sommaire (lot 7b, remarque 13) : seul sur sa page, chapitres puis liste des plans. */
  | { type: 'toc'; title: string; entries: TocEntry[]; plansTitle: string; plans: TocEntry[] };

export interface ReportModel {
  blocks: Block[];
  /** Photos référencées (à préparer pour le rendu). */
  photoIds: string[];
  /** Numéro de chaque image dans le rapport (pastilles reliées aux photos). */
  photoNumbers: Record<string, number>;
  /** Termes du lexique marqués d'un astérisque. */
  lexiconTerms: string[];
  fileBaseName: string;
}

export const text = (t: string, style: Omit<Run, 'text'> = {}): Run => ({ text: t, ...style });
