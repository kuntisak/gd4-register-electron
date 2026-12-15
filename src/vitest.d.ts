/// <reference types="vitest/globals" />

// Golden fixtures are imported as text (esbuild loader: 'text').
declare module '*.html' {
  const content: string;
  export default content;
}
