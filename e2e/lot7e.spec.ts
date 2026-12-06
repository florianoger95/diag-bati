import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { actionBar, createProject, docxXml, openItem, openSheet, reportFile, setDefect, waitForOfflineReady } from './helpers';

// Lot 7e : désordres et préconisations (docs/SPEC.md §9.4).

test('mode avion : préconisations rattachées aux désordres, sondages avant désordres, tableau A3 paysage en PDF et Word', async ({ page, context }) => {
  test.setTimeout(150_000);
  await waitForOfflineReady(page);
  await context.setOffline(true);
  await page.reload();
  await createProject(page, 'PROJET LOT 7E');
  await openSheet(page, /Bâtiment 1/);

  // deux désordres sur la même question, le second « à sonder »
  const etat = await openItem(page, 'couv-tuiles-etat');
  await etat.getByRole('textbox', { name: /^Observations/ }).fill('Tuiles poreuses.');
  await setDefect(page, 'Immédiat');
  await actionBar(page).getByRole('button', { name: 'Observation', exact: true }).click();
  await etat.getByRole('group', { name: 'Observation 2' }).getByRole('textbox').fill('Rive gauche : lattis pourri.');
  await setDefect(page, 'Court terme');
  await actionBar(page).getByRole('button', { name: 'À sonder', exact: true }).click();

  // synthèse de la fiche : les désordres dans l'ordre de la question, chacun avec « + Préconisation »
  const preco = await openItem(page, 'preconisations');
  const groups = preco.getByRole('group', { name: /^Désordre : / });
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toHaveAccessibleName('Désordre : État des tuiles — Tuiles poreuses.');
  await expect(groups.nth(1)).toHaveAccessibleName('Désordre : État des tuiles — Rive gauche : lattis pourri.');

  const first = groups.nth(0);
  await first.getByRole('button', { name: '+ Préconisation' }).click();
  await first.getByRole('textbox').fill('Remplacer les tuiles poreuses');
  // l'échéance part de l'urgence du désordre
  await expect(first.getByRole('button', { name: 'Immédiat', pressed: true })).toBeVisible();
  await first.getByRole('button', { name: '+ Préconisation' }).click();
  await first.getByRole('textbox').nth(1).fill('Vérifier les crochets');
  await first.getByRole('group', { name: 'Échéance de la mesure 2' }).getByRole('button', { name: 'Moyen terme' }).click();

  // préconisation libre, sous « Autres préconisations »
  await expect(preco.getByRole('heading', { name: 'Autres préconisations' })).toBeVisible();
  await preco.getByRole('button', { name: '+ Ajouter' }).click();
  await preco.getByRole('textbox').last().fill('Nettoyer les chéneaux');
  await expect(groups.nth(1).getByRole('textbox')).toHaveCount(0);

  // rechargement : les liens sont enregistrés
  await page.reload();
  await expect(preco.getByRole('group', { name: /^Désordre : / }).nth(0).getByRole('textbox')).toHaveCount(2);

  // écran Synthèse : sondages avant désordres, désordres ouverts par défaut
  await openSheet(page, 'Synthèse et clôture');
  const nav = page.getByRole('navigation', { name: 'Rubriques de la synthèse' });
  const titles = await nav.locator('.q-title').allTextContents();
  expect(titles.indexOf('Sondages à réaliser')).toBeGreaterThanOrEqual(0);
  expect(titles.indexOf('Sondages à réaliser')).toBeLessThan(titles.indexOf('Désordres'));
  await expect(nav.getByRole('link', { name: /^Désordres/ })).toHaveAttribute('aria-current', 'true');

  // PDF : la synthèse des désordres sur une page A3 paysage, entre des pages A4 portrait
  await openSheet(page, 'Rapport PDF / Word');
  await page.getByRole('button', { name: 'Générer le PDF' }).click();
  const pdf = await PDFDocument.load(await reportFile(page, 'pdf'));
  const sizes = pdf.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
  const a3 = sizes.findIndex(([w, h]) => w === 1191 && h === 842);
  expect(a3).toBeGreaterThan(0);
  expect(sizes[a3 - 1]).toEqual([595, 842]);
  expect(sizes[a3 + 1]).toEqual([595, 842]);

  // Word : section A3 paysage, tableau à 6 colonnes et cellules fusionnées
  const xml = await docxXml(page);
  expect(xml).toMatch(/<w:pgSz [^>]*w:orient="landscape"/);
  const iTable = xml.indexOf('Localisation et dénomination');
  expect(iTable).toBeGreaterThan(xml.indexOf('SYNTHÈSE DES DÉSORDRES'));
  for (const title of ['N°', 'Observation', 'Urgence', 'Préconisation', 'Échéance']) expect(xml.slice(iTable - 4000, iTable + 8000)).toContain(`>${title}<`);
  expect(xml).toContain('Remplacer les tuiles poreuses');
  expect(xml).toContain('Vérifier les crochets');
  expect(xml).toMatch(/<w:vMerge w:val="restart"\/>/);
  // la préconisation libre n'est pas dans le tableau, mais au récapitulatif des travaux
  const iWorks = xml.indexOf('RÉCAPITULATIF DES TRAVAUX ET ÉCHÉANCES');
  expect(xml.slice(iTable, xml.indexOf('RÉCAPITULATIF DES SONDAGES À RÉALISER'))).not.toContain('Nettoyer les chéneaux');
  expect(xml.slice(iWorks)).toContain('Nettoyer les chéneaux');
});
