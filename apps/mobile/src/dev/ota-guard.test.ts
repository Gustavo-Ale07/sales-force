declare const Buffer: { from(text: string): unknown };

export {};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { otaProblems } = require("../../ota-guard") as { otaProblems(channel: string, config: unknown, bundles: unknown[]): string[] };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { applyVariant } = require("../../app-variant") as { applyVariant(config: unknown, env: Record<string, string>): unknown };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const base = (require("../../app.json") as { expo: Record<string, unknown> }).expo;

const common = { EXPO_UPDATES_URL: "https://u.expo.dev/x" };
const production = applyVariant(base, {
  ...common,
  APP_VARIANT: "production",
  SF_BUILD_PROFILE: "production",
  EXPO_PUBLIC_BUILD_PROFILE: "production",
  EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force.sistemasplac.com.br",
});
const staging = applyVariant(base, {
  ...common,
  APP_VARIANT: "staging",
  SF_BUILD_PROFILE: "staging",
  EXPO_PUBLIC_BUILD_PROFILE: "staging",
  EXPO_PUBLIC_API_URL: "https://force-teste.sistemasplac.com.br",
  EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force-teste.sistemasplac.com.br",
});
const prodBundle = [Buffer.from('x="https://force.sistemasplac.com.br"')];
const stagingBundle = [Buffer.from('x="https://force-teste.sistemasplac.com.br"')];

describe("OTA publication guard", () => {
  it("accepts a package that belongs to its channel", () => {
    expect(otaProblems("production", production, prodBundle)).toEqual([]);
    expect(otaProblems("staging", staging, stagingBundle)).toEqual([]);
  });

  it("refuses the other variant on a channel (config and bundle)", () => {
    const wrong = otaProblems("production", staging, stagingBundle).join("\n");
    expect(wrong).toMatch(/variant is "staging"/);
    expect(wrong).toMatch(/does not carry the allowed origin/);
    expect(wrong).toMatch(/carries the staging address/);
    expect(otaProblems("staging", production, prodBundle).join("\n")).toMatch(/variant is "production"/);
  });

  it("refuses the development config, an empty export and an unknown channel", () => {
    expect(otaProblems("production", base, prodBundle).join("\n")).toMatch(/variant is "development"/);
    expect(otaProblems("production", production, []).join("\n")).toMatch(/no Android bundle/);
    expect(otaProblems("preview", production, prodBundle)).toHaveLength(1);
  });
});
