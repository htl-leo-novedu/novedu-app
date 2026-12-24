import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/simulator.ts"],
  format: ["esm"],
  platform: "node",
  fixedExtension: false,
  // Off the app's tsconfig: a student needs neither its paths nor its Next plugin.
  tsconfig: "tsconfig.json",
  dts: true,
  clean: true,
});
