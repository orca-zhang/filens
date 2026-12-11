import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';

/** Connect the pinned DOCX renderer to our ZIP reader and pagination. */
export function docxPreviewZip({ notice = false } = {}): Plugin {
  const modulePath = '/docx-preview/dist/docx-preview.mjs';
  const bindings = [
    ['const zip = await JSZip.loadAsync(input);', 'const zip = options.filensZip ?? await JSZip.loadAsync(input);'],
    ['load(path, type = "string") {\n        return this.get(path)?.async(type)',
      'load(path, type = "string", signal) {\n        return this.get(path)?.async(type, undefined, signal)'],
    ['async loadDocumentImage(id, part) {\n        const x = await this.loadResource(part ?? this.documentPart, id, "blob");',
      'async loadDocumentImage(id, part, signal) {\n        const x = await this.loadResource(part ?? this.documentPart, id, "blob", signal);'],
    ['loadResource(part, id, outputType) {', 'loadResource(part, id, outputType, signal) {'],
    ['this._package.load(path, outputType)', 'this._package.load(path, outputType, signal)'],
    ['globalXmlParser.boolAttr(node, "behindDoc");',
      'var behindDoc = globalXmlParser.boolAttr(node, "behindDoc");'],
    ['            }\n        }\n        if (wrapType == "wrapTopAndBottom") {',
      `            }
        }
        if (isAnchor) {
            result.cssStyle["$data-docx-anchor"] = "true";
            result.cssStyle["$data-docx-anchor-wrap"] = wrapType ?? "";
            result.cssStyle["$data-docx-anchor-behind"] = String(behindDoc);
            result.cssStyle["$data-docx-anchor-h-relative"] = posX.relative;
            result.cssStyle["$data-docx-anchor-v-relative"] = posY.relative;
            result.cssStyle["$data-docx-anchor-h-align"] = posX.align;
            result.cssStyle["$data-docx-anchor-v-align"] = posY.align;
            result.cssStyle["$data-docx-anchor-h-offset"] = posX.offset;
            result.cssStyle["$data-docx-anchor-v-offset"] = posY.offset;
        }
        if (wrapType == "wrapTopAndBottom") {`],
    ['this.tasks.push(this.document.loadDocumentImage(elem.src, this.currentPart).then(x => {\n                result.src = x;\n            }));',
      `const document = this.document, part = this.currentPart, id = elem.src;
            const load = signal => document.loadDocumentImage(id, part, signal);
            if (!this.options.filensImage?.(result, load)) {
                this.tasks.push(load().then(x => { result.src = x; }));
            }`],
    [`        if (elem.imageHref?.id) {
            this.tasks.push(this.document?.loadDocumentImage(elem.imageHref.id, this.currentPart)
                .then(x => result.setAttribute("href", x)));
        }
        container.appendChild(result);
        requestAnimationFrame(() => {`,
      `        container.appendChild(result);
        if (elem.imageHref?.id && this.document) {
            const document = this.document, part = this.currentPart, id = elem.imageHref.id;
            const load = signal => document.loadDocumentImage(id, part, signal);
            // The SVG viewport already has authored dimensions for a deferred VML image.
            if (this.options.filensImage?.(result, load, container)) return container;
            this.tasks.push(load().then(x => result.setAttribute("href", x)));
        }
        requestAnimationFrame(() => {`],
    ['case "keepLines":\n            props.keepLines',
      `case "widowControl":
            props.widowControl = xml.boolAttr(elem, "val", true);
            break;
        case "keepLines":
            props.keepLines`],
    ['var pPr = globalXmlParser.element(c, "pPr");\n                    if (pPr)',
      `var pPr = globalXmlParser.element(c, "pPr");
                    if (pPr) result.paragraphProps = parseParagraphProperties(pPr, globalXmlParser);
                    if (pPr)`],
    ['result.element = element;\n        for (const c of globalXmlParser.elements(node)) {\n            switch (c.localName) {',
      `result.element = element;
        for (const c of globalXmlParser.elements(node)) {
            switch (c.localName) {
                case "smartTag":
                    result.children.push(this.parseSmartTag(c, result));
                    break;`],
    ['row.isHeader = globalXmlParser.boolAttr(c, "val");', 'row.isHeader = globalXmlParser.boolAttr(c, "val", true);'],
    ['this.currentCellPosition.row++;\n        return result;',
      `this.currentCellPosition.row++;
        if (elem.filensRepeatedHeader) for (const anchor of result.querySelectorAll("[id]")) anchor.removeAttribute("id");
        return result;`],
    ['case "cols":\n                section.columns = parseColumns(e, xml);',
      `case "bidi":
                section.bidi = xml.boolAttr(e, "val", true);
                break;
            case "footnoteColumns":
                if (e.namespaceURI === "http://schemas.microsoft.com/office/word/2012/wordml")
                    section.footnoteColumns = xml.intAttr(e, "val");
                break;
            case "cols":
                section.columns = parseColumns(e, xml);`],
    ['case "defaultTabStop":',
      `case "evenAndOddHeaders":
                result.evenAndOddHeaders = xml.boolAttr(el, "val", true);
                break;
            case "compat": {
                const noBalance = xml.element(el, "noColumnBalance");
                if (noBalance) result.noColumnBalance = xml.boolAttr(noBalance, "val", true);
                const mode = xml.elements(el, "compatSetting").find(setting =>
                    xml.attr(setting, "name") === "compatibilityMode" &&
                    xml.attr(setting, "uri") === "http://schemas.microsoft.com/office/word");
                if (mode) result.compatibilityMode = xml.intAttr(mode, "val");
                break;
            }
            case "defaultTabStop":`],
    ['case "numFmt":\n                result.nummeringFormat',
      `case "pos":
                result.position = xml.attr(el, "val");
                break;
            case "numFmt":
                result.nummeringFormat`],
    ['const sections = this.splitBySection(document.children, document.props);\n        const pages = this.groupByPageBreaks(sections);',
      `const pages = this.options.filensPaginate
            ? this.options.filensPaginate(document.children, document.props, element => this.processElement(element))
            : this.groupByPageBreaks(this.splitBySection(document.children, document.props))
                .map(sections => ({ sections, props: sections[0].sectProps }));`],
    ['const section = pages[i][0];\n            let props = section.sectProps;',
      'const { sections, props: pageProps, headerFooterType } = pages[i];\n            let props = pageProps;'],
    ['let prevProps = null;\n        for (let i = 0, l = pages.length;',
      'let prevProps = null, endnoteOffset = 0;\n        for (let i = 0, l = pages.length;'],
    ['this.renderHeaderFooter(props.headerRefs, props, result.length, prevProps != props, pageElement);',
      'this.renderHeaderFooter(props.headerRefs, props, result.length, prevProps != props, pageElement, headerFooterType);'],
    ['for (const sect of pages[i])', `const sharedFlow = this.options.filensSharedFlow?.(sections);
            if (sharedFlow) pageElement.classList.add("docxv-shared-page");
            for (const sect of sections)`],
    ['this.renderElements(sect.elements, contentElement);',
      `if (this.options.filensRenderColumns) {
                    this.options.filensRenderColumns(contentElement, sect, (elements, into) => this.renderElements(elements, into), sections.length === 1 || sharedFlow);
                } else this.renderElements(sect.elements, contentElement);`],
    ['props = sect.sectProps;\n            }',
      `props = sect.sectProps;
                if (this.options.renderEndnotes && sect.endnotes) {
                    const { section, props } = sect.endnotes;
                    endnoteOffset = this.renderEndnoteGroup(pageElement, props, pages[i].number ?? i + 1,
                        document.cssStyle, endnoteOffset, section);
                }
            }`],
    ['this.options.renderFooters && this.renderHeaderFooter(props.footerRefs, props, result.length, prevProps != props, pageElement);',
      `const footerProps = headerFooterType === undefined ? props : pageProps;
            this.options.renderFooters && this.renderHeaderFooter(footerProps.footerRefs, footerProps, result.length, prevProps != footerProps, pageElement, headerFooterType);`],
    ['result.push(pageElement);', `pageElement.dataset.docxPageNumber = String(pages[i].number ?? i + 1);
            this.options.filensPageFrames?.(pageElement, sections, pages[i].number ?? i + 1, sharedFlow,
                (section, type) => this.createPageFrame(section, document.cssStyle, type));
            result.push(pageElement);`],
    ['this.renderNotes(this.currentFootnoteIds, this.footnoteMap, pageElement);',
      `const list = this.renderNotes(this.currentFootnoteIds, this.footnoteMap, pageElement, "footnotes");
                if (list) this.options.filensFootnoteColumns?.(list, pageProps);
                if (list && this.currentFootnoteIds.some(id => this.options.filensLongFootnotes?.has(id))) {
                    this.options.filensFootnotes(list, this.createNotePages(pageProps, pages[i].number ?? i + 1, document.cssStyle),
                        this.currentFootnoteIds.map(id => this.footnoteMap[id]).filter(Boolean));
                }`],
    ['this.renderNotes(this.currentEndnoteIds, this.endnoteMap, pageElement);',
      'this.renderEndnoteGroup(pageElement, props, pages[i].number ?? i + 1, document.cssStyle, endnoteOffset);'],
    ['renderNotes(noteIds, notesMap, into) {', `renderEndnoteGroup(page, props, number, style, offset, section) {
        const ids = this.currentEndnoteIds.slice(offset);
        const list = this.renderNotes(ids, this.endnoteMap, page, "endnotes");
        if (list) {
            list.start = offset + 1;
            this.options.filensEndnotes?.(list, this.createNotePages(props, number, style),
                ids.map(id => this.endnoteMap[id]).filter(Boolean), section);
        }
        return offset + ids.length;
    }
    createPageFrame(props, style, type) {
        const page = this.createPageElement(this.className, props);
        this.renderStyleValues(style, page);
        this.options.renderHeaders && this.renderHeaderFooter(props.headerRefs, props, 0, false, page, type);
        this.options.renderFooters && this.renderHeaderFooter(props.footerRefs, props, 0, false, page, type);
        return page;
    }
    createNotePages(props, pageNumber, style) {
        const even = this.document.settingsPart?.settings?.evenAndOddHeaders;
        return Array.from({ length: even ? 2 : 1 }, (_, offset) => {
            const number = pageNumber + offset + 1;
            const type = even && number % 2 === 0 ? "even" : "default";
            return this.createPageFrame(props, style, type);
        });
    }
    renderNotes(noteIds, notesMap, into, kind) {`],
    ['var result = this.createElement("ol", null, this.renderElements(notes));\n            into.appendChild(result);',
      `var result = this.createElement("ol", null, this.renderElements(notes));
            if (kind === "footnotes") {
                result.dataset.docxFootnotes = "";
                notes.forEach((note, index) => result.children[index].dataset.docxFootnote = note.id);
            } else result.dataset.docxEndnotes = "";
            into.appendChild(result);
            return result;`],
    ['this.currentFootnoteIds.push(elem.id);', 'result.dataset.docxFootnote = elem.id;\n        this.currentFootnoteIds.push(elem.id);'],
    ['this.currentEndnoteIds.push(elem.id);', 'result.dataset.docxEndnote = elem.id;\n        this.currentEndnoteIds.push(elem.id);'],
    ['case "sdt":\n                    result.children.push(...this.parseSdt(el, e => this.parseParagraph(e).children));\n                    break;',
      `case "sdt":
                    result.children.push(...this.parseSdt(el, e => this.parseParagraph(e).children));
                    break;
                case "fldSimple":
                    result.children.push({
                        type: DomType.SimpleField,
                        instruction: globalXmlParser.attr(el, "instr"),
                        lock: globalXmlParser.boolAttr(el, "lock", false),
                        dirty: globalXmlParser.boolAttr(el, "dirty", false),
                        children: this.parseParagraph(el).children
                    });
                    break;`],
    ['renderHeaderFooter(refs, props, page, firstOfSection, into)', 'renderHeaderFooter(refs, props, page, firstOfSection, into, type)'],
    ['var ref = (props.titlePage && firstOfSection ? refs.find(x => x.type == "first") : null)',
      'var ref = type !== undefined ? refs.find(x => x.type === type) : (props.titlePage && firstOfSection ? refs.find(x => x.type == "first") : null)'],
    ['case DomType.AltChunk:\n                return this.renderAltChunk(elem);',
      `case DomType.AltChunk:
                return this.renderAltChunk(elem);
            case DomType.SimpleField: {
                const match = /^\\s*(PAGE|NUMPAGES)\\b/i.exec(elem.instruction || "");
                const children = this.renderElements(elem.children);
                if (!match) return children;
                const span = this.createElement("span", null, children && children.length ? children : [document.createTextNode("")]);
                span.dataset.docxField = match[1].toUpperCase();
                return span;
            }`],
    ['var result = elems.flatMap(e => this.renderElement(e)).filter(e => e != null);',
      `var result = [];
        var fieldStack = [];
        for (const e of elems) {
            if (e && e.type === DomType.Run && Array.isArray(e.children)) {
                let hasFieldMarker = false;
                for (const child of e.children) {
                    if (child.type === DomType.ComplexField) {
                        hasFieldMarker = true;
                        if (child.charType === "begin") fieldStack.push({ instr: "", sep: false, kind: null, tagged: false });
                        else if (child.charType === "separate" && fieldStack.length) {
                            const top = fieldStack[fieldStack.length - 1];
                            top.sep = true;
                            const m = /^\\s*(PAGE|NUMPAGES)\\b/i.exec(top.instr);
                            top.kind = m ? m[1].toUpperCase() : null;
                        } else if (child.charType === "end" && fieldStack.length) {
                            const top = fieldStack.pop();
                            if (top.kind && !top.tagged) {
                                const placeholder = this.createElement("span", null, [document.createTextNode("")]);
                                placeholder.dataset.docxField = top.kind;
                                result.push(placeholder);
                            }
                        }
                    } else if (child.type === DomType.Instruction && fieldStack.length) {
                        hasFieldMarker = true;
                        const top = fieldStack[fieldStack.length - 1];
                        if (!top.sep) top.instr += child.text || "";
                    }
                }
                const rendered = this.renderElement(e);
                const nodes = Array.isArray(rendered) ? rendered : rendered != null ? [rendered] : [];
                const active = fieldStack.length ? fieldStack[fieldStack.length - 1] : null;
                if (active && active.sep && active.kind && !hasFieldMarker) {
                    for (const node of nodes) {
                        if (node && node.nodeType === 1) {
                            node.dataset.docxField = active.kind;
                            active.tagged = true;
                        }
                    }
                }
                result.push(...nodes);
                continue;
            }
            const rendered = this.renderElement(e);
            if (Array.isArray(rendered)) result.push(...rendered.filter(n => n != null));
            else if (rendered != null) result.push(rendered);
        }`]
  ];
  let license: URL | undefined;
  return {
    name: 'filens-docx-preview-zip',
    enforce: 'pre',
    config() {
      return { optimizeDeps: { exclude: ['docx-preview'], include: ['jszip'] } };
    },
    transform(code, id) {
      if (!id.split('?')[0].replaceAll('\\', '/').endsWith(modulePath)) return;
      for (const [original, replacement] of bindings) {
        if (!code.includes(original) || code.indexOf(original) !== code.lastIndexOf(original)) {
          this.error('The docx-preview integration changed. Verify its adapters before updating the dependency.');
        }
        code = code.replace(original, replacement);
      }
      if (notice) license = new URL('../LICENSE', import.meta.resolve('docx-preview'));
      return { code, map: null };
    },
    async generateBundle() {
      if (notice && license) {
        this.emitFile({ type: 'asset', fileName: 'docx-preview-LICENSE.txt', source: await readFile(license) });
      }
    }
  };
}
