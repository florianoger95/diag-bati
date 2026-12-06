import { expect, test } from '@playwright/test';
import { createProject, docxXml, makeJpeg, openItem, openSheet, waitForOfflineReady } from './helpers';

// Lot 7c : fiches du modèle 1.2.0 (docs/SPEC.md §9.4).

test('mode avion : préambule et document dans les conditions, seuils de la mise à la terre, rapport, mise à jour sans relevés', async ({ page, context }) => {
  test.setTimeout(150_000);
  await waitForOfflineReady(page);
  const jpeg = await makeJpeg(page, 1600, 1200);
  await context.setOffline(true);
  await page.reload();

  await createProject(page, 'PROJET LOT 7C');
  // conditions de visite : relevés intérieurs, préambule, documents sur l'année de construction
  await expect(page.locator('#item-temperature-int input')).toBeVisible();
  await page.locator('#item-preambule textarea').fill('Maison de 1900, visite partielle des combles.');
  const docs = page.locator('#item-documents-construction');
  await docs.getByTestId('photo-library').setInputFiles({ name: 'cadastre.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  const dialog = page.getByRole('dialog', { name: /^Légende de la photo/ });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole('textbox')).toHaveValue("Documents sur l'année de construction");
  await dialog.getByRole('textbox').pressSequentially('Cadastre napoléonien');
  await dialog.getByRole('button', { name: 'Valider' }).click();
  await expect(docs.getByRole('button', { name: /Cadastre napoléonien/ })).toBeVisible();

  // mise à la terre : messages des seuils à la saisie
  await openSheet(page, /intérieur général/i);
  const terre = await openItem(page, 'int-terre');
  await terre.getByRole('button', { name: 'Non', exact: true }).click();
  await expect(terre.getByText('Anomalie apparente de raccordement à la terre')).toBeVisible();
  const impedance = await openItem(page, 'int-terre-impedance');
  await impedance.getByRole('button', { name: '+ Ajouter un relevé' }).click();
  await impedance.getByLabel('Repère du relevé 1').fill('Cuisine');
  await impedance.getByRole('textbox', { name: /^Impédance/ }).fill('100');
  await expect(impedance.getByText('Supérieure au seuil de référence')).toBeVisible();
  await impedance.getByRole('textbox', { name: /^Impédance/ }).fill('96');
  await expect(impedance.getByText('Proche du seuil, à confirmer')).toBeVisible();

  await openSheet(page, 'Rapport PDF / Word');
  const xml = await docxXml(page);
  const iDate = xml.indexOf('Date et heure de visite');
  const iPre = xml.indexOf('Maison de 1900, visite partielle des combles.');
  const iDoc = xml.indexOf('Cadastre napoléonien');
  const iToc = xml.indexOf('>SOMMAIRE<');
  expect(iDate).toBeGreaterThan(0);
  expect(iPre).toBeGreaterThan(iDate);
  expect(iDoc).toBeGreaterThan(iPre);
  expect(iToc).toBeGreaterThan(iDoc);
  expect(xml).toContain('Cuisine : 96 Ω (proche du seuil, à confirmer)');
  expect(xml).toContain('Non (anomalie apparente de raccordement à la terre)');

  // mise à jour : les relevés ne sont plus demandés, le préambule reste
  await openSheet(page, 'Synthèse et clôture');
  await page.getByRole('button', { name: 'Clôturer la visite' }).click();
  await page.getByRole('link', { name: 'Mise à jour ou sauvegarde' }).click();
  await page.getByRole('button', { name: 'Nouvelle mise à jour' }).click();
  await page.getByRole('button', { name: 'Créer la mise à jour' }).click();
  await expect(page.getByText('Mise à jour 1 — suite à curage')).toBeVisible();
  await openSheet(page, 'Conditions de visite');
  await expect(page.locator('#item-preambule textarea')).toBeVisible();
  await expect(page.locator('#item-temperature-ext')).toHaveCount(0);
  await expect(page.locator('#item-dates-supplementaires')).toHaveCount(0);
});
