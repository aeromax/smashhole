import { defineConfig } from "@playwright/test";
import { config } from "./packages/shared/src/index";
const baseURL = `http://127.0.0.1:${config.network.clientPort}`;
export default defineConfig({
  testDir: "./tests",
  use: { baseURL, launchOptions: { args: ["--enable-unsafe-swiftshader"] } },
  webServer: { command: "pnpm dev:web", url: baseURL, reuseExistingServer: false }
});
