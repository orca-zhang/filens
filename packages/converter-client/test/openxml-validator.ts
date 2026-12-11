import JSZip from 'jszip';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

export type OpenXmlKind = 'docx' | 'xlsx' | 'pptx';

export interface OpenXmlValidationResult {
  valid: boolean;
  kind: OpenXmlKind;
  mainPartPath: string;
  partCount: number;
  xmlPartCount: number;
  relationshipCount: number;
  errors: string[];
}

const MAIN_CONTENT_TYPES: Record<OpenXmlKind, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'
};

const OFFICE_DOC_REL_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
const STRICT_OFFICE_DOC_REL_TYPE = 'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: false,
  parseTagValue: false,
  trimValues: false
});

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function normalizeZipPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

function resolveRelTarget(relsPath: string, target: string): string {
  const cleanTarget = target.split('#')[0];
  if (cleanTarget.startsWith('/')) {
    return normalizeZipPath(cleanTarget);
  }
  // Rels file at "a/b/_rels/foo.xml.rels" resolves relative to "a/b/"
  // Root rels at "_rels/.rels" resolves relative to ""
  const normalizedRels = normalizeZipPath(relsPath);
  const relsDir = normalizedRels === '_rels/.rels'
    ? ''
    : normalizedRels.replace(/(^|\/)_rels\/[^/]+$/, '$1');
  const parts = `${relsDir}${cleanTarget}`.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

/**
 * Validates an OpenXML (ECMA-376 OPC + WordprocessingML/SpreadsheetML/PresentationML) package.
 */
export async function validateOpenXmlPackage(
  bytes: Uint8Array,
  expectedKind: OpenXmlKind
): Promise<OpenXmlValidationResult> {
  const errors: string[] = [];
  const zip = await JSZip.loadAsync(bytes);
  const allEntries = Object.values(zip.files).filter((entry) => !entry.dir);
  const entryMap = new Map(allEntries.map((entry) => [normalizeZipPath(entry.name), entry]));

  let xmlPartCount = 0;
  let relationshipCount = 0;

  // 1. Validate well-formedness of every XML / .rels part in the archive
  const parsedXmlCache = new Map<string, Record<string, unknown>>();
  for (const [partPath, entry] of entryMap) {
    if (!partPath.endsWith('.xml') && !partPath.endsWith('.rels')) continue;
    xmlPartCount += 1;
    const text = await entry.async('string');
    if (!text.trim()) {
      errors.push(`Empty XML part: ${partPath}`);
      continue;
    }
    const validation = XMLValidator.validate(text, { allowBooleanAttributes: false });
    if (validation !== true) {
      errors.push(`Malformed XML in ${partPath}: ${validation.err.msg} (line ${validation.err.line})`);
      continue;
    }
    parsedXmlCache.set(partPath, parser.parse(text) as Record<string, unknown>);
  }

  // 2. Validate [Content_Types].xml (OPC Part 2)
  const contentTypesXml = parsedXmlCache.get('[Content_Types].xml');
  const defaultExtensions = new Set<string>();
  const overrideParts = new Map<string, string>();
  if (!contentTypesXml || typeof contentTypesXml.Types !== 'object' || !contentTypesXml.Types) {
    errors.push('Missing or invalid [Content_Types].xml <Types> root');
  } else {
    const typesRoot = contentTypesXml.Types as Record<string, unknown>;
    if (typesRoot['@_xmlns'] !== 'http://schemas.openxmlformats.org/package/2006/content-types') {
      errors.push(`Invalid [Content_Types].xml namespace: ${String(typesRoot['@_xmlns'] ?? '')}`);
    }
    for (const def of asArray(typesRoot.Default as Record<string, unknown> | Record<string, unknown>[])) {
      const ext = String(def['@_Extension'] ?? '').toLowerCase();
      if (ext) defaultExtensions.add(ext);
    }
    for (const ov of asArray(typesRoot.Override as Record<string, unknown> | Record<string, unknown>[])) {
      const pn = normalizeZipPath(String(ov['@_PartName'] ?? ''));
      const ct = String(ov['@_ContentType'] ?? '');
      if (pn && ct) overrideParts.set(pn, ct);
    }
    for (const partPath of entryMap.keys()) {
      if (partPath === '[Content_Types].xml') continue;
      if (overrideParts.has(partPath)) continue;
      const extMatch = /\.([^./]+)$/.exec(partPath);
      const ext = extMatch ? extMatch[1].toLowerCase() : '';
      if (!ext || !defaultExtensions.has(ext)) {
        errors.push(`Part "${partPath}" has no matching Override or Default in [Content_Types].xml`);
      }
    }
  }

  // 3. Validate all .rels files and verify internal relationship targets exist
  const relsByPart = new Map<string, Map<string, { type: string; target: string; targetMode: string }>>();
  for (const [partPath, parsed] of parsedXmlCache) {
    if (!partPath.endsWith('.rels')) continue;
    const relsRoot = parsed.Relationships as Record<string, unknown> | undefined;
    if (!relsRoot) {
      errors.push(`Invalid Relationships root in ${partPath}`);
      continue;
    }
    const idMap = new Map<string, { type: string; target: string; targetMode: string }>();
    for (const rel of asArray(relsRoot.Relationship as Record<string, unknown> | Record<string, unknown>[])) {
      relationshipCount += 1;
      const id = String(rel['@_Id'] ?? '');
      const type = String(rel['@_Type'] ?? '');
      const target = String(rel['@_Target'] ?? '');
      const targetMode = String(rel['@_TargetMode'] ?? 'Internal');
      if (!id || !type || !target) {
        errors.push(`Incomplete Relationship in ${partPath}: id="${id}" target="${target}"`);
        continue;
      }
      if (idMap.has(id)) {
        errors.push(`Duplicate Relationship Id "${id}" in ${partPath}`);
      }
      idMap.set(id, { type, target, targetMode });
      if (targetMode.toLowerCase() !== 'external') {
        const resolved = resolveRelTarget(partPath, target);
        if (!entryMap.has(resolved)) {
          errors.push(`Dangling internal relationship in ${partPath}: ${id} -> "${target}" (resolved "${resolved}")`);
        }
      }
    }
    relsByPart.set(partPath, idMap);
  }

  // 4. Validate _rels/.rels officeDocument target & main part content type
  let mainPartPath = '';
  const rootRels = relsByPart.get('_rels/.rels');
  if (!rootRels) {
    errors.push('Missing root _rels/.rels');
  } else {
    const officeDocRel = [...rootRels.values()].find(
      (r) => r.type === OFFICE_DOC_REL_TYPE || r.type === STRICT_OFFICE_DOC_REL_TYPE
    );
    if (!officeDocRel) {
      errors.push('Missing officeDocument relationship in _rels/.rels');
    } else {
      mainPartPath = resolveRelTarget('_rels/.rels', officeDocRel.target);
      const actualMainCt = overrideParts.get(mainPartPath);
      if (actualMainCt !== MAIN_CONTENT_TYPES[expectedKind]) {
        errors.push(
          `Main part "${mainPartPath}" content type "${actualMainCt ?? 'missing'}" does not match expected "${MAIN_CONTENT_TYPES[expectedKind]}"`
        );
      }
    }
  }

  // 5. Format-specific ECMA-376 Part 1 schema checks
  const mainXml = mainPartPath ? parsedXmlCache.get(mainPartPath) : undefined;
  if (!mainXml) {
    errors.push(`Main document XML part missing or unparsed: "${mainPartPath}"`);
  } else if (expectedKind === 'docx') {
    const doc = mainXml['w:document'] as Record<string, unknown> | undefined;
    if (!doc) {
      errors.push(`DOCX main part "${mainPartPath}" missing <w:document> root`);
    } else {
      const body = doc['w:body'] as Record<string, unknown> | undefined;
      if (!body) {
        errors.push(`DOCX main part "${mainPartPath}" missing <w:body>`);
      } else {
        const paragraphs = asArray(body['w:p']);
        const tables = asArray(body['w:tbl']);
        if (paragraphs.length === 0 && tables.length === 0) {
          errors.push(`DOCX <w:body> contains neither <w:p> nor <w:tbl>`);
        }
      }
    }
  } else if (expectedKind === 'xlsx') {
    const wb = (mainXml.workbook ?? mainXml['x:workbook']) as Record<string, unknown> | undefined;
    if (!wb) {
      errors.push(`XLSX main part "${mainPartPath}" missing <workbook> root`);
    } else {
      const sheetsContainer = (wb.sheets ?? wb['x:sheets']) as Record<string, unknown> | undefined;
      const sheets = asArray((sheetsContainer?.sheet ?? sheetsContainer?.['x:sheet']) as Record<string, unknown> | Record<string, unknown>[]);
      if (sheets.length === 0) {
        errors.push('XLSX <workbook> has no <sheet> entries');
      }
      const wbRelsPath = mainPartPath.replace(/(^|\/)([^/]+)$/, '$1_rels/$2.rels');
      const wbRels = relsByPart.get(wbRelsPath);
      for (const sheet of sheets) {
        const rid = String(sheet['@_r:id'] ?? '');
        const rel = wbRels?.get(rid);
        if (!rel) {
          errors.push(`XLSX sheet "${String(sheet['@_name'] ?? '')}" references missing r:id="${rid}"`);
          continue;
        }
        const wsPath = resolveRelTarget(wbRelsPath, rel.target);
        const wsXml = parsedXmlCache.get(wsPath);
        const ws = (wsXml?.worksheet ?? wsXml?.['x:worksheet']) as Record<string, unknown> | undefined;
        if (!ws || (!ws.sheetData && !ws['x:sheetData'])) {
          errors.push(`XLSX worksheet "${wsPath}" missing <worksheet><sheetData>`);
        }
      }
    }
  } else if (expectedKind === 'pptx') {
    const pres = mainXml['p:presentation'] as Record<string, unknown> | undefined;
    if (!pres) {
      errors.push(`PPTX main part "${mainPartPath}" missing <p:presentation> root`);
    } else {
      const sldSz = pres['p:sldSz'] as Record<string, unknown> | undefined;
      const cx = Number(sldSz?.['@_cx'] ?? 0);
      const cy = Number(sldSz?.['@_cy'] ?? 0);
      if (!(cx > 0 && cy > 0)) {
        errors.push(`PPTX <p:sldSz> has invalid dimensions cx=${cx}, cy=${cy}`);
      }
      const sldIdLst = pres['p:sldIdLst'] as Record<string, unknown> | undefined;
      const sldIds = asArray(sldIdLst?.['p:sldId'] as Record<string, unknown> | Record<string, unknown>[]);
      if (sldIds.length === 0) {
        errors.push('PPTX <p:presentation> has no slides in <p:sldIdLst>');
      }
      const presRelsPath = mainPartPath.replace(/(^|\/)([^/]+)$/, '$1_rels/$2.rels');
      const presRels = relsByPart.get(presRelsPath);
      for (const sldId of sldIds) {
        const rid = String(sldId['@_r:id'] ?? '');
        const rel = presRels?.get(rid);
        if (!rel) {
          errors.push(`PPTX <p:sldId> references missing r:id="${rid}"`);
          continue;
        }
        const slidePath = resolveRelTarget(presRelsPath, rel.target);
        const slideXml = parsedXmlCache.get(slidePath);
        const sld = slideXml?.['p:sld'] as Record<string, unknown> | undefined;
        const cSld = sld?.['p:cSld'] as Record<string, unknown> | undefined;
        if (!cSld || !cSld['p:spTree']) {
          errors.push(`PPTX slide "${slidePath}" missing <p:sld><p:cSld><p:spTree>`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    kind: expectedKind,
    mainPartPath,
    partCount: entryMap.size,
    xmlPartCount,
    relationshipCount,
    errors
  };
}
