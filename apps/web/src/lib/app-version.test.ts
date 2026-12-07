import { describe, expect, it } from "vitest";
import versions from "../../../../packages/contracts/product-version.json";
import { productVersionOf } from "./app-version";
import { parseRuntimeConfig } from "./runtime-config";

describe("product version on the site", () => {
  it("follows the environment of the installation, from the same file the app builds from", () => {
    expect(productVersionOf(parseRuntimeConfig({ releaseChannel: "production" }).releaseChannel)).toBe(versions.production);
    expect(productVersionOf(parseRuntimeConfig({ releaseChannel: "staging" }).releaseChannel)).toBe(versions.staging);
    expect(productVersionOf(parseRuntimeConfig({ releaseChannel: "other" }).releaseChannel)).toBe(versions.staging);
  });
});
