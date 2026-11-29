declare module "@citation-js/core" {
  export type BibtexEntry = {
    type: string;
    label: string;
    properties: Record<string, string>;
    annotations?: Record<string, Record<string, string>>;
  };
  export type BibtexAnnotationConfig = { annotationMarker: string; namedAnnotationMarker: string };

  export class Cite {
    constructor(data: unknown);
    format(format: "bibtex", options: { format: "object" }): BibtexEntry[];
    format(format: string, options?: Record<string, unknown>): string;
  }
  type Dictionary = { has(name: string): boolean; add(name: string, value: string): void };
  export const plugins: {
    config: {
      get(name: "@csl"): { styles: Dictionary; locales: Dictionary };
      get(name: "@bibtex"): { biber: BibtexAnnotationConfig };
    };
  };
}
declare module "@citation-js/plugin-csl";
declare module "@citation-js/plugin-bibtex";


