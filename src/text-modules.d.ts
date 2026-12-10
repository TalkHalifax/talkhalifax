// Markdown files are bundled as plain text (see "rules" in wrangler.jsonc)
declare module "*.md" {
  const text: string;
  export default text;
}

// Fonts are bundled as bytes (see "rules" in wrangler.jsonc)
declare module "*.woff2" {
  const bytes: ArrayBuffer;
  export default bytes;
}

// WebAssembly arrives compiled, not started (Wrangler's own default rule)
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
