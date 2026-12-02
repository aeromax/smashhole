import { defineConfig } from "vite";
import { config } from "@smashhole/shared";
export default defineConfig({
  server: {
    host: "127.0.0.1", port: config.network.clientPort, strictPort: true,
    proxy: {
      "/api": { target: `http://127.0.0.1:${config.network.serverPort}` },
      "/ws": {
        target: `http://127.0.0.1:${config.network.serverPort}`,
        ws: true, rewrite: path => path.replace(/^\/ws/, "")
      }
    }
  }
});
