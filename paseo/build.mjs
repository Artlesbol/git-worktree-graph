import { build } from "vite";
import { cp, readFile, writeFile } from "node:fs/promises";

// Keep the plugin self-contained. Paseo compiles its server TypeScript on load.
for (const dir of ["core", "protocol"]) {
  await cp("src/" + dir, "paseo/server/generated/" + dir, { recursive: true });
}
const result = await build({ build: { write: false, minify: false } });
const files = [result].flat().flatMap(bundle => bundle.output);
const js = files.find(file => file.type === "chunk" && file.isEntry).code;
const css = files.find(file => file.fileName.endsWith(".css")).source;
const page = '<div id="app"></div><style>' + css + '</style><script>' +
  js.replace(/<\/script/gi, "<\\/script") + '</script>';
await writeFile("paseo/client/page.generated.ts", "export const page: string = " + JSON.stringify(page) + ";\n");
const svg = await readFile("media/logo.svg", "utf8");
await writeFile("paseo/client/logo.generated.ts", "export const logo = { svg: " + JSON.stringify(svg) + " };\n");
await cp("media/logo.png", "paseo/logo.png");
