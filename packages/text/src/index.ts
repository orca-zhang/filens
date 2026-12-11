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

export { createScientificPreviewDriver, renderLatexDocument, renderLatexMath, renderNotebookDocument } from './scientific';
export { createTextPreviewRoutes, SCIENTIFIC_FORMAT_ROUTES } from './routes';
