import './style.css';

import {
  createHtmlPreviewDriver,
  createTextPreviewDriver,
  type PreviewDriver
} from '@filens/core';
import { createEbookPreviewDriver } from '@filens/books';
import { createScientificPreviewDriver } from './scientific';

export function createTextPreviewDrivers(): PreviewDriver[] {
  return [createTextPreviewDriver(), createHtmlPreviewDriver(), createEbookPreviewDriver(), createScientificPreviewDriver()];
}

export { createScientificPreviewDriver } from './scientific';
export { renderLatexDocument } from './latex-renderer';
export { renderLatexMath } from './latex-math';
export { renderNotebookDocument } from './notebook-renderer';
export { createTextPreviewRoutes, SCIENTIFIC_FORMAT_ROUTES } from './routes';
