import { expect, test } from '@playwright/test';
import { actionBar, addPhotos, createProject, docxXml, drag, makeJpeg, openItem, openSheet, setDefect, waitForOfflineReady } from './helpers';

// Lot 7a : retours utilisateurs de décembre 2026, ajustements rapides du rapport (docs/SPEC.md §9.4).

test('mode avion : deux logos, encadré « Légende », sondages entre désordres et travaux, plus de reportage', async ({ page, context }) => {
  test.setTimeout(150_000);
  await waitForOfflineReady(page);
  const jpeg = await makeJpeg(page, 1600, 1200);
  const logo = await makeJpeg(page, 600, 240);
  await context.setOffline(true);
  await page.reload();

  // Réglages : deux logos distincts
  await page.getByRole('link', { name: 'Réglages' }).click();
  await expect(page.getByRole('heading', { name: 'Logo de la page de garde' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Logo des autres pages' })).toBeVisible();
  await page.getByTestId('import-logo').setInputFiles({ name: 'garde.jpg', mimeType: 'image/jpeg', buffer: logo });
  await expect(page.getByRole('img', { name: 'Logo de la page de garde' })).toBeVisible();
  await page.getByRole('link', { name: 'Dossiers', exact: true }).click();

  await createProject(page, 'PROJET LOT 7A');
  await openSheet(page, /Bâtiment 1/);
  const etat = await openItem(page, 'couv-tuiles-etat');
  await etat.getByRole('textbox').fill('Tuiles glissées en rive.');
  await setDefect(page, 'Court terme');
  await actionBar(page).getByRole('button', { name: 'À sonder', exact: true }).click();
  await addPhotos(page, { name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(etat.getByRole('button', { name: /^Photo 1/ })).toBeVisible();
  const preco = await openItem(page, 'preconisations');
  await preco.getByRole('button', { name: '+ Ajouter' }).click();
  await preco.getByRole('textbox').last().fill('Remanier la couverture');

  // page Rapport : le logo manquant est signalé
  await openSheet(page, 'Rapport PDF / Word');
  await expect(page.getByText('Logo de la page de garde importé')).toBeVisible();
  const missing = page.getByRole('listitem').filter({ hasText: 'Logo des autres pages absent' });
  await expect(missing).toBeVisible();
  await missing.getByRole('link', { name: 'Réglages' }).click();
  await page.getByTestId('import-logo-small').setInputFiles({ name: 'petit.jpg', mimeType: 'image/jpeg', buffer: logo });
  await expect(page.getByRole('img', { name: 'Logo des autres pages' })).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Logo des autres pages importé')).toBeVisible();

  const xml = await docxXml(page);
  // en-tête de première page distinct (logo de garde), puis petit logo
  expect(xml).toContain('<w:titlePg/>');
  // encadré « Légende » avant le premier chapitre, urgences définies une seule fois
  const iLegend = xml.indexOf('>Légende<');
  expect(iLegend).toBeGreaterThan(0);
  expect(iLegend).toBeLessThan(xml.indexOf('DIAGNOSTIC COUVERTURE'));
  expect(xml.split('action dans les prochaines semaines').length - 1).toBe(1);
  // ordre : désordres, sondages, travaux
  const [iDefects, iProbes, iWorks] = ['SYNTHÈSE DES DÉSORDRES', 'RÉCAPITULATIF DES SONDAGES À RÉALISER', 'RÉCAPITULATIF DES TRAVAUX ET ÉCHÉANCES']
    .map((t) => xml.indexOf(t));
  expect(iDefects).toBeGreaterThan(0);
  expect(iProbes).toBeGreaterThan(iDefects);
  expect(iWorks).toBeGreaterThan(iProbes);
  // synthèse des désordres sans numéro de photo
  expect(xml.slice(iDefects, iProbes)).not.toContain('photo');
  expect(xml).not.toContain('REPORTAGE PHOTOGRAPHIQUE');
});

test('annotateur : une pastille d’une couleur nouvelle ne demande pas de nom de légende, une forme si', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./');
  const jpeg = await makeJpeg(page, 1600, 1200);
  await createProject(page, 'PROJET LOT 7A LEGENDE');
  await openSheet(page, /Bâtiment 1/);
  const etat = await openItem(page, 'couv-tuiles-etat');
  await addPhotos(page, { name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  const thumb = etat.getByRole('button', { name: /^Photo 1/ });
  await thumb.click();
  await thumb.click();
  const dialog = page.getByRole('dialog', { name: 'Annotation 1' });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('group', { name: 'Couleur' }).getByRole('button', { name: 'Bleu', exact: true }).click();
  await page.getByRole('button', { name: 'Pastille numérotée' }).click();
  const canvas = page.locator('.annotator canvas');
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(canvas).toHaveAttribute('aria-label', 'Annotations : 1');
  await expect(page.getByText('Nommer cette couleur pour la légende du plan ?')).toHaveCount(0);
  await expect(dialog.getByLabel('Légende', { exact: true })).toHaveCount(0); // aucune ligne de légende pour une pastille

  await page.getByRole('button', { name: 'Rectangle' }).click();
  await drag(page, [0.2, 0.2], [0.4, 0.4]);
  await expect(page.getByText('Nommer cette couleur pour la légende du plan ?')).toBeVisible();
  await page.getByRole('button', { name: "Présence d'humidité" }).click();
  await page.getByRole('button', { name: 'Ajouter à la légende' }).click();
  await expect(dialog.getByLabel('Légende', { exact: true })).toContainText("Présence d'humidité");
});
