import { expect, test } from '@playwright/test';
import { addPhotos, createProject, docxXml, makeJpeg, openItem, openSheet, waitForOfflineReady } from './helpers';

// Lot 7b : photos à leur place, légende à la prise de vue, sommaire (docs/SPEC.md §9.4).

test('mode avion : légende à la prise de vue, photos sous leur paragraphe, plan en tête de fiche, sommaire', async ({ page, context }) => {
  test.setTimeout(150_000);
  await waitForOfflineReady(page);
  const jpeg = await makeJpeg(page, 1600, 1200);
  await context.setOffline(true);
  await page.reload();

  await createProject(page, 'PROJET LOT 7B');
  await openSheet(page, /Bâtiment 1/);
  const etat = await openItem(page, 'couv-tuiles-etat');
  await etat.getByRole('textbox').fill('Tuiles glissées en rive.');

  // fenêtre de légende préremplie avec le libellé de la question, effacée à la première frappe
  await page.getByTestId('photo-library').setInputFiles({ name: 'a.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  const dialog = page.getByRole('dialog', { name: 'Légende de la photo 1' });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const field = dialog.getByRole('textbox');
  await expect(field).toHaveValue('État des tuiles');
  await field.pressSequentially('Rive');
  await expect(field).toHaveValue('Rive');
  await dialog.getByRole('button', { name: 'Valider' }).click();
  await expect(etat.getByRole('button', { name: 'Photo 1 — Rive' })).toBeVisible();

  // seconde photo : le libellé est gardé, rien n'est enregistré
  await addPhotos(page, { name: 'b.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(etat.getByRole('button', { name: /^Photo 2/ })).toBeVisible();

  // plan sur une autre question de la fiche
  const plan = await openItem(page, 'couv-plan-types');
  await plan.getByTestId('plan-image').setInputFiles({ name: 'toit.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(plan.getByRole('button', { name: /^Plan 1/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('dialog')).toHaveCount(0); // pas de fenêtre de légende pour un plan

  await openSheet(page, 'Rapport PDF / Word');
  const xml = await docxXml(page);
  // sommaire et liste des plans, avec renvois de page
  const iToc = xml.indexOf('>SOMMAIRE<');
  expect(iToc).toBeGreaterThan(0);
  expect(xml.indexOf('LISTE DES PLANS')).toBeGreaterThan(iToc);
  expect(xml).toMatch(/PAGEREF/);
  // dans la fiche : plan en tête, puis le paragraphe, puis ses photos
  const iFiche = xml.lastIndexOf('BÂTIMENT 1');
  const iPlan = xml.lastIndexOf('Plan 1 — ');
  const iPara = xml.indexOf('Tuiles glissées en rive');
  const iPhoto1 = xml.indexOf('Photo 1 — Rive');
  const iPhoto2 = xml.indexOf('Photo 2 — État des tuiles');
  expect(iFiche).toBeGreaterThan(iToc);
  expect(iPlan).toBeGreaterThan(iFiche);
  expect(iPara).toBeGreaterThan(iPlan);
  expect(iPhoto1).toBeGreaterThan(iPara);
  expect(iPhoto2).toBeGreaterThan(iPhoto1);
});
