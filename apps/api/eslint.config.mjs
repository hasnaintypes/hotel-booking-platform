import js from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import globals from "globals";

const forbiddenDatabasePaths = [
  {
    name: "@hotel-booking/db",
    message:
      "Use a repository under src/database/repositories instead of importing the database package directly.",
  },
  {
    name: "mongoose",
    message: "MongoDB has been removed; use repositories backed by PostgreSQL.",
  },
  {
    name: "@nestjs/mongoose",
    message: "MongoDB has been removed; use repositories backed by PostgreSQL.",
  },
];

const moduleInternalPatterns = [
  {
    group: ["../*/schemas/**", "../../*/schemas/**"],
    message: "Import another module's exported service or type instead of its internal schema.",
  },
  {
    group: ["../*/repositories/**"],
    message: "Import another module's exported service or type instead of its repository.",
  },
];

const coreBoundaryPatterns = [
  ...moduleInternalPatterns,
  {
    group: [
      "../inventory/providers/**",
      "../../modules/inventory/providers/**",
      "@hotel-booking/supplier-kit",
      "@hotel-booking/supplier-kit/**",
    ],
    message:
      "Core inventory, booking and payment code must depend on the InventoryProvider abstraction (OffersService), never a managed/supplier implementation or supplier kit adapter layer (ADR-016).",
  },
  {
    regex: "(?:^|/)suppliers/adapters(?:/|$)",
    message:
      "Core booking, payment and pricing code must not import supplier adapters; use the supplier/inventory registry boundary (ADR-016).",
  },
  {
    regex: "^@hotel-booking/supplier-adapter",
    message:
      "Core booking, payment and pricing code must not import supplier adapter packages; use the registry boundary (ADR-016).",
  },
];

export default [
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        sourceType: "module",
      },
      globals: {
        ...globals.node,
      },
    },
    plugins: {
      "@typescript-eslint": tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      "no-undef": "off",
      // Use the Nest/pino logger in application code; the seed script and tests may use console.
      "no-console": "error",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/database/**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "error" },
  },
  {
    files: ["src/modules/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: forbiddenDatabasePaths,
          patterns: moduleInternalPatterns,
        },
      ],
    },
  },
  {
    files: [
      "src/modules/bookings/**/*.ts",
      "src/modules/payments/**/*.ts",
      "src/modules/inventory/offers.service.ts",
      "src/modules/inventory/inventory-provider.registry.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: forbiddenDatabasePaths,
          patterns: coreBoundaryPatterns,
        },
      ],
    },
  },
  {
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: coreBoundaryPatterns,
        },
      ],
    },
  },
  {
    // Supplier adapters are isolated: only the contract package and their own files (flat
    // adapter directory, imported with `./...`). DI wiring lives in the supplier registry.
    files: ["src/modules/suppliers/adapters/**/*.ts"],
    ignores: ["src/modules/suppliers/adapters/**/*.spec.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!\\.{1,2}/)(?!@hotel-booking/supplier-kit(?:/|$))(?!node:)",
              message:
                "Supplier adapters may depend only on @hotel-booking/supplier-kit, Node built-ins and their own mappers (ADR-016).",
            },
            {
              regex: "^(?:\\.\\./)+",
              message:
                "Supplier adapters may only import files inside their own adapter directory via ./...; move shared code to @hotel-booking/supplier-kit or wire dependencies in the supplier registry (ADR-016).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/database/seeds/**/*.ts", "test/**/*.ts", "src/**/*.spec.ts"],
    rules: { "no-console": "off" },
  },
];
