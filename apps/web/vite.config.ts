import { defineConfig } from "vite";
import { createReadStream } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_CONNECTOR_FILE } from "../../packages/schematic/src/schematic/agent/agentPrompt";

const require = createRequire(import.meta.url);
const connectorSource = fileURLToPath(new URL("../../tools/schematic-agent/connector.mjs", import.meta.url));

export default defineConfig({
  base: "./",
  server: { port: 8001 },
  resolve: {
    alias: [{ find: /^@joint\/core$/, replacement: require.resolve("@joint/core/joint.mjs") }]
  },
  build: {
    rollupOptions: {
      input: {
        editor: fileURLToPath(new URL("./index.html", import.meta.url)),
        manual: fileURLToPath(new URL("./manual.html", import.meta.url))
      },
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          // Keep Rollup's CommonJS helper with JointJS so the vendor chunk
          // never imports the editor entry or inherits its content hash.
          if (id === "\0commonjsHelpers.js" || id.replaceAll("\\", "/").includes("/node_modules/@joint/core/")) {
            return "jointjs";
          }
        }
      }
    }
  },
  plugins: [{
    name: "distribution-files",
    configureServer(server) {
      server.middlewares.use(`/agent/${AGENT_CONNECTOR_FILE}`, (request, response, next) => {
        if (request.method !== "GET") return next();
        response.setHeader("Content-Type", "text/javascript; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        createReadStream(connectorSource).pipe(response);
      });
    },
    async closeBundle() {
      for (const name of ["LICENSE", "THIRD_PARTY_LICENSES.txt"]) {
        await copyFile(
          fileURLToPath(new URL(`../../packages/schematic/dist/${name}`, import.meta.url)),
          fileURLToPath(new URL(`./dist/${name}`, import.meta.url))
        );
      }
      const agentDirectory = fileURLToPath(new URL("./dist/agent/", import.meta.url));
      await mkdir(agentDirectory, { recursive: true });
      await copyFile(connectorSource, resolve(agentDirectory, AGENT_CONNECTOR_FILE));
    }
  }]
});
