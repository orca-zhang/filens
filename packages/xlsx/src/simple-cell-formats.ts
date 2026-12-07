const formatElement = /[ \t\r\n]*<((?:[A-Za-z_][\w.-]*:)?xf)(?=[ \t\r\n/>])([^<>]*?)(?:\/>|>([\s\S]*?)<\/\1[ \t\r\n]*>)/gy;
const formatChild = /[ \t\r\n]*<([A-Za-z_][\w.-]*:)?(alignment|protection)(?=[ \t\r\n/>])([^<>]*?)\/>/gy;
const plainAttribute = /[ \t\r\n]+([A-Za-z_][\w.-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<>&\t\r\n]*)"|'([^'<>&\t\r\n]*)')/gy;
const whitespace = /^[ \t\r\n]*$/;

function readAttributes(source: string): Record<string, unknown> | undefined {
  const values: Record<string, unknown> = {};
  for (let offset = 0; offset < source.length;) {
    plainAttribute.lastIndex = offset;
    const attribute = plainAttribute.exec(source);
    if (!attribute) return whitespace.test(source.slice(offset)) ? values : undefined;
    const name = attribute[1];
    if (name === 'xmlns' || name === 'prototype' || name in values) return undefined;
    values[name] = attribute[2] ?? attribute[3];
    offset = plainAttribute.lastIndex;
  }
  return values;
}

export function readSimpleCellFormats<T>(xml: string, prefix: string, firstIndex: number, read: (entry: unknown, index: number) => T): T[] | undefined {
  const formats: T[] = [];
  const tag = prefix + 'xf';
  for (let offset = 0; offset < xml.length;) {
    formatElement.lastIndex = offset;
    const format = formatElement.exec(xml);
    if (!format) return whitespace.test(xml.slice(offset)) ? formats : undefined;
    if (format[1] !== tag) return undefined;
    const values = readAttributes(format[2]);
    if (!values) return undefined;
    const children = format[3] ?? '';
    for (let at = 0; at < children.length;) {
      formatChild.lastIndex = at;
      const child = formatChild.exec(children);
      if (!child) {
        if (!whitespace.test(children.slice(at))) return undefined;
        break;
      }
      if ((child[1] ?? '') !== prefix || child[2] in values) return undefined;
      const childValues = readAttributes(child[3]);
      if (!childValues) return undefined;
      values[child[2]] = childValues;
      at = formatChild.lastIndex;
    }
    formats.push(read(values, firstIndex + formats.length));
    offset = formatElement.lastIndex;
  }
  return formats;
}
