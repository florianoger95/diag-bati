// Description d'un modèle de fiches (rules-as-data). Voir docs/SPEC.md §3.

export type ItemType =
  | 'heading'
  | 'boolean'
  | 'enum'
  | 'multi'
  | 'text'
  | 'number'
  | 'measures'
  | 'actions'
  | 'date'
  | 'datetime'
  | 'photo';

export const ITEM_TYPES: readonly ItemType[] = [
  'heading', 'boolean', 'enum', 'multi', 'text', 'number',
  'measures', 'actions', 'date', 'datetime', 'photo',
];

export type ItemRole = 'comment' | 'recommendation' | 'safety' | 'maintenance';

export interface EnumOption {
  value: string;
  label: string;
  /** Style visuel uniquement (jamais de désordre automatique). */
  warn?: boolean;
}

export interface MeasuresConfig {
  /** Points fixes (« 0 m », « 1 m »…). Absent = lignes libres. */
  points?: string[];
  /** Lignes libres : repère en texte (défaut) ou date (dates de visite supplémentaires). */
  pointType?: 'text' | 'date';
  /** Texte d'aide du repère d'une ligne libre (« Emplacement (ex. cuisine) »). */
  pointLabel?: string;
  columns: { label: string; unit?: string }[];
}

/** Niveau d'un message d'interprétation : favorable, à confirmer, anomalie. */
export type BandLevel = 'ok' | 'warn' | 'alert';

/**
 * Bande de valeurs d'un seuil à plusieurs niveaux (lot 7c) : s'applique aux valeurs strictement
 * inférieures à `below` (la dernière bande, sans `below`, prend tout le reste).
 */
export interface Band {
  below?: number;
  level: BandLevel;
  message: string;
}

export interface Item {
  id: string;
  label: string;
  type: ItemType;
  required: boolean;
  helpText?: string;
  snippets?: string[];
  role?: ItemRole;
  /** Liste d'options, ou nom d'un optionSet du modèle. */
  options?: EnumOption[] | string;
  allowOther?: boolean;
  unit?: string;
  min?: number;
  max?: number;
  measures?: MeasuresConfig;
  history?: boolean;
  /** `document` : photos et PDF joints (archives, cadastre…), imprimés sans numéro. */
  photoKind?: 'photo' | 'plan' | 'document';
  /** Seuils à plusieurs niveaux : nombre, ou première colonne d'un tableau de relevés. */
  bands?: Band[];
  /** Message affiché et imprimé quand la réponse est « Non ». */
  whenFalse?: { level: BandLevel; message: string };
  /** Champ des conditions de visite masqué dans les mises à jour (relevés). */
  firstVisitOnly?: boolean;
  /** Question « Plans de repérage » : copie d'images de la bibliothèque de plans dans la fiche (lot 7d). */
  copyFromReference?: boolean;
  /** Champ observation affiché (défaut : true sauf heading). */
  observation?: boolean;
  multiline?: boolean;
}

export interface Section {
  id: string;
  label: string;
  helpText?: string;
  repeatable?: { noun: string; suggestions?: string[]; min?: number };
  /** Ajouter le sectionFooter du modèle (défaut : true). */
  footer?: boolean;
  /** Ajouter le sectionHeader du modèle (défaut : true). */
  header?: boolean;
  /** Fiche imprimée dans le rapport (défaut : true ; bibliothèque de plans : false, lot 7d). */
  print?: boolean;
  /**
   * Plan sur lequel situer les photos de la fiche : items plan candidats, par ordre de préférence
   * (plans de la fiche elle-même d'abord). `choose` : le plan se choisit sur la fiche (niveau d'une pièce).
   */
  referencePlan?: { items: string[]; choose?: boolean };
  items: Item[];
}

export interface ChecklistTemplate {
  $schema?: string;
  templateId: string;
  version: string;
  label: string;
  description?: string;
  optionSets?: Record<string, EnumOption[]>;
  projectFields: Item[];
  visitFields: Item[];
  /** Items ajoutés en tête de chaque section (plans de repérage, lot 7d). */
  sectionHeader?: Item[];
  sectionFooter?: Item[];
  sections: Section[];
}

/** Item dont les options sont résolues (plus de référence à un optionSet). */
export interface ResolvedItem extends Omit<Item, 'options'> {
  options?: EnumOption[];
  /** Vrai pour les items issus du sectionFooter. */
  fromFooter?: boolean;
  /** Vrai pour les items issus du sectionHeader. */
  fromHeader?: boolean;
}

export interface ResolvedSection extends Omit<Section, 'items'> {
  items: ResolvedItem[];
}

export interface ResolvedTemplate extends Omit<ChecklistTemplate, 'projectFields' | 'visitFields' | 'sectionHeader' | 'sectionFooter' | 'sections' | 'optionSets'> {
  projectFields: ResolvedItem[];
  visitFields: ResolvedItem[];
  sections: ResolvedSection[];
}
