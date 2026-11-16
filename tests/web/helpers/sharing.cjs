'use strict';

async function customizeSharing(page) {
  const studio = page.locator('.share-studio');
  if (!(await studio.locator('.share-settings').isVisible())) return studio;
  if (!(await studio.locator('[data-font]').isVisible())) await studio.locator('.share-refinements > summary').click();
  if (!(await studio.locator('[data-save]').isVisible())) await studio.locator('.share-export-options > summary').click();
  return studio;
}

module.exports = { customizeSharing };
