import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");
const common = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  sourcemap: true,
  logLevel: "info",
};

const builds = [
  { ...common, entryPoints: ["src/host-vscode/extension.ts"], outfile: "out/extension.js", external: ["vscode"] },
  { ...common, entryPoints: ["src/cli.ts"], outfile: "out/cli.js", banner: { js: "#!/usr/bin/env node" } },
];

for (const options of builds) {
  if (watch) {
    const ctx = await esbuild.context(options);
    await ctx.watch();
  } else {
    await esbuild.build(options);
  }
}
