import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { config } from "./packages/shared/src/index";
const baseURL = `http://127.0.0.1:${config.network.clientPort}`;
export default defineConfig({
  testDir: "./tests",
  testIgnore: process.env.CI || process.env.SMASHHOLE_TEST_VOICE ? [] : ["**/voice.spec.ts"],
  use: { baseURL, actionTimeout: 20000, navigationTimeout: 30000, trace: "retain-on-failure", launchOptions: { args: ["--enable-unsafe-swiftshader", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } },
  webServer: { command: process.env.CI ? "pnpm dev" : "pnpm dev:web", env: { BROWSER: "none", SERVER_PASSWORD: "playwright-room-fixture", ADMIN_PASSWORD: "playwright-admin-fixture", CAR_CONTENT_DIR: mkdtempSync(join(tmpdir(), "smashhole-cars-")) }, stdout: "pipe", url: baseURL, reuseExistingServer: false }
});
