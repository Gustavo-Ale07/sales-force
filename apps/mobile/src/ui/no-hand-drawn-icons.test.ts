import * as lucide from "lucide-react-native";
import { ICON_COMPONENTS, type IconName } from "./icons";

// The mobile package carries no @types/node: the Node calls used here are typed locally (same approach as visible-text-rules.test.ts).
declare const __dirname: string;
interface NodeFs {
  readdirSync(dir: string): string[];
  readFileSync(path: string, encoding: "utf8"): string;
}
interface NodePath {
  join(...parts: string[]): string;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readdirSync, readFileSync } = require("fs") as NodeFs;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require("path") as NodePath;

const dir = __dirname;
const sources = readdirSync(dir).filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file));

describe("icons come from the Lucide package (same family as the site)", () => {
  it("every IconName resolves to a component exported by lucide-react-native", () => {
    const names = Object.keys(ICON_COMPONENTS) as IconName[];
    expect(names.length).toBeGreaterThan(20);
    const exported = Object.values(lucide);
    for (const name of names) {
      expect(exported).toContain(ICON_COMPONENTS[name]);
    }
  });

  it.each(["icons.tsx", "sync-icon.tsx", "login-art.tsx", "refresh-arrows.tsx"])("%s has none of the old hand-drawn shapes", (file) => {
    const text = readFileSync(join(dir, file), "utf8");
    for (const old of ["roof", "houseBody", "shoulders", "lensRing", "lensHandle", "cartBody", "shackle", "pupil", "arrowHead", "chevron:", "rotate: \"45deg\"", "rotate: \"-45deg\"", "rotate: \"-40deg\""]) {
      expect(text).not.toContain(old);
    }
    expect(text).not.toMatch(/border(Top|Bottom)Color: "transparent"/);
  });

  it("no src/ui file draws a text glyph as an icon", () => {
    for (const file of sources) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(`${file}: ${/<Text[^>]*>\s*[▾▸▴⋯✓✕⌕⟳+−×%]\s*<\/Text>/.test(text.replace(/<Text style=\{styles\.(percentSign|sampleLine)\}>[^<]*<\/Text>/g, ""))}`).toBe(`${file}: false`);
    }
  });

  // Charts are not icons: the evolution line chart draws its lines and points with react-native-svg primitives. The icon guard stays
  // whole for every other file, and even this one may not use raster icons or free-form paths (`<Path>`).
  // loading-screen.tsx draws its progress ring (a chart, not an icon) with the same svg primitives.
  // management-outlook.tsx draws the "Deve fechar em" cumulative chart.
  const CHART_FILES = ["evolution-chart.tsx", "loading-screen.tsx", "management-outlook.tsx"];

  it("no src/ui file uses a raster or hand-built SVG icon", () => {
    for (const file of sources.filter((name) => !CHART_FILES.includes(name))) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(`${file}: ${/assets\/icons\/|react-native-svg|<Path\b/.test(text)}`).toBe(`${file}: false`);
    }
    for (const file of CHART_FILES) {
      const text = readFileSync(join(dir, file), "utf8");
      expect(`${file}: ${/assets\/icons\/|<Path\b/.test(text)}`).toBe(`${file}: false`);
    }
  });
});
