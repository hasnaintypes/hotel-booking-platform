import { axe, toHaveNoViolations } from "jest-axe";
import { expect } from "vitest";

/**
 * Runs axe-core on a rendered container and fails on serious or critical violations.
 * This matches the issue acceptance bar ("axe reports no serious violations on key pages");
 * moderate best-practice hints such as fragment-only landmark rules stay informational.
 * Color-contrast checks stay disabled by jest-axe in jsdom.
 */
export async function expectNoSeriousViolations(container: Element) {
  const results = await axe(container, { impactLevels: ["serious", "critical"] });
  const outcome = toHaveNoViolations.toHaveNoViolations(results);
  expect(outcome.pass, outcome.message()).toBe(true);
}
