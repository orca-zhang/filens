declare module 'virtual:filens-dgn-wasm' {
  const source: string | (() => string | Promise<Response>) | undefined;
  export default source;
}

declare module 'virtual:filens-revit-wasm' {
  const source: string | (() => string | Promise<Response>) | undefined;
  export default source;
}
