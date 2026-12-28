import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// Single self-contained index.html so it can be embedded in the executable.
export default defineConfig({
  plugins: [preact(), viteSingleFile()],
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3000",
        changeOrigin: true,
        // The server rejects any Origin but its own, which would block every POST/PUT from here.
        headers: { origin: "http://127.0.0.1:3000" },
      },
    },
  },
});
