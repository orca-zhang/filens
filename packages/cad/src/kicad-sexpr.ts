export type Expression = (string | Expression)[];

export function parseKicadBoard(text: string): Expression {
  const stack: Expression[] = [[]];
  const tokens = /\s+|[()]|"(?:[^"\\]|\\[\s\S])*"|[^\s()"]+|"/g;
  let count = 0;
  for (const [token] of text.matchAll(tokens)) {
    if (!token.trim()) continue;
    if (++count > 2_000_000 || stack.length > 64) {
      throw new Error('KiCad board exceeds the syntax complexity limit.');
    }
    const parent = stack[stack.length - 1];
    if (token === '(') {
      const child: Expression = [];
      parent.push(child);
      stack.push(child);
    } else if (token === ')') {
      if (stack.length === 1) throw new Error('Unexpected closing bracket in KiCad board.');
      stack.pop();
    } else if (token[0] === '"') {
      if (token.length === 1) throw new Error('Unterminated string in KiCad board.');
      parent.push(token.slice(1, -1).replace(/\\([n"\\])/g, (_, char) => char === 'n' ? '\n' : char));
    } else {
      parent.push(token);
    }
  }
  const [root, trailing] = stack[0];
  if (stack.length !== 1) throw new Error('Unterminated expression in KiCad board.');
  if (!Array.isArray(root) || root[0] !== 'kicad_pcb' || trailing !== undefined) {
    throw new Error('Expected a KiCad PCB board.');
  }
  return root;
}
