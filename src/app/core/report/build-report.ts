// Construction du rapport (fonction pure) : données de la visite → modèle sémantique (docs/SPEC.md §6).
import { legendColors } from '../annotation/shapes';
import { ActionRow, Answer, MeasureRow, OTHER_VALUE, Photo, Project, URGENCIES, URGENCY_DEFINITIONS, URGENCY_LABELS, Urgency, Visit } from '../model/data';
import { Band, ResolvedItem, ResolvedSection, ResolvedTemplate } from '../model/template';
import { answerKey, collectActions, collectProbes, defectsWithActions, hasValue, interpretation, isRevised } from '../templates/template-engine';
import { applyLexicon, CompiledLexicon, LexiconState, stripExclusions } from './lexicon';
import { findMasterPlan, photoNumbers } from './photo-numbers';
import { diffWords } from './text-diff';
import { Block, FirmInfo, ReportConfig, ReportModel, ReportPhoto, Run, TableCell, TableColumn, text, TocEntry } from './report-model';

export interface ReportInput {
  project: Project;
  visit: Visit;
  template: ResolvedTemplate;
  answers: Answer[];
  /** Photos visibles dans la révision de la visite. */
  photos: Photo[];
  config: ReportConfig;
  lexicon?: CompiledLexicon;
  /** Annexe lexique importée : sans elle, pas d'astérisques. */
  hasAnnex: boolean;
  firm?: FirmInfo;
  /** Date du rapport (ISO). */
  reportDate: string;
  /** Visites précédentes du dossier (mises à jour : dates, historique des témoins). */
  history?: { visit: Visit; answers: Answer[] }[];
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatNumber(n: number): string {
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

function formatDate(iso: string): string {
  const [date, time] = iso.split('T');
  const [y, m, d] = date.split('-');
  if (!y || !m || !d) return iso;
  const day = `${d}/${m}/${y}`;
  if (!time) return day;
  const [hh, mm] = time.split(':');
  return `${day} à ${pad(Number(hh))}h${mm}`;
}

const urgencyLower = (u: Urgency) => URGENCY_LABELS[u].toLowerCase();

/** Interprétation d'un seuil, entre parenthèses (« (proche du seuil, à confirmer) »), lot 7c. */
const bandNote = (band: Band | undefined) => (band ? ` (${band.message.charAt(0).toLocaleLowerCase('fr')}${band.message.slice(1)})` : '');

/** Valeur d'une réponse telle qu'elle s'écrit dans le rapport (sans l'observation). */
export function formatAnswer(item: ResolvedItem, answer: Pick<Answer, 'value' | 'other'> | undefined): string {
  if (!answer || !hasValue(item, answer)) return '';
  const v = answer.value;
  const label = (value: string) => item.options?.find((o) => o.value === value)?.label ?? value;
  switch (item.type) {
    case 'boolean':
      return `${v ? 'Oui' : 'Non'}${bandNote(interpretation(item, v))}`;
    case 'enum':
      return v === OTHER_VALUE ? (answer.other ?? '').trim() : label(v as string);
    case 'multi':
      return [...((v as string[]) ?? []).map(label), answer.other?.trim()].filter(Boolean).join(', ');
    case 'number':
      return `${formatNumber(v as number)}${item.unit ? ` ${item.unit}` : ''}${bandNote(interpretation(item, v))}`;
    case 'date':
    case 'datetime':
      return formatDate(v as string);
    case 'measures': {
      const columns = item.measures?.columns ?? [];
      const dated = item.measures?.pointType === 'date';
      return (v as MeasureRow[])
        .filter((r) => r.values.some((x) => typeof x === 'number') || (dated && r.point))
        .map((r) => {
          const point = dated && r.point ? formatDate(r.point) : r.point;
          const cells = r.values
            .map((x, i) => (typeof x === 'number'
              ? `${columns.length > 1 ? `${columns[i]?.label} ` : ''}${formatNumber(x)}${columns[i]?.unit ? ` ${columns[i].unit}` : ''}`
              : ''))
            .filter(Boolean);
          const note = bandNote(interpretation(item, r.values[0]));
          return `${point ? `${point}${cells.length ? ' : ' : ''}` : ''}${cells.join(' ; ')}${note}${r.note ? ` (${r.note})` : ''}`;
        })
        .join(' – ');
    }
    case 'actions':
      return (v as ActionRow[]).filter((r) => r.text.trim()).map((r) => r.text.trim()).join(' ; ');
    default:
      return String(v ?? '').trim();
  }
}

/** Constructeur : garde l'état du lexique (mode « première occurrence »). */
class Builder {
  blocks: Block[] = [];
  readonly photoIds = new Set<string>();
  readonly terms: string[] = [];
  private readonly lexState: LexiconState;
  private readonly answers: Map<string, Answer>;
  private readonly photosByTarget = new Map<string, Photo[]>();
  /** Numéros dans l'ordre des pages (même calcul que l'affichage dans l'app). */
  readonly numbers: Map<string, number>;

  constructor(readonly input: ReportInput) {
    this.lexState = { mode: input.config.lexicon.mark, seen: new Set() };
    this.answers = new Map(input.answers.map((a) => [answerKey(a.instanceId, a.itemId), a]));
    this.numbers = photoNumbers(input.template, input.visit, input.photos, input.config);
    for (const p of [...input.photos].sort((a, b) => a.order - b.order || a.number - b.number)) {
      const key = answerKey(p.instanceId ?? '', p.itemId ?? '');
      this.photosByTarget.set(key, [...(this.photosByTarget.get(key) ?? []), p]);
    }
  }

  get colors() {
    return this.input.config.colors;
  }

  /** Passages modifiés par une mise à jour : état de référence, ou null si rien n'est à surligner. */
  reference(answer: Answer | undefined): { ref?: NonNullable<Answer['baseline']> } | null {
    const { visit, config } = this.input;
    if (!answer || !isRevised(answer, visit.revision, config.revisionHighlight)) return null;
    return { ref: config.revisionHighlight === 'latest' ? answer.inherited : answer.baseline };
  }

  /** Runs d'un texte, avec en violet ce qui diffère du texte de référence. */
  revisedRuns(current: string, reference: { ref?: unknown } | null, before: string | undefined, style: Omit<Run, 'text'> = {}): Run[] {
    if (!current) return [];
    if (!reference) return [text(this.lex(current), style)];
    if (before === undefined) return [text(this.lex(current), { ...style, revised: true })];
    return diffWords(before, current).map((s) => text(this.lex(s.text), { ...style, ...(s.added ? { revised: true } : {}) }));
  }

  /** Applique le lexique à un texte du corps du rapport. */
  lex(t: string): string {
    const clean = stripExclusions(t);
    if (!this.input.lexicon || !this.input.hasAnnex) return clean;
    const result = applyLexicon(t, this.input.lexicon, this.lexState);
    for (const term of result.terms) if (!this.terms.includes(term)) this.terms.push(term);
    return result.text;
  }

  answer(instanceId: string, itemId: string): Answer | undefined {
    return this.answers.get(answerKey(instanceId, itemId));
  }

  photosOf(instanceId: string | null, itemId: string | null): Photo[] {
    return this.photosByTarget.get(answerKey(instanceId ?? '', itemId ?? '')) ?? [];
  }

  number(p: Photo): number {
    return this.numbers.get(p.id) ?? p.number;
  }

  /** « photos 1, 2 » */
  photoRefs(photos: Photo[]): string {
    return `photo${photos.length > 1 ? 's' : ''} ${photos.map((p) => this.number(p)).join(', ')}`;
  }

  /** Image du rapport : sa légende saisie, sinon le libellé de sa question (lot 7b, remarque 1). */
  /** Image du rapport : sa légende saisie, sinon le libellé de sa question (lot 7b, remarque 1). Document joint : sans numéro (0). */
  reportPhoto(p: Photo, fallback = '', numbered = true): ReportPhoto {
    this.photoIds.add(p.id);
    return { photoId: p.id, number: numbered ? this.number(p) : 0, kind: p.kind, caption: this.lex(p.caption.trim()) || fallback };
  }

  planBlock(p: Photo, fallback = '', numbered = true): Block {
    const colors = new Set(legendColors(p.annotations));
    const legend = this.input.project.legend.filter((l) => colors.has(l.color.toLowerCase()));
    return { type: 'plan', photo: this.reportPhoto(p, fallback, numbered), legend };
  }

  heading(level: 0 | 1 | 2 | 3, t: string, extra: Partial<Extract<Block, { type: 'heading' }>> = {}): void {
    this.blocks.push({ type: 'heading', level, runs: [text(t)], ...extra });
  }

  paragraph(runs: Run[], extra: Partial<Extract<Block, { type: 'paragraph' }>> = {}): void {
    this.blocks.push({ type: 'paragraph', runs, ...extra });
  }
}

// ---- page de garde ---------------------------------------------------------------

function cover(b: Builder, masterPlan: Photo | undefined): number {
  const { project, visit, template, config, firm, reportDate } = b.input;
  if (firm?.name) b.paragraph([text(firm.name, { bold: true })], { style: 'firm' });
  for (const line of firm?.lines ?? []) if (line.trim()) b.paragraph([text(line)], { style: 'firm' });
  b.blocks.push({ type: 'spacer', lines: 2 });
  const projet = String(project.fields['projet'] ?? '').trim();
  if (projet) b.paragraph([text(projet, { bold: true })], { align: 'right' });
  const adresse = String(project.fields['adresse'] ?? '').trim();
  if (adresse) b.paragraph([text(adresse)], { align: 'right' });
  b.blocks.push({ type: 'spacer', lines: 2 });
  b.heading(0, config.title, { align: 'center' });
  if (visit.revision > 0) {
    // « 17/09/2026 – Mise à jour suite à curage le 23/10/2026 », les mises à jour en violet
    const visits = [...(b.input.history ?? []).map((h) => h.visit), visit].sort((x, y) => x.revision - y.revision);
    const dateOf = (v: Visit) => formatDate(String(v.fields['date-visite'] ?? '').split('T')[0] || new Date(v.createdAt).toISOString().split('T')[0]);
    const runs: Run[] = [text(dateOf(visits[0]), { italic: true })];
    for (const v of visits.slice(1)) {
      runs.push(text(` – Mise à jour${v.reason ? ` ${v.reason}` : ''} le ${dateOf(v)}`, { italic: true, revised: true }));
    }
    b.paragraph(runs, { align: 'center' });
  } else {
    b.paragraph([text(formatDate(reportDate), { italic: true })], { align: 'center' });
  }
  b.blocks.push({ type: 'spacer', lines: 1 });
  for (const field of template.visitFields) {
    const raw = (visit.fields[field.id] as Answer['value']) ?? null;
    if (field.type === 'photo') {
      // documents joints (lot 7c, remarque 7) : après le préambule, sans numéro
      const docs = b.photosOf(null, field.id);
      const photos = docs.filter((p) => p.kind === 'photo').map((p) => b.reportPhoto(p, field.label, false));
      if (photos.length) b.blocks.push({ type: 'photos', photos });
      for (const p of docs.filter((d) => d.kind !== 'photo')) b.blocks.push(b.planBlock(p, field.label, false));
      continue;
    }
    if (field.type === 'text' && field.multiline) {
      // préambule (lot 7c, remarque 2) : après la date et la météo, un paragraphe par bloc de texte
      const paragraphs = (typeof raw === 'string' ? raw : '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
      if (paragraphs.length) b.blocks.push({ type: 'spacer', lines: 1 });
      for (const para of paragraphs) b.paragraph([text(b.lex(para.replace(/\n/g, ' ')))]);
      continue;
    }
    if (field.type === 'measures' && field.measures?.pointType === 'date') {
      // dates de visite supplémentaires (lot 7c, remarque 6) : une ligne par date
      for (const row of Array.isArray(raw) ? (raw as MeasureRow[]) : []) {
        const line = formatAnswer(field, { value: [row] });
        if (line) b.paragraph([text('Visite du ', { bold: true, italic: true }), text(line, { italic: true })]);
      }
      continue;
    }
    const value = formatAnswer(field, { value: raw });
    if (value) b.paragraph([text(`${field.label} : `, { bold: true, italic: true }), text(value, { italic: true })]);
  }
  if (masterPlan) {
    b.blocks.push({ type: 'spacer', lines: 1 });
    b.blocks.push(b.planBlock(masterPlan));
  }
  // l'encadré « Légende » est inséré ici une fois le corps rédigé (note du lexique selon les mots marqués)
  return b.blocks.length;
}

// ---- corps -------------------------------------------------------------------------

/** Mesures avec historique (témoins de fissure) : relevés datés de chaque visite. */
function measureHistory(b: Builder, instanceId: string, item: ResolvedItem): string {
  const { history = [], visit } = b.input;
  const entries = [...history.map((h) => ({ visit: h.visit, answers: h.answers })), { visit, answers: b.input.answers }];
  const rows = new Map<string, { point: string; steps: string[] }>();
  for (const entry of entries) {
    const answer = entry.answers.find((a) => a.instanceId === instanceId && a.itemId === item.id);
    const date = formatDate(String(entry.visit.fields['date-visite'] ?? '').split('T')[0]);
    for (const row of (answer?.value as MeasureRow[] | null) ?? []) {
      const cells = formatAnswer({ ...item, measures: item.measures }, { value: [{ ...row, point: '' }] });
      if (!cells) continue;
      const step = `${cells}${date ? ` (${date})` : ''}`;
      const current = rows.get(row.id) ?? { point: row.point, steps: [] };
      // un relevé identique au précédent n'est pas répété
      if (current.steps.at(-1)?.replace(/ \(.*\)$/, '') !== cells) current.steps.push(step);
      current.point = row.point || current.point;
      rows.set(row.id, current);
    }
  }
  return [...rows.values()].map((r) => `${r.point ? `${r.point} : ` : ''}${r.steps.join(', puis ')}`).join(' – ');
}

function itemParagraph(b: Builder, instanceId: string, item: ResolvedItem): Run[] | null {
  const answer = b.answer(instanceId, item.id);
  const photos = b.photosOf(instanceId, item.id).filter((p) => p.kind === 'photo');
  const value = item.type === 'photo' ? '' : item.history && item.type === 'measures' ? measureHistory(b, instanceId, item) : formatAnswer(item, answer);
  const observation = (answer?.observation ?? '').trim();
  const extras = (answer?.extra ?? []).some((o) => o.text.trim() || o.defect || o.probe);
  if (!value && !observation && !answer?.defect && !answer?.probe && !photos.length && !extras) return null;
  const reference = b.reference(answer);
  const refValue = reference?.ref ? formatAnswer(item, reference.ref) : undefined;
  const runs: Run[] = [text(`- ${item.label}${value || observation ? ' : ' : ''}`)];
  if (value) {
    const changed = reference && (refValue === undefined || refValue !== value) && !item.history;
    runs.push(text(b.lex(value), changed ? { revised: true } : {}));
    if (observation && !/[.!?:;]$/.test(value)) runs.push(text('.'));
  }
  if (observation) {
    if (value) runs.push(text(' '));
    runs.push(...b.revisedRuns(observation, reference, reference?.ref ? reference.ref.observation.trim() : undefined));
  }
  if (answer?.defect) {
    runs.push(text(` — Désordre (${urgencyLower(answer.defect.urgency)})`, { bold: true, color: b.colors.defect }));
  }
  if (answer?.probe) runs.push(text(' — À sonder', { bold: true, color: b.colors.accent }));
  if (photos.length) runs.push(text(` — ${b.photoRefs(photos)}`, { italic: true }));
  return runs;
}

/** Observations 2…n : un paragraphe chacune, à la ligne et sans retrait, avec ses repères (désordre, à sonder). */
function extraParagraphs(b: Builder, instanceId: string, item: ResolvedItem): Block[] {
  const answer = b.answer(instanceId, item.id);
  const reference = b.reference(answer);
  const blocks: Block[] = [];
  for (const o of answer?.extra ?? []) {
    const obs = o.text.trim();
    if (!obs && !o.defect && !o.probe) continue;
    const before = reference?.ref ? reference.ref.extra?.find((x) => x.id === o.id)?.text.trim() : undefined;
    const runs: Run[] = b.revisedRuns(obs, reference, before);
    if (o.defect) runs.push(text(`${obs ? ' ' : ''}— Désordre (${urgencyLower(o.defect.urgency)})`, { bold: true, color: b.colors.defect }));
    if (o.probe) runs.push(text(`${obs || o.defect ? ' ' : ''}— À sonder`, { bold: true, color: b.colors.accent }));
    blocks.push({ type: 'paragraph', runs });
  }
  return blocks;
}

function footerBlocks(b: Builder, instanceId: string, item: ResolvedItem): Block[] {
  const answer = b.answer(instanceId, item.id);
  if (!answer) return [];
  const label: Block = { type: 'paragraph', runs: [text(`${item.label} :`, { italic: true, underline: true })], style: 'label' };
  const reference = b.reference(answer);
  if (item.type === 'actions') {
    const rows = ((answer.value as ActionRow[] | null) ?? []).filter((r) => r.text.trim());
    if (!rows.length) return [];
    const before = reference?.ref ? ((reference.ref.value as ActionRow[] | null) ?? []) : undefined;
    return [label, ...rows.map((r): Block => {
      const unchanged = before?.some((o) => o.id === r.id && o.text.trim() === r.text.trim() && o.urgency === r.urgency);
      return {
        type: 'paragraph', bullet: true,
        runs: [text(`${b.lex(r.text.trim())} (${urgencyLower(r.urgency)})`, reference && !unchanged ? { revised: true } : {})],
      };
    })];
  }
  const body = [formatAnswer(item, answer), answer.observation.trim()].filter(Boolean).join('\n');
  if (!body) return [];
  const refBody = reference?.ref ? [formatAnswer(item, reference.ref), reference.ref.observation.trim()].filter(Boolean).join('\n') : undefined;
  return [label, ...body.split(/\n+/).map((line, i): Block => ({
    type: 'paragraph',
    runs: b.revisedRuns(line.trim(), reference, refBody === undefined ? undefined : (refBody.split(/\n+/)[i] ?? '').trim()),
  }))];
}

/** Blocs d'une instance (vide → []). */
/**
 * Une fiche (lot 7b, remarques 1, 15 et 16) : plans et croquis en tête, puis vues d'ensemble (questions de type photo),
 * puis chaque question suivie de ses photos, et la synthèse de la fiche en dernier.
 */
function instanceBlocks(b: Builder, section: ResolvedSection, instanceId: string, skip: Set<string>): Block[] {
  const plans: Block[] = [];
  const overview: ReportPhoto[] = [];
  const blocks: Block[] = [];
  let pendingHeading: Block | null = null;
  const footer: Block[] = [];
  for (const item of section.items) {
    if (item.type === 'heading') {
      pendingHeading = { type: 'heading', level: 3, runs: [text(item.label)] };
      continue;
    }
    if (item.fromFooter) {
      footer.push(...footerBlocks(b, instanceId, item));
      continue;
    }
    const images = b.photosOf(instanceId, item.id).filter((p) => !skip.has(p.id));
    for (const p of images) if (p.kind !== 'photo') plans.push(b.planBlock(p, item.label));
    const photos = images.filter((p) => p.kind === 'photo').map((p) => b.reportPhoto(p, item.label));
    if (item.type === 'photo') {
      overview.push(...photos);
      const runs = itemParagraph(b, instanceId, item);
      if (!runs || !runs[1].text) continue; // un item photo sans observation : ses images suffisent
      if (pendingHeading) blocks.push(pendingHeading);
      pendingHeading = null;
      blocks.push({ type: 'paragraph', runs }, ...extraParagraphs(b, instanceId, item));
      continue;
    }
    const runs = itemParagraph(b, instanceId, item);
    if (!runs && !photos.length) continue;
    if (pendingHeading) blocks.push(pendingHeading);
    pendingHeading = null;
    if (runs) blocks.push({ type: 'paragraph', runs }, ...extraParagraphs(b, instanceId, item));
    if (photos.length) blocks.push({ type: 'photos', photos });
  }
  return [...plans, ...(overview.length ? [{ type: 'photos', photos: overview } as Block] : []), ...blocks, ...footer];
}

function body(b: Builder, skip: Set<string>): void {
  const { visit, template, config } = b.input;
  // la bibliothèque de plans et photos de référence n'est pas imprimée (lot 7d, remarque 3)
  for (const section of template.sections.filter((s) => s.print !== false)) {
    const instances = visit.instances.filter((i) => i.sectionId === section.id).sort((a, c) => a.order - c.order);
    const parts = instances
      .map((inst) => ({ inst, blocks: instanceBlocks(b, section, inst.id, skip) }))
      .filter((p) => p.blocks.length || config.emptyInstance === 'show');
    if (!parts.length) continue;
    b.heading(1, section.label.toLocaleUpperCase('fr'), { pageBreakBefore: config.sectionPageBreak });
    for (const { inst, blocks } of parts) {
      if (section.repeatable) b.heading(2, inst.label.toLocaleUpperCase('fr'));
      if (!blocks.length) b.paragraph([text('Non visité.', { italic: true })]);
      b.blocks.push(...blocks);
    }
  }
  // pas de reportage photographique : une image rattachée à aucune question n'est pas imprimée (lot 7a, remarque 19)
}

function conclusion(b: Builder): void {
  const { visit, config } = b.input;
  const plans = b.photosOf(null, '__conclusion');
  const paragraphs = visit.conclusion.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (!paragraphs.length && !plans.length) return;
  b.heading(1, config.headings.conclusion, { pageBreakBefore: true });
  for (const p of plans) b.blocks.push(b.planBlock(p));
  for (const para of paragraphs) {
    const full = b.lex(para.replace(/\n/g, ' '));
    // « Fissures importantes - … » : l'entrée en gras
    const lead = /^(.{2,60}?\s[-–—])\s/.exec(full);
    b.paragraph(lead ? [text(lead[1], { bold: true }), text(full.slice(lead[1].length))] : [text(full)]);
  }
}

/** Colonnes de la synthèse des désordres (lot 7e, remarque 10 et relecture : 6 colonnes). */
const DEFECT_COLUMNS: TableColumn[] = [
  { title: 'N°', width: 0.05 },
  { title: 'Localisation et dénomination', width: 0.19 },
  { title: 'Observation', width: 0.29 },
  { title: 'Urgence', width: 0.09 },
  { title: 'Préconisation', width: 0.28 },
  { title: 'Échéance', width: 0.1 },
];

/**
 * Synthèse des désordres (lot 7e) : tableau en A3 paysage, une ligne par désordre triée par urgence, ses préconisations
 * en sous-lignes (les quatre premières cellules fusionnées). Définitions des urgences dans l'encadré « Légende » ;
 * pas de n° de photos (lot 7a, remarques 14 et 20).
 */
function defects(b: Builder): void {
  const { template, visit, answers, config } = b.input;
  const list = defectsWithActions(template, visit, answers);
  if (!list.length) {
    b.heading(1, config.headings.defects, { pageBreakBefore: true });
    b.paragraph([text('Aucun désordre relevé.', { italic: true })]);
    return;
  }
  const cell = (...paragraphs: Run[][]): TableCell => ({ paragraphs });
  const rows: TableCell[][] = [];
  list.forEach(({ defect: d, actions }, i) => {
    const span = Math.max(1, actions.length);
    const obs = d.observation.trim();
    const head: TableCell[] = [
      cell([text(String(i + 1))]),
      cell([text(d.instanceLabel, { bold: true })], [text(d.itemLabel)]),
      obs ? cell([text(b.lex(obs))]) : cell(),
      cell([text(URGENCY_LABELS[d.urgency], { bold: true })]),
    ].map((c) => (span > 1 ? { ...c, rowSpan: span } : c));
    const action = (a: ActionRow | undefined): TableCell[] => (a
      ? [cell([text(b.lex(a.text.trim()))]), cell([text(URGENCY_LABELS[a.urgency])])]
      : [cell(), cell()]);
    rows.push([...head, ...action(actions[0])]);
    for (const a of actions.slice(1)) rows.push(action(a));
  });
  b.blocks.push({ type: 'pageFormat', format: 'A3-landscape' });
  b.heading(1, config.headings.defects, { pageBreakBefore: true });
  b.blocks.push({ type: 'table', columns: DEFECT_COLUMNS, rows });
  b.blocks.push({ type: 'pageFormat', format: config.page.size });
}

/** Récapitulatif des sondages à réaliser : repères « À sonder » encore posés. Omis s'il n'y en a pas. */
function probes(b: Builder): void {
  const { template, visit, answers, config } = b.input;
  const list = collectProbes(template, visit, answers).filter((p) => !p.done);
  if (!list.length) return;
  b.heading(1, config.headings.probes ?? 'RÉCAPITULATIF DES SONDAGES À RÉALISER');
  for (const p of list) {
    const photos = b.photosOf(p.instanceId, p.itemId).filter((x) => x.kind === 'photo');
    const obs = p.observation.trim();
    b.paragraph([
      text(`${p.instanceLabel} — ${p.itemLabel}`, { bold: true }),
      text(obs ? ` : ${b.lex(obs)}` : ''),
      text(photos.length ? ` (${b.photoRefs(photos)})` : '', { italic: true }),
    ], { bullet: true });
  }
}

function works(b: Builder): void {
  const { template, visit, answers, config } = b.input;
  const safety = collectActions(template, visit, answers, 'safety');
  const recos = collectActions(template, visit, answers, 'recommendation');
  const maintenance = collectActions(template, visit, answers, 'maintenance');
  if (!safety.length && !recos.length && !maintenance.length) return;
  b.heading(1, config.headings.works, { pageBreakBefore: true });
  if (safety.length) {
    b.heading(3, config.headings.safety);
    for (const a of safety) b.paragraph([text(`${b.lex(a.text.trim())} (${urgencyLower(a.urgency)}) — ${a.instanceLabel}`)], { bullet: true });
  }
  for (const u of URGENCIES) {
    const group = recos.filter((a) => a.urgency === u);
    if (!group.length) continue;
    b.heading(3, URGENCY_LABELS[u]);
    for (const a of group) b.paragraph([text(`${b.lex(a.text.trim())} — ${a.instanceLabel}`)], { bullet: true });
  }
  if (maintenance.length) {
    b.heading(3, config.headings.maintenance);
    for (const a of maintenance) b.paragraph([text(`${b.lex(a.text.trim())} — ${a.instanceLabel}`)], { bullet: true });
  }
}

function lexiconAnnex(b: Builder): void {
  const { config, lexicon, hasAnnex } = b.input;
  if (!lexicon || !hasAnnex) return;
  let pages: 'all' | number[] = 'all';
  if (config.lexicon.annex === 'used') {
    if (!b.terms.length) return;
    const groups = new Set(lexicon.lexicon.terms.filter((t) => b.terms.includes(t.id)).map((t) => t.group));
    pages = [...new Set(lexicon.lexicon.groups.filter((g) => groups.has(g.id)).flatMap((g) => g.annexPages))].sort((x, y) => x - y);
  }
  // pas de titre ajouté : l'annexe importée porte déjà « ANNEXE – LEXIQUE » sur sa première page
  b.blocks.push({ type: 'annex', pages });
}

/**
 * Sommaire (lot 7b, remarque 13) : ancre chaque chapitre (niveau 1), sous-chapitre (niveau 2), plan et l'annexe,
 * puis renvoie le bloc qui les liste.
 */
function tableOfContents(b: Builder): Block {
  const { headings } = b.input.config;
  const entries: TocEntry[] = [];
  const plans: TocEntry[] = [];
  let n = 0;
  b.blocks = b.blocks.map((block) => {
    if (block.type === 'heading' && (block.level === 1 || block.level === 2)) {
      const anchor = `toc_${++n}`;
      entries.push({ level: block.level, text: block.runs.map((r) => r.text).join(''), anchor });
      return { ...block, anchor };
    }
    if (block.type === 'plan' && block.photo.kind === 'plan' && block.photo.number > 0) {
      const anchor = `toc_${++n}`;
      plans.push({ level: 1, text: `Plan ${block.photo.number}${block.photo.caption ? ` — ${block.photo.caption}` : ''}`, anchor });
      return { ...block, anchor };
    }
    if (block.type === 'annex') {
      const anchor = `toc_${++n}`;
      entries.push({ level: 1, text: headings.lexicon, anchor });
      return { ...block, anchor };
    }
    return block;
  });
  return { type: 'toc', title: headings.toc ?? 'SOMMAIRE', entries, plansTitle: headings.plans ?? 'LISTE DES PLANS', plans };
}

/** Encadré « Légende » de la page de garde : astérisque du lexique (si des mots sont marqués) et urgences (lot 7a, remarque 14). */
function legendBox(b: Builder): Block {
  const paragraphs: Run[][] = [];
  if (b.terms.length && b.input.lexicon) paragraphs.push([text(b.input.lexicon.lexicon.note)]);
  for (const u of URGENCIES) paragraphs.push([text(URGENCY_LABELS[u], { bold: true }), text(` : ${URGENCY_DEFINITIONS[u]}`)]);
  return { type: 'box', title: 'Légende', paragraphs };
}

export function buildReport(input: ReportInput): ReportModel {
  const b = new Builder(input);
  const { config, project } = input;
  const masterPlan = findMasterPlan(input.photos, config);
  const skip = new Set(masterPlan ? [masterPlan.id] : []);
  let legendPosition = -1;
  let tocPosition = -1;
  for (const block of config.blocks) {
    switch (block) {
      case 'cover':
        legendPosition = cover(b, masterPlan);
        break;
      case 'toc':
        tocPosition = b.blocks.length;
        break;
      case 'body':
        body(b, skip);
        break;
      case 'conclusion':
        conclusion(b);
        break;
      case 'defects':
        defects(b);
        break;
      case 'works':
        works(b);
        break;
      case 'probes':
        probes(b);
        break;
      case 'lexicon':
        lexiconAnnex(b);
        break;
    }
  }
  // sommaire d'abord (il suit l'encadré, inséré ensuite plus haut)
  if (tocPosition >= 0) {
    const toc = tableOfContents(b);
    b.blocks.splice(tocPosition, 0, toc);
  }
  if (legendPosition >= 0) b.blocks.splice(legendPosition, 0, { type: 'spacer', lines: 2 }, legendBox(b));
  const name = String(project.fields['projet'] ?? '').trim();
  const fileBaseName = `${project.reference}${name ? ` ${name}` : ''}`.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return { blocks: b.blocks, photoIds: [...b.photoIds], photoNumbers: Object.fromEntries(b.numbers), lexiconTerms: b.terms, fileBaseName };
}
