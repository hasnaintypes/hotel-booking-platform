/** Minimal module declaration for jest-axe (the package ships no types and @types/jest-axe pulls in Jest globals). */
declare module "jest-axe" {
  export type AxeViolation = {
    id: string;
    impact?: string | null;
    help: string;
    helpUrl: string;
    nodes: Array<{ html: string; target: unknown[]; failureSummary?: string }>;
  };

  export type AxeResults = {
    violations: AxeViolation[];
    passes: AxeViolation[];
    incomplete: AxeViolation[];
    inapplicable: AxeViolation[];
    toolOptions?: Record<string, unknown>;
  };

  export const axe: (
    html: Element | string,
    options?: Record<string, unknown>,
  ) => Promise<AxeResults>;

  export const toHaveNoViolations: {
    toHaveNoViolations: (results?: Partial<AxeResults>) => {
      pass: boolean;
      message: () => string;
    };
  };
}
