import { expect, test } from '@playwright/test';
import { actionBar, addPhotos, createProject, docxXml, drag, makeJpeg, openItem, openSheet, waitForOfflineReady } from './helpers';

// Lot 7d : bibliothèque « Plans et photos de référence », plans de repérage copiés dans chaque fiche (docs/SPEC.md §9.4).

test('mode avion : plan de niveau copié dans une pièce, recadré, photo située dessus ; bibliothèque hors du rapport', async ({ page, context }) => {
  test.setTimeout(150_000);
  await waitForOfflineReady(page);
  const jpeg = await makeJpeg(page, 1600, 1200);
  await context.setOffline(true);
  await page.reload();
  await createProject(page, 'PROJET LOT 7D');

  // bibliothèque : deux plans de niveaux
  await openSheet(page, /Plans et photos de référence/);
  const niveaux = await openItem(page, 'gen-plans-niveaux');
  await niveaux.getByTestId('plan-image').setInputFiles({ name: 'rdc.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(niveaux.getByRole('button', { name: /^Plan 1/ })).toBeVisible();
  await niveaux.getByTestId('plan-image').setInputFiles({ name: 'r1.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(niveaux.getByRole('button', { name: /^Plan 2/ })).toBeVisible();

  // pièce : « Plans de repérage » en tête, copie depuis la bibliothèque
  await openSheet(page, /Pièce 1/);
  const reperage = await openItem(page, 'reperage');
  await reperage.getByRole('button', { name: 'Depuis les plans de référence' }).click();
  const picker = page.getByRole('dialog', { name: 'Plans et photos de référence' });
  await picker.getByRole('button', { name: /^Plan 2/ }).click();
  await expect(picker.getByRole('button', { name: /^Plan 2/ })).toHaveAttribute('aria-pressed', 'true');
  await picker.getByRole('button', { name: 'Copier dans la fiche' }).click();
  // la copie, imprimée, passe devant la bibliothèque : plan 1
  const copy = reperage.getByRole('button', { name: /^Plan 1 — Plans des niveaux/ });
  await expect(copy).toBeVisible();

  // zoom et recadrage de la copie
  await copy.click();
  const canvas = page.locator('.annotator canvas');
  await expect(page.getByRole('group', { name: 'Ajuster le plan' })).toBeVisible();
  await page.getByRole('button', { name: /Recadrer/ }).click();
  await drag(page, [0, 0], [0.5, 1]);
  await page.getByRole('button', { name: 'Appliquer le recadrage' }).click();
  await expect.poll(async () => { const b = (await canvas.boundingBox())!; return b.height > b.width; }).toBe(true);
  await page.getByRole('button', { name: 'Retour', exact: true }).click();

  // photo de la pièce située sur la copie, sans choix à faire
  await openSheet(page, /Pièce 1/);
  const item = await openItem(page, 'pie-fen-nature');
  await addPhotos(page, { name: 'p.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(item.getByRole('button', { name: /^Photo 1/ })).toBeVisible();
  await actionBar(page).getByRole('button', { name: 'Situer photo 1' }).click();
  await expect(page.getByRole('status', { name: 'Situer la photo 1' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Annotation 1' })).toBeVisible();
  await drag(page, [0.4, 0.5], [0.7, 0.5]);
  await expect(canvas).toHaveAttribute('aria-label', 'Annotations : 1');
  await page.getByRole('button', { name: 'Terminé' }).click();
  await expect(item.getByRole('button', { name: /^Photo 1.*située sur le plan/ })).toBeVisible();

  // l'original reste vierge dans la bibliothèque
  await openSheet(page, /Plans et photos de référence/);
  await openItem(page, 'gen-plans-niveaux');
  await niveaux.getByRole('button', { name: /^Plan 3/ }).click();
  await expect(canvas).toHaveAttribute('aria-label', 'Annotations : 0');
  await page.getByRole('button', { name: 'Retour', exact: true }).click();

  // rapport : la copie en tête de la pièce, pas de bibliothèque
  await openSheet(page, 'Rapport PDF / Word');
  const xml = await docxXml(page);
  expect(xml).not.toContain('PLANS ET PHOTOS DE RÉFÉRENCE');
  const iRoom = xml.indexOf('PIÈCE 1', xml.indexOf('DIAGNOSTIC INTÉRIEUR PIÈCE PAR PIÈCE'));
  expect(iRoom).toBeGreaterThan(0);
  expect(xml.indexOf('Plan 1 — Plans des niveaux', iRoom)).toBeGreaterThan(iRoom);
});

test('« Situer » sans plan dans la fiche : copie d’un plan de la bibliothèque, puis localisation dessus', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./');
  const jpeg = await makeJpeg(page, 1600, 1200);
  await createProject(page, 'PROJET LOT 7D SITUER');
  await openSheet(page, /Plans et photos de référence/);
  const toiture = await openItem(page, 'gen-plan-toiture');
  await toiture.getByTestId('plan-image').setInputFiles({ name: 'toit.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(toiture.getByRole('button', { name: /^Plan 1/ })).toBeVisible();

  await openSheet(page, /Bâtiment 1/);
  const etat = await openItem(page, 'couv-tuiles-etat');
  await addPhotos(page, { name: 'p.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await actionBar(page).getByRole('button', { name: 'Situer photo 1' }).click();
  const confirm = page.getByRole('dialog', { name: 'Copier le plan dans la fiche ?' });
  await expect(confirm).toContainText('Plans des toitures');
  await confirm.getByRole('button', { name: 'Copier et situer' }).click();
  await expect(page.getByRole('status', { name: 'Situer la photo 1' })).toBeVisible();
  await drag(page, [0.5, 0.5], [0.7, 0.5]);
  await page.getByRole('button', { name: 'Terminé' }).click();
  await expect(etat.getByRole('button', { name: /^Photo 1.*située sur le plan/ })).toBeVisible();
  // la copie est dans « Plans de repérage » de la fiche
  const reperage = await openItem(page, 'reperage');
  await expect(reperage.getByRole('button', { name: /^Plan 1 — Plans des toitures/ })).toBeVisible();
});
