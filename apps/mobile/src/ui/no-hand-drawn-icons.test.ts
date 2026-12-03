import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as lucide from "lucide-react-native";
import { ICON_COMPONENTS, type IconName } from "./icons";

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
      expect(`${file}: ${/<Text[^>]*>\s*[▾▸▴⋯✓✕⌕⟳]\s*<\/Text>/.test(text)}`).toBe(`${file}: false`);
    }
  });
});
