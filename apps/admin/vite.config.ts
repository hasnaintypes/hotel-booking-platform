import { sentryVitePlugin } from "@sentry/bundler-plugins/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { fileURLToPath, URL } from "node:url";
import { resolveSentryBuildConfig } from "./src/shared/lib/sentry-sourcemaps";

const sentry = resolveSentryBuildConfig(process.env, "admin");

export default defineConfig({
  plugins: [
    react(),
    ...(sentry
      ? sentryVitePlugin({
          org: sentry.org,
          project: sentry.project,
          authToken: sentry.authToken,
          url: sentry.url,
          release: {
            name: sentry.release,
            inject: false,
            setCommits: false,
          },
          sourcemaps: {
            delete: true,
          },
          telemetry: false,
        })
      : []),
  ],
  ...(sentry ? { build: { sourcemap: "hidden" as const } } : {}),
  resolve: {
    alias: [
      {
        find: /^@hotel-booking\/ui$/,
        replacement: fileURLToPath(new URL("../../packages/ui/src", import.meta.url)),
      },
      {
        find: /^@hotel-booking\/api-client$/,
        replacement: fileURLToPath(new URL("../../packages/api-client/src", import.meta.url)),
      },
      {
        find: /^@\//,
        replacement: `${fileURLToPath(new URL("./src", import.meta.url))}/`,
      },
    ],
  },
  server: {
    port: 5175,
  },
});
