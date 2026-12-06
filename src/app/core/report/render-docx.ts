// Rendu DOCX (bibliothèque docx) du modèle de rapport, pour finir le rapport dans Word (docs/SPEC.md §6).
// Les styles portent des noms proches du modèle Word du cabinet (Corps, Lgende…) ; la police est
// référencée par son nom (Maiandra GD), Word l'affiche si elle est installée.
import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  IStylesOptions,
  LeaderType,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  PageReference,
  Paragraph,
  ParagraphChild,
  Tab,
  TabStopType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from 'docx';
import { Block, PAGE_FORMATS_MM, PageFormat, ParagraphStyle, ReportConfig, ReportModel, ReportPhoto, Run, TocEntry } from './report-model';

export interface RasterImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface DocxLogo { bytes: Uint8Array; type: 'png' | 'jpg'; width: number; height: number }

export interface DocxAssets {
  imageSize(photoId: string): { width: number; height: number };
  /** Image aplatie (JPEG), une à la fois (images de l'annexe comprises). */
  loadRaster(photoId: string): Promise<RasterImage>;
  /** Logo de la page de garde (en-tête de la première page). */
  logo?: DocxLogo;
  /** Petit logo des pages suivantes. */
  logoSmall?: DocxLogo;
  onProgress?(done: number, total: number): void;
}

const TWIP_PER_MM = 56.7;
/** Largeur utile en pixels (96 dpi) pour une page A4. */
const contentPx = (config: ReportConfig) => ((210 - config.page.marginsMm[1] - config.page.marginsMm[3]) / 25.4) * 96;

/** Millimètres → vingtièmes de point (dimensions de page exactes : A4 = 11906 × 16838). */
const twips = (mm: number) => Math.round((mm / 25.4) * 1440);
const hex = (c: string) => c.replace('#', '').toUpperCase();
const NO_BORDER = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
const NO_BORDERS = { top: NO_BORDER, bottom: NO_BORDER, left: NO_BORDER, right: NO_BORDER };

const STYLE_IDS: Record<ParagraphStyle | 'h0' | 'h1' | 'h2' | 'h3', string> = {
  body: 'Corps', caption: 'Lgende', firm: 'Cabinet', note: 'Note', label: 'Corps',
  h0: 'TitreRapport', h1: 'TitreSection', h2: 'TitreInstance', h3: 'SousTitre',
};

function styles(config: ReportConfig): IStylesOptions {
  const font = config.font.family;
  const size = Math.round(config.font.size * 2);
  const color = hex(config.colors.text);
  const style = (id: string, name: string, run: object, paragraph: object = {}) => ({
    id, name, basedOn: 'Normal', next: 'Corps', quickFormat: true, run: { font, color, ...run }, paragraph,
  });
  return {
    default: { document: { run: { font, size, color } } },
    paragraphStyles: [
      style('Corps', 'Corps', { size }, { spacing: { after: 100, line: 276 } }),
      style('Lgende', 'Lgende', { size: size - 3, italics: true, color: hex(config.colors.caption) }, { alignment: AlignmentType.CENTER, spacing: { after: 60 } }),
      style('Cabinet', 'Cabinet', { size: size - 3 }, { spacing: { after: 0 } }),
      style('Note', 'Note', { size: size - 1, bold: true, italics: true }),
      style('TitreRapport', 'Titre rapport', { size: size + 12, bold: true, underline: { type: UnderlineType.SINGLE } }, { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 120 } }),
      style('TitreSection', 'Titre section', { size: size + 6, bold: true, italics: true, underline: { type: UnderlineType.SINGLE }, color: hex(config.colors.heading) }, { spacing: { before: 240, after: 120 }, keepNext: true }),
      // une ligne d'espace de plus avant un titre de sous-chapitre (lot 7a, remarque 17)
      style('TitreInstance', 'Titre instance', { size: size + 2, bold: true, underline: { type: UnderlineType.SINGLE } }, { spacing: { before: 480, after: 80 }, keepNext: true }),
      style('SousTitre', 'Sous-titre', { size, bold: true }, { spacing: { before: 120, after: 60 }, keepNext: true }),
    ],
  };
}

function runs(list: Run[], config: ReportConfig): TextRun[] {
  return list.map((r) => {
    const color = r.revised ? config.colors.revision : r.color;
    return new TextRun({
      text: r.text.replace(/⁠/g, ''),
      bold: r.bold, italics: r.italic,
      underline: r.underline ? { type: UnderlineType.SINGLE } : undefined,
      color: color ? hex(color) : undefined,
    });
  });
}

const align = (a?: 'left' | 'center' | 'right') =>
  a === 'center' ? AlignmentType.CENTER : a === 'right' ? AlignmentType.RIGHT : undefined;

function photoCaption(p: ReportPhoto): string {
  const kind = p.kind === 'photo' ? 'Photo' : p.kind === 'plan' ? 'Plan' : 'Croquis';
  // document joint (lot 7c) : sans numéro
  if (!p.number) return p.caption || kind;
  return `${kind} ${p.number}${p.caption ? ` — ${p.caption}` : ''}`;
}

/** Contenu d'un paragraphe, marqué d'un signet si le sommaire y renvoie. */
function anchored(anchor: string | undefined, children: ParagraphChild[]): ParagraphChild[] {
  return anchor ? [new Bookmark({ id: anchor, children })] : children;
}

function image(raster: RasterImage, maxWidth: number, maxHeight: number): ImageRun {
  let width = maxWidth;
  let height = (width * raster.height) / raster.width;
  if (height > maxHeight) {
    height = maxHeight;
    width = (height * raster.width) / raster.height;
  }
  return new ImageRun({ type: 'jpg', data: raster.bytes, transformation: { width: Math.round(width), height: Math.round(height) } });
}

export async function renderDocx(model: ReportModel, config: ReportConfig, assets: DocxAssets): Promise<Blob> {
  const width = contentPx(config);
  const pageHeightPx = ((297 - config.page.marginsMm[0] - config.page.marginsMm[2]) / 25.4) * 96;
  // une section Word par format de page (lot 7e : synthèse des désordres en A3 paysage)
  const sections: { format: PageFormat; children: (Paragraph | Table)[] }[] = [{ format: config.page.size, children: [] }];
  let children = sections[0].children;
  const total = model.blocks.reduce((n, b) => n + (b.type === 'photos' ? b.photos.length : b.type === 'plan' ? 1 : b.type === 'annex' ? b.images.length : 0), 0);
  let done = 0;
  const load = async (id: string) => {
    const raster = await assets.loadRaster(id);
    assets.onProgress?.(++done, total);
    return raster;
  };

  // sommaire : tabulation droite à points de conduite, au bord de la zone de texte
  const tocTab = Math.round((210 - config.page.marginsMm[1] - config.page.marginsMm[3]) * TWIP_PER_MM);
  const tocLine = (e: TocEntry) => new Paragraph({
    style: 'Corps', spacing: { after: 60 },
    tabStops: [{ type: TabStopType.RIGHT, position: tocTab, leader: LeaderType.DOT }],
    ...(e.level === 2 ? { indent: { left: 320 } } : {}),
    children: [new TextRun({ text: e.text, bold: e.level === 1 }), new TextRun({ children: [new Tab()] }), new PageReference(e.anchor)],
  });

  for (const [index, block] of model.blocks.entries()) {
    switch (block.type) {
      case 'toc': {
        children.push(new Paragraph({ style: STYLE_IDS.h1, pageBreakBefore: true, children: [new TextRun(block.title)] }));
        children.push(...block.entries.map(tocLine));
        if (block.plans.length) {
          children.push(new Paragraph({ style: STYLE_IDS.h1, children: [new TextRun(block.plansTitle)] }));
          children.push(...block.plans.map(tocLine));
        }
        // le corps reprend sur une nouvelle page (sauf si son titre la provoque déjà)
        const next = model.blocks[index + 1];
        if (!(next?.type === 'heading' && next.pageBreakBefore)) children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      }
      case 'heading':
        children.push(new Paragraph({
          style: STYLE_IDS[`h${block.level}`], children: anchored(block.anchor, runs(block.runs, config)),
          // en tête d'une nouvelle section, le saut de section suffit
          alignment: align(block.align), pageBreakBefore: block.pageBreakBefore && !(sections.length > 1 && !children.length) ? true : undefined,
        }));
        break;
      case 'pageFormat':
        if (!children.length) sections.at(-1)!.format = block.format;
        else if (block.format !== sections.at(-1)!.format) {
          sections.push({ format: block.format, children: [] });
          children = sections.at(-1)!.children;
        }
        break;
      case 'table': {
        const mm = PAGE_FORMATS_MM[sections.at(-1)!.format];
        const inner = twips(mm.width - config.page.marginsMm[1] - config.page.marginsMm[3]);
        const sum = block.columns.reduce((s, c) => s + c.width, 0) || 1;
        const columnWidths = block.columns.map((c) => Math.floor((c.width / sum) * inner));
        const line = { style: BorderStyle.SINGLE, size: 4, color: hex(config.colors.text) };
        const borders = { top: line, bottom: line, left: line, right: line };
        const cell = (paragraphs: Run[][], options: { rowSpan?: number; header?: boolean; keepNext?: boolean }) => new TableCell({
          borders, rowSpan: options.rowSpan, margins: { top: 60, bottom: 60, left: 80, right: 80 },
          ...(options.header ? { shading: { fill: 'E7E6E6' } } : {}),
          children: (paragraphs.length ? paragraphs : [[]]).map((p) => new Paragraph({
            style: 'Corps', spacing: { after: 0 }, keepNext: options.keepNext, children: runs(p, config),
          })),
        });
        // en-tête répété sur chaque page ; une ligne et ses sous-lignes fusionnées restent ensemble
        const rows = [new TableRow({
          tableHeader: true, cantSplit: true,
          children: block.columns.map((c) => cell([[{ text: c.title, bold: true }]], { header: true })),
        })];
        let until = 0;
        block.rows.forEach((row, r) => {
          for (const c of row) until = Math.max(until, r + (c.rowSpan ?? 1));
          const keepNext = r + 1 < until;
          rows.push(new TableRow({ cantSplit: true, children: row.map((c) => cell(c.paragraphs, { rowSpan: c.rowSpan, keepNext })) }));
        });
        children.push(new Table({
          rows, columnWidths, layout: TableLayoutType.FIXED, width: { size: columnWidths.reduce((s, w) => s + w, 0), type: WidthType.DXA },
        }));
        break;
      }
      case 'paragraph':
        children.push(new Paragraph({
          // une puce porte déjà le style « ListParagraph » : pas de second style (Word refuserait le fichier)
          ...(block.bullet ? { bullet: { level: 0 } } : { style: STYLE_IDS[block.style ?? 'body'] }),
          children: runs(block.runs, config), alignment: align(block.align),
          ...(block.indent ? { indent: { left: block.indent * 20 } } : {}),
        }));
        break;
      case 'spacer':
        for (let i = 0; i < block.lines; i++) children.push(new Paragraph({ style: 'Corps' }));
        break;
      case 'box': {
        // encadré : tableau d'une cellule bordée
        const line = { style: BorderStyle.SINGLE, size: 6, color: hex(config.colors.text) };
        children.push(new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [new TableRow({ cantSplit: true, children: [new TableCell({
            borders: { top: line, bottom: line, left: line, right: line },
            margins: { top: 100, bottom: 100, left: 140, right: 140 },
            children: [
              new Paragraph({ style: 'Corps', keepNext: true, children: [new TextRun({ text: block.title, bold: true })] }),
              ...block.paragraphs.map((r) => new Paragraph({ style: 'Corps', spacing: { after: 40 }, children: runs(r, config) })),
            ],
          })] })],
        }));
        children.push(new Paragraph({ style: 'Corps' }));
        break;
      }
      case 'pageBreak':
        children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      case 'photos': {
        const cols = Math.max(1, config.photos.columns);
        const cellWidth = width / cols - 12;
        const rows: TableRow[] = [];
        for (let i = 0; i < block.photos.length; i += cols) {
          const cells: TableCell[] = [];
          for (let c = 0; c < cols; c++) {
            const p = block.photos[i + c];
            const content: Paragraph[] = [];
            if (p) {
              content.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [image(await load(p.photoId), cellWidth, pageHeightPx * 0.42)] }));
              content.push(new Paragraph({ style: 'Lgende', children: [new TextRun(photoCaption(p))] }));
            } else {
              content.push(new Paragraph({}));
            }
            cells.push(new TableCell({ children: content, borders: NO_BORDERS, width: { size: 100 / cols, type: WidthType.PERCENTAGE } }));
          }
          rows.push(new TableRow({ children: cells, cantSplit: true }));
        }
        children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE }, borders: { ...NO_BORDERS, insideHorizontal: NO_BORDER, insideVertical: NO_BORDER } }));
        children.push(new Paragraph({ style: 'Corps' }));
        break;
      }
      case 'plan': {
        children.push(new Paragraph({
          alignment: AlignmentType.CENTER, keepNext: true,
          children: [image(await load(block.photo.photoId), width, pageHeightPx * 0.8)],
        }));
        children.push(new Paragraph({
          style: 'Lgende', keepNext: block.legend.length > 0, children: anchored(block.anchor, [new TextRun(photoCaption(block.photo))]),
        }));
        for (const entry of block.legend) {
          children.push(new Paragraph({
            style: 'Corps', children: [new TextRun({ text: '■ ', color: hex(entry.color) }), new TextRun(entry.label)] as ParagraphChild[],
          }));
        }
        break;
      }
      case 'annex': {
        // une image du lexique par page, agrandie à la zone utile (lot 7f) ; marge pour le petit logo de l'en-tête
        for (const [i, id] of block.images.entries()) {
          const picture = [image(await load(id), width, pageHeightPx - 48)];
          children.push(new Paragraph({ alignment: AlignmentType.CENTER, pageBreakBefore: true, children: i === 0 ? anchored(block.anchor, picture) : picture }));
        }
        break;
      }
    }
  }

  const [top, right, bottom, left] = config.page.marginsMm.map((m) => Math.round(m * TWIP_PER_MM));
  // logo de la page de garde en première page, petit logo ensuite ; un logo absent n'est pas remplacé (lot 7a, remarque 12)
  const logoHeader = (logo: DocxLogo | undefined, height: number) => new Header({
    children: [new Paragraph({
      children: logo ? [new ImageRun({
        type: logo.type, data: logo.bytes,
        transformation: { width: Math.round((height * logo.width) / logo.height), height },
      })] : [],
    })],
  });
  const headers = assets.logo || assets.logoSmall
    ? { first: logoHeader(assets.logo, 64), default: logoHeader(assets.logoSmall, 36) }
    : undefined;
  const footer = new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT] }), new TextRun(' / '), new TextRun({ children: [PageNumber.TOTAL_PAGES] })],
    })],
  });

  const size = (format: PageFormat) => {
    const mm = PAGE_FORMATS_MM[format];
    const landscape = mm.width > mm.height;
    // docx attend le petit côté en largeur et pivote la page en paysage
    return {
      width: twips(Math.min(mm.width, mm.height)), height: twips(Math.max(mm.width, mm.height)),
      orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
    };
  };
  // une section vide en fin de rapport (changement de format sans contenu) serait une page blanche
  const used = sections.filter((s, i) => i === 0 || s.children.length);
  const doc = new Document({
    creator: 'Diag bâti',
    // numéros de page du sommaire (champs PAGEREF) : Word propose de les calculer à l'ouverture
    features: { updateFields: model.blocks.some((b) => b.type === 'toc') },
    title: model.fileBaseName,
    styles: styles(config),
    // les sections suivantes reprennent en-têtes (petit logo) et pied de page de la première
    sections: used.map((s, i) => i === 0
      ? {
        properties: { page: { size: size(s.format), margin: { top, right, bottom, left } }, titlePage: !!headers },
        headers,
        footers: { default: footer },
        children: s.children,
      }
      : { properties: { page: { size: size(s.format), margin: { top, right, bottom, left } } }, children: s.children }),
  });
  return Packer.toBlob(doc);
}
