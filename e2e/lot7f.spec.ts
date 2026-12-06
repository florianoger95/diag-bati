import { expect, Page, test } from '@playwright/test';
import JSZip from 'jszip';
import { PDFDocument, rgb } from 'pdf-lib';
import { createProject, docxXml, makeJpeg, openItem, openSheet, reportFile, setDefect, waitForOfflineReady } from './helpers';

// Lot 7f : écran Lexique, annexe en images (docs/SPEC.md).

/** PDF de démonstration : une page A4 par image, un cadre noir au milieu (marges blanches à rogner). */
async function annexPdf(pages: number): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) {
    const page = pdf.addPage([595, 842]);
    page.drawRectangle({ x: 150, y: 300, width: 300, height: 250, borderColor: rgb(0, 0, 0), borderWidth: 6 });
    page.drawText(`SCHEMA ${i}`, { x: 230, y: 420, size: 24 });
  }
  return Buffer.from(await pdf.save());
}

const images = (page: Page) => page.getByRole('region', { name: /^Image : / });

test('mode avion : lexique sur l’iPad — PDF en images, image et mot ajoutés, astérisque et annexe dans le rapport', async ({ page, context }) => {
  test.setTimeout(180_000);
  await waitForOfflineReady(page);
  const jpeg = await makeJpeg(page, 1200, 900);
  await context.setOffline(true);
  await page.reload();

  // Réglages → Lexique : sans image, ni astérisque ni annexe
  await page.getByRole('banner').getByRole('link', { name: 'Réglages' }).click();
  await expect(page.getByText("Sans image : pas d'astérisques ni d'annexe dans les rapports.")).toBeVisible();
  await page.getByRole('link', { name: 'Ouvrir le lexique' }).click();
  await expect(page.getByRole('heading', { name: 'Lexique', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mots sans image' })).toBeVisible();

  // PDF de l'annexe : une image par page, titrée d'après les groupes du lexique livré, mots associés par page
  await page.getByTestId('lexicon-import-pdf').setInputFiles({ name: 'annexe.pdf', mimeType: 'application/pdf', buffer: await annexPdf(2) });
  await expect(images(page)).toHaveCount(2, { timeout: 20_000 });
  await expect(images(page).nth(0)).toHaveAccessibleName('Image : Fenêtres · Charpente et couverture');
  await expect(images(page).nth(1)).toHaveAccessibleName(/^Image : Fermes traditionnelles/);
  await expect(images(page).nth(1).getByRole('button', { name: 'chevron, chevrons' })).toBeVisible();
  // image rognée : le cadre noir, sans les marges blanches de la page A4
  const ratio = await images(page).nth(0).getByRole('img').evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    return img.naturalWidth / img.naturalHeight;
  });
  expect(ratio).toBeGreaterThan(1); // 300 × 250 pt, plus large que haut (la page A4, elle, est en hauteur)

  // + Image, titre modifiable, + Mot (« aisselier, aisseliers »)
  await page.getByTestId('lexicon-add-image').setInputFiles({ name: 'Ferme à aisseliers.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(images(page)).toHaveCount(3, { timeout: 20_000 });
  const added = images(page).nth(2);
  await expect(added).toHaveAccessibleName('Image : Ferme à aisseliers');
  await added.getByRole('textbox', { name: "Titre de l'image" }).fill('Aisselier de ferme');
  await added.getByRole('textbox', { name: "Titre de l'image" }).blur();
  await expect(images(page).nth(2)).toHaveAccessibleName('Image : Aisselier de ferme');
  await images(page).nth(2).getByRole('button', { name: 'Mot' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('aisselier, aisseliers');
  await page.getByRole('dialog').getByRole('button', { name: 'Ajouter' }).click();
  await expect(images(page).nth(2).getByRole('button', { name: 'aisselier, aisseliers' })).toBeVisible();

  // Monter : l'image passe avant « Fermes traditionnelles » (ordre de l'annexe)
  await images(page).nth(2).getByRole('button', { name: 'Monter' }).click();
  await expect(images(page).nth(1)).toHaveAccessibleName('Image : Aisselier de ferme');

  // un mot touché : associé à une deuxième image (choix sur vignettes, associations cochées d'avance)
  await images(page).nth(1).getByRole('button', { name: 'aisselier, aisseliers' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Associer aux images' }).click();
  const pick = page.getByRole('dialog', { name: /^Images de « aisselier »/ });
  await expect(pick.getByRole('button', { name: 'Aisselier de ferme', pressed: true })).toBeVisible();
  await pick.getByRole('button', { name: /^Fermes traditionnelles/ }).click();
  await pick.getByRole('button', { name: 'Valider' }).click();
  await expect(images(page).nth(2).getByRole('button', { name: 'aisselier, aisseliers' })).toBeVisible();
  // … puis retiré de cette image
  await images(page).nth(2).getByRole('button', { name: 'aisselier, aisseliers' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Retirer de cette image' }).click();
  await expect(images(page).nth(2).getByRole('button', { name: 'aisselier, aisseliers' })).toHaveCount(0);

  // Chercher un mot : seules les images qui le portent
  await page.getByRole('searchbox', { name: 'Chercher un mot' }).fill('AISSELIERS');
  await expect(images(page)).toHaveCount(1);
  await expect(images(page).first()).toHaveAccessibleName('Image : Aisselier de ferme');
  await page.getByRole('searchbox', { name: 'Chercher un mot' }).fill('');
  await expect(images(page)).toHaveCount(3);

  // tout est gardé après rechargement
  await page.reload();
  await expect(images(page)).toHaveCount(3);
  await expect(images(page).nth(1).getByRole('button', { name: 'aisselier, aisseliers' })).toBeVisible();

  // saisie : le nouveau mot est repéré
  await page.getByRole('banner').getByRole('link', { name: 'Réglages' }).click();
  await expect(page.getByText(/3\s+images d'annexe/)).toBeVisible();
  await page.getByRole('link', { name: 'Dossiers', exact: true }).click();
  await createProject(page, 'PROJET LOT 7F');
  await openSheet(page, /Bâtiment 1/);
  const etat = await openItem(page, 'couv-tuiles-etat');
  await etat.getByRole('textbox', { name: /^Observations/ }).fill('Tuiles cassées au droit des aisseliers de la ferme.');
  await expect(etat.getByRole('button', { name: /^aisseliers : marqué/ })).toBeVisible();
  await setDefect(page, 'Court terme');

  // rapport : page Rapport, astérisque, annexe d'une image par page
  await openSheet(page, 'Rapport PDF / Word');
  await expect(page.getByText('Lexique : 3 images en annexe, astérisques ajoutés')).toBeVisible();
  await page.getByRole('button', { name: 'Générer le PDF' }).click();
  const withThree = (await PDFDocument.load(await reportFile(page, 'pdf'))).getPageCount();
  const xml = await docxXml(page);
  expect(xml).toContain('aisseliers* de la ferme');
  expect(xml.match(/<w:pageBreakBefore\/>(?:(?!<\/w:p>).)*<a:blip/gs)?.length ?? 0).toBe(3);

  // une image supprimée : une page d'annexe de moins ; ses mots restent, sans image
  await page.goto('./reglages/lexique');
  await expect(images(page)).toHaveCount(3);
  await images(page).nth(2).getByRole('button', { name: 'Supprimer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer' }).click();
  await expect(images(page)).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Mots sans image' }).getByRole('button', { name: 'chevron, chevrons' })).toBeVisible();
  await page.goBack(); // page Rapport
  await expect(page.getByText('Lexique : 2 images en annexe, astérisques ajoutés')).toBeVisible();
  await page.getByRole('button', { name: 'Générer le PDF' }).click();
  expect((await PDFDocument.load(await reportFile(page, 'pdf'))).getPageCount()).toBe(withThree - 1);
});

test('mode avion : une sauvegarde de réglages ancienne (annexe PDF) est reprise en images', async ({ page, context }) => {
  test.setTimeout(120_000);
  await waitForOfflineReady(page);
  await context.setOffline(true);
  await page.reload();

  // sauvegarde du lot 7e : l'annexe était un PDF parmi les fichiers des Réglages
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify({ format: 'diag-bati', version: 1, kind: 'settings', exportedAt: '2026-11-30T10:00:00.000Z' }));
  zip.file('data.json', JSON.stringify({
    firm: { name: 'Cabinet Démo', lines: [] },
    assets: [{ key: 'annex', meta: { name: 'annexe.pdf', pages: 2 }, file: 'reglages/annex.pdf', type: 'application/pdf' }],
  }));
  zip.file('reglages/annex.pdf', await annexPdf(2));
  const backup = await zip.generateAsync({ type: 'nodebuffer' });

  await page.getByRole('banner').getByRole('link', { name: 'Réglages' }).click();
  await page.getByTestId('import-settings').setInputFiles({ name: 'Réglages.diag.zip', mimeType: 'application/zip', buffer: backup });
  await page.getByRole('dialog').getByRole('button', { name: 'Restaurer' }).click();
  await expect(page.getByText(/2\s+images d'annexe/)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('link', { name: 'Ouvrir le lexique' }).click();
  await expect(images(page)).toHaveCount(2);
  await expect(images(page).nth(1).getByRole('button', { name: 'chevron, chevrons' })).toBeVisible();
});
