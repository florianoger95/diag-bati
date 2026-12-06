import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { DocxAssets, renderDocx } from './render-docx';
import { Block, ReportConfig, ReportModel } from './report-model';

// JPEG 1×1 valide
const JPEG = Uint8Array.from(atob(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////' +
  '2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AP//Z',
), (c) => c.charCodeAt(0));

const config = {
  page: { size: 'A4', marginsMm: [18, 20, 18, 20] }, title: 'ÉTAT', font: { family: 'Maiandra GD', size: 10.5 },
  colors: { text: '#000000', heading: '#000000', revision: '#7030A0', defect: '#C00000', accent: '#1F4E79', caption: '#44546A' },
  blocks: [], sectionPageBreak: true, revisionHighlight: 'all',
  photos: { columns: 2, maxLongSide: 1200, jpegQuality: 0.72, planMaxLongSide: 2000 },
  emptyInstance: 'omit', lexicon: { mark: 'every', annex: 'all' },
  headings: { conclusion: '', defects: '', works: '', safety: '', maintenance: '', lexicon: '' }, footer: '{page} / {pages}',
} as ReportConfig;

const assets = (partial: Partial<DocxAssets> = {}): DocxAssets => ({
  imageSize: () => ({ width: 1200, height: 900 }),
  loadRaster: async () => ({ bytes: JPEG, width: 1200, height: 900 }),
  ...partial,
});

const blocks: Block[] = [
  { type: 'heading', level: 0, runs: [{ text: "ÉTAT ET DIAGNOSTIC DE L'EXISTANT" }], align: 'center' },
  { type: 'paragraph', runs: [{ text: 'PROJET TEST', bold: true }], align: 'right' },
  { type: 'heading', level: 1, runs: [{ text: 'DIAGNOSTIC COUVERTURE' }], pageBreakBefore: true },
  { type: 'paragraph', runs: [{ text: '- État des tuiles : Mauvais. ' }, { text: 'Désordre (court terme)', bold: true, color: '#C00000' }] },
  { type: 'paragraph', runs: [{ text: 'Démousser' }], bullet: true },
  { type: 'paragraph', runs: [{ text: 'Ajouté après curage', revised: true }] },
  { type: 'photos', photos: [
    { photoId: 'a', number: 1, kind: 'photo', caption: 'Souche' },
    { photoId: 'b', number: 2, kind: 'photo', caption: '' },
    { photoId: 'c', number: 3, kind: 'photo', caption: '' },
  ] },
  { type: 'plan', photo: { photoId: 'p', number: 4, kind: 'plan', caption: 'Plan RDC' }, legend: [{ color: '#ff0000', label: 'Fissure structurelle' }] },
  { type: 'annex', images: ['l1', 'l2'] },
];
const model: ReportModel = { blocks, photoIds: ['a', 'b', 'c', 'p'], photoNumbers: {}, lexiconTerms: [], fileBaseName: 'Test' };

async function unzip(blob: Blob) {
  return JSZip.loadAsync(await blob.arrayBuffer());
}

describe('renderDocx', () => {
  it('produit un document Word valide avec le texte, les styles et la police', async () => {
    const zip = await unzip(await renderDocx(model, config, assets()));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc).toContain('ÉTAT ET DIAGNOSTIC DE L&apos;EXISTANT');
    // jamais deux styles sur un même paragraphe (Word signalerait un fichier endommagé)
    expect(doc).not.toMatch(/<w:pStyle [^>]*\/><w:pStyle/);
    expect(doc).toContain('Désordre (court terme)');
    expect(doc).toContain('C00000');
    expect(doc).toContain('7030A0'); // passage révisé en violet
    expect(doc).toContain('Photo 1 — Souche');
    expect(doc).not.toContain('(État des tuiles)'); // plus de renvoi sous les photos (lot 7b)
    expect(doc).toContain('Fissure structurelle');
    expect(doc).toMatch(/<w:pageBreakBefore\/>/);
    const styles = await zip.file('word/styles.xml')!.async('string');
    expect(styles).toContain('Maiandra GD');
    expect(styles).toContain('w:styleId="Corps"');
  });

  it('met les photos dans un tableau sans bordure de 2 colonnes et le plan en pleine largeur', async () => {
    const zip = await unzip(await renderDocx(model, config, assets()));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect((doc.match(/<w:tbl>/g) ?? []).length).toBe(1);
    expect((doc.match(/<w:tr>|<w:tr /g) ?? []).length).toBe(2); // 3 photos → 2 lignes
    expect((doc.match(/<a:blip /g) ?? []).length).toBe(4 + 2); // 3 photos, 1 plan, 2 images d'annexe
  });

  it('logo de garde en en-tête de première page, petit logo sur les suivantes, pagination et annexe (lot 7a)', async () => {
    const zip = await unzip(await renderDocx(model, config, assets({
      logo: { bytes: JPEG, type: 'jpg', width: 300, height: 120 },
      logoSmall: { bytes: JPEG, type: 'jpg', width: 300, height: 120 },
    })));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc).toContain('<w:titlePg/>');
    expect(doc).toMatch(/<w:headerReference w:type="first"/);
    expect(doc).toMatch(/<w:headerReference w:type="default"/);
    const headers = Object.keys(zip.files).filter((f) => /word\/header\d*\.xml/.test(f));
    const extents = await Promise.all(headers.map(async (f) => Number(/<wp:extent cx="\d+" cy="(\d+)"/.exec(await zip.file(f)!.async('string'))?.[1] ?? 0)));
    expect(extents.filter(Boolean).length).toBe(2);
    expect(Math.min(...extents.filter(Boolean))).toBeLessThan(Math.max(...extents)); // le petit logo est plus petit
    const footer = Object.keys(zip.files).find((f) => /word\/footer\d*\.xml/.test(f))!;
    const footerXml = await zip.file(footer)!.async('string');
    expect(footerXml).toContain('PAGE');
    expect(footerXml).toContain('NUMPAGES');
    expect((doc.match(/<a:blip /g) ?? []).length).toBe(4 + 2); // photos, plan, 2 images d'annexe
    // une image d'annexe par page (lot 7f)
    expect((doc.match(/<w:pageBreakBefore\/>(?:(?!<\/w:p>)[\s\S])*<a:blip /g) ?? []).length).toBe(2);
  });

  it('sommaire : signets sur les titres et les plans, renvois de page à points de conduite, mise à jour à l’ouverture (lot 7b)', async () => {
    const withToc: ReportModel = { ...model, blocks: [
      { type: 'paragraph', runs: [{ text: 'garde' }] },
      { type: 'toc', title: 'SOMMAIRE', entries: [{ level: 1, text: 'DIAGNOSTIC COUVERTURE', anchor: 'h1' }, { level: 2, text: 'BÂTIMENT A', anchor: 'h2' }],
        plansTitle: 'LISTE DES PLANS', plans: [{ level: 1, text: 'Plan 4 — Plan RDC', anchor: 'p1' }] },
      { type: 'heading', level: 1, runs: [{ text: 'DIAGNOSTIC COUVERTURE' }], pageBreakBefore: true, anchor: 'h1' },
      { type: 'heading', level: 2, runs: [{ text: 'BÂTIMENT A' }], anchor: 'h2' },
      { type: 'plan', photo: { photoId: 'p', number: 4, kind: 'plan', caption: 'Plan RDC' }, legend: [], anchor: 'p1' },
    ] };
    const zip = await unzip(await renderDocx(withToc, config, assets()));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc).toContain('SOMMAIRE');
    expect(doc).toContain('LISTE DES PLANS');
    for (const id of ['h1', 'h2', 'p1']) {
      expect(doc).toMatch(new RegExp(`<w:bookmarkStart [^>]*w:name="${id}"`));
      expect(doc).toMatch(new RegExp(`PAGEREF ${id}`));
    }
    expect(doc).toMatch(/w:leader="dot"/);
    const settings = await zip.file('word/settings.xml')!.async('string');
    expect(settings).toContain('updateFields');
  });

  it('sans petit logo, les pages suivantes n’ont pas de logo', async () => {
    const zip = await unzip(await renderDocx(model, config, assets({ logo: { bytes: JPEG, type: 'jpg', width: 300, height: 120 } })));
    const headers = Object.keys(zip.files).filter((f) => /word\/header\d*\.xml/.test(f));
    const withImage = (await Promise.all(headers.map(async (f) => (await zip.file(f)!.async('string')).includes('<a:blip')))).filter(Boolean);
    expect(withImage.length).toBe(1);
  });

  it('synthèse des désordres : section A3 paysage, tableau à en-tête répété et cellules fusionnées, puis retour en A4 (lot 7e)', async () => {
    const cell = (t: string, rowSpan?: number) => ({ paragraphs: [[{ text: t }]], ...(rowSpan ? { rowSpan } : {}) });
    const withTable: ReportModel = { ...model, blocks: [
      { type: 'paragraph', runs: [{ text: 'avant' }] },
      { type: 'pageFormat', format: 'A3-landscape' },
      { type: 'heading', level: 1, runs: [{ text: 'SYNTHÈSE DES DÉSORDRES' }], pageBreakBefore: true },
      { type: 'table', columns: ['N°', 'Lieu', 'Obs', 'Urg', 'Préco', 'Éch'].map((title) => ({ title, width: 1 / 6 })), rows: [
        [cell('1', 2), cell('Bâtiment A', 2), cell('Rive', 2), cell('Immédiat', 2), cell('Remplacer le lattis'), cell('Immédiat')],
        [cell('Reprendre la rive'), cell('Court terme')],
      ] },
      { type: 'pageFormat', format: 'A4' },
      { type: 'heading', level: 1, runs: [{ text: 'SONDAGES' }] },
    ] };
    const zip = await unzip(await renderDocx(withTable, config, assets()));
    const doc = await zip.file('word/document.xml')!.async('string');
    const sections = [...doc.matchAll(/<w:sectPr[\s\S]*?<\/w:sectPr>/g)].map((m) => m[0]);
    expect(sections.length).toBe(3);
    const size = (s: string) => /<w:pgSz ([^>]*)\/>/.exec(s)![1];
    // A4 portrait, A3 paysage (420 × 297 mm), A4 portrait
    expect(size(sections[0])).toMatch(/w:w="11906"[^>]*w:h="16838"/);
    expect(size(sections[1])).toMatch(/w:w="23811"[^>]*w:h="16838"[^>]*w:orient="landscape"/);
    expect(size(sections[2])).toMatch(/w:w="11906"[^>]*w:h="16838"/);
    expect(doc).toContain('Reprendre la rive');
    expect(doc).toMatch(/<w:tblHeader\/>/);
    expect(doc).toMatch(/<w:vMerge w:val="restart"\/>/);
    expect((doc.match(/<w:vMerge\/>|<w:vMerge w:val="continue"\/>/g) ?? []).length).toBe(4);
    // le titre suit un saut de section : pas de saut de page en plus
    const heading = /<w:p>(?:(?!<\/w:p>)[\s\S])*SYNTHÈSE DES DÉSORDRES/.exec(doc)![0];
    expect(heading).not.toContain('pageBreakBefore');
  });

  it('encadré « Légende » en tableau d’une cellule bordée ; espace avant les titres de sous-chapitre', async () => {
    const boxed: ReportModel = { ...model, blocks: [{ type: 'box', title: 'Légende', paragraphs: [[{ text: 'Immédiat', bold: true }, { text: ' : action dans les prochaines semaines' }]] }] };
    const zip = await unzip(await renderDocx(boxed, config, assets()));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc).toContain('Légende');
    expect(doc).toContain(' : action dans les prochaines semaines');
    expect((doc.match(/<w:tbl>/g) ?? []).length).toBe(1);
    expect(doc).toMatch(/<w:tcBorders>[\s\S]*w:val="single"/);
    const styles = await zip.file('word/styles.xml')!.async('string');
    const instance = /<w:style [^>]*w:styleId="TitreInstance"[\s\S]*?<\/w:style>/.exec(styles)![0];
    expect(Number(/w:before="(\d+)"/.exec(instance)![1])).toBeGreaterThanOrEqual(400);
  });
});
