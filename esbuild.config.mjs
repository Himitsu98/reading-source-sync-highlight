import esbuild from "esbuild";
import process from "process";
import { builtinModules } from "module";

const production = process.argv[2] === "production";

const context = {
  banner: {
    js: "/* Reading Source Sync Highlight */"
  },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules
  ],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  outfile: "main.js"
};

if (production) {
  await esbuild.build(context);
} else {
  const buildContext = await esbuild.context(context);
  await buildContext.watch();
}
