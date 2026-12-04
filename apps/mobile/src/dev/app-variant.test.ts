// Build-time guard of the staging variant (plain CommonJS module). Fail-closed: any doubt refuses to configure.
type Env = Record<string, string | undefined>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- config shape is Expo's loose JSON
type Cfg = Record<string, any>;
const variant = jest.requireActual("../../app-variant") as {
  applyVariant(config: Cfg, env?: Env, exists?: (path: string) => boolean): Cfg;
  stagingProblems(env: Env, config?: Cfg): string[];
};

const STG = { APP_VARIANT: "staging", EXPO_PUBLIC_API_URL: "https://force-teste.sistemasplac.com.br", EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force-teste.sistemasplac.com.br" };
const base: Cfg = {
  name: "Force",
  scheme: "salesforce",
  ios: { bundleIdentifier: "br.com.plac.salesforce.dev" },
  android: { package: "br.com.plac.salesforce.dev" },
  extra: { notice: "x" },
};

describe("app variant", () => {
  it("leaves the base config untouched for development or no variant", () => {
    expect(variant.applyVariant(base, {})).toBe(base);
    expect(variant.applyVariant(base, { APP_VARIANT: "development" })).toBe(base);
    expect(variant.applyVariant(base, { APP_VARIANT: "development", EXPO_PUBLIC_API_URL: "http://192.168.0.10:3000", SF_ALLOW_CLEARTEXT: "1" })).toBe(base);
  });

  it("production variant: own id, version 1.1.0, no baked API address, refuses an address or dev profile", () => {
    const PROD = { APP_VARIANT: "production", SF_BUILD_PROFILE: "production", EXPO_PUBLIC_BUILD_PROFILE: "production", EXPO_UPDATES_URL: "https://u.example.com/m", EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force.example.com" };
    const out = variant.applyVariant(base, PROD);
    expect(out.android.package).toBe("br.com.plac.force");
    expect(out.version).toBe("1.1.0");
    expect(out.runtimeVersion).toEqual({ policy: "appVersion" });
    expect(out.updates.requestHeaders).toEqual({ "expo-channel-name": "production" });
    expect(() => variant.applyVariant(base, { ...PROD, EXPO_PUBLIC_API_URL: "https://x.example.com" })).toThrow(/server code/);
    expect(() => variant.applyVariant(base, { ...PROD, EXPO_PUBLIC_BUILD_PROFILE: "staging" })).toThrow(/must be production/);
    // The allowed origin of the build is the only address variable production accepts: https origin, no path.
    expect(() => variant.applyVariant(base, { ...PROD, EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force.example.com" })).not.toThrow();
    expect(() => variant.applyVariant(base, { ...PROD, EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force.example.com/api" })).toThrow(/ALLOWED_API_ORIGIN/);
    expect(() => variant.applyVariant(base, { ...PROD, EXPO_PUBLIC_ALLOWED_API_ORIGIN: "http://force.example.com" })).toThrow(/ALLOWED_API_ORIGIN/);
    expect(() => variant.applyVariant(base, { ...STG, EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://x.example.com/p" })).toThrow(/ALLOWED_API_ORIGIN/);
    expect(() => variant.applyVariant(base, { ...PROD, SF_ALLOW_CLEARTEXT: "1" })).toThrow(/cleartext/);
  });

  it("rejects unknown variants", () => {
    expect(() => variant.applyVariant(base, { APP_VARIANT: "prod" })).toThrow(/Unknown APP_VARIANT/);
    expect(() => variant.applyVariant(base, { APP_VARIANT: "stagin" })).toThrow(/Unknown APP_VARIANT/);
  });

  it("configures staging identity and keeps the base config unmodified", () => {
    const out = variant.applyVariant(base, STG);
    expect(out.android.package).toBe("br.com.plac.force.staging");
    expect(out.android.allowBackup).toBe(false);
    expect(out.android.blockedPermissions).toEqual(["android.permission.SYSTEM_ALERT_WINDOW"]);
    expect(out.ios.bundleIdentifier).toBe("br.com.plac.force.staging");
    expect(out.name).toBe("Sales Force STG");
    expect(out.scheme).toBe("salesforce-stg");
    expect(out.extra).toEqual({ appVariant: "staging" });
    expect(base.android.package).toBe("br.com.plac.salesforce.dev");
  });

  it("declares the install permission and appVersion runtime only for staging", () => {
    const out = variant.applyVariant(base, STG);
    expect(out.android.permissions).toEqual(["android.permission.REQUEST_INSTALL_PACKAGES"]);
    expect(out.runtimeVersion).toEqual({ policy: "appVersion" });
    expect(out.plugins).toContain("expo-updates");
    const dev = variant.applyVariant(base, {});
    expect(dev.android.permissions).toBeUndefined();
    expect(dev.updates).toBeUndefined();
  });

  it("refuses a staging or production build without EXPO_PUBLIC_ALLOWED_API_ORIGIN (no APK or OTA leaves unrestricted)", () => {
    const { EXPO_PUBLIC_ALLOWED_API_ORIGIN: _s, ...stg } = STG;
    expect(variant.stagingProblems(stg).join(" ")).toMatch(/ALLOWED_API_ORIGIN is required/);
    const prod = { APP_VARIANT: "production", SF_BUILD_PROFILE: "production", EXPO_PUBLIC_BUILD_PROFILE: "production" };
    expect(() => variant.applyVariant(base, prod)).toThrow(/ALLOWED_API_ORIGIN is required/);
  });

  it("keeps OTA updates disabled without an https EXPO_UPDATES_URL, and never blocks startup when enabled", () => {
    expect(variant.applyVariant(base, STG).updates).toEqual({ enabled: false });
    expect(variant.applyVariant(base, { ...STG, EXPO_UPDATES_URL: "http://u.example.com/m" }).updates).toEqual({ enabled: false });
    expect(variant.applyVariant(base, { ...STG, EXPO_UPDATES_URL: "https://u.example.com/m" }).updates).toEqual({
      enabled: true,
      url: "https://u.example.com/m",
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
      requestHeaders: { "expo-channel-name": "staging" },
    });
  });

  it("accepts an https origin with a port and a public 172.x outside the private range", () => {
    expect(variant.stagingProblems({ ...STG, EXPO_PUBLIC_API_URL: "https://api.example.com:8443" })).toEqual([]);
    expect(variant.stagingProblems({ ...STG, EXPO_PUBLIC_API_URL: "https://172.32.0.1" })).toEqual([]);
  });

  it("accepts the staging build profile name", () => {
    expect(variant.stagingProblems({ ...STG, SF_BUILD_PROFILE: "staging", EXPO_PUBLIC_BUILD_PROFILE: "staging" })).toEqual([]);
  });

  it("refuses a missing API URL", () => {
    expect(() => variant.applyVariant(base, { APP_VARIANT: "staging" })).toThrow(/EXPO_PUBLIC_API_URL is empty/);
  });

  it.each([
    "", "   ", "http://force-teste.sistemasplac.com.br", "force-teste.sistemasplac.com.br", "https://force-teste.sistemasplac.com.br/api",
    "https://localhost", "https://localhost:3000", "https://127.0.0.1", "https://10.0.2.2:3000", "https://10.1.2.3", "https://192.168.0.10",
    "https://172.16.0.1", "https://172.31.255.1", "https://169.254.1.1", "https://[::1]", "https://[fd00::1]", "https://intranet", "https://pc.local",
    "https://user@host.example.com", "https://2130706433", "https://0x7f000001",
  ])("refuses API URL %j", (url) => {
    expect(() => variant.applyVariant(base, { ...STG, EXPO_PUBLIC_API_URL: url })).toThrow(/Refusing to configure the staging build/);
  });

  it.each([
    { SF_ALLOW_CLEARTEXT: "1" }, { SF_ALLOW_CLEARTEXT: "0" }, { EXPO_PUBLIC_ALLOW_CLEARTEXT: "1" },
    { SF_BUILD_PROFILE: "dev" }, { EXPO_PUBLIC_BUILD_PROFILE: "development" }, { SF_DEBUG_SIGNING: "1" },
    { SF_ANDROID_KEYSTORE: "C:/x/debug.keystore" }, { ANDROID_KEYSTORE_PATH: "./android/app/debug.keystore" },
  ])("refuses unsafe environment %j", (extra) => {
    expect(() => variant.applyVariant(base, { ...STG, ...extra })).toThrow(/Refusing to configure the staging build/);
  });

  describe("push credentials (FCM)", () => {
    const exists = (path: string) => path === "/secrets/google-services.json";
    const PROD = { APP_VARIANT: "production", SF_BUILD_PROFILE: "production", EXPO_PUBLIC_BUILD_PROFILE: "production", EXPO_UPDATES_URL: "https://u.example.com/m", EXPO_PUBLIC_ALLOWED_API_ORIGIN: "https://force.example.com" };

    it("the expo-notifications plugin is in the base app.json, with the default channel", () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const appJson = require("../../app.json") as { expo: { plugins: unknown[]; android: Record<string, unknown> } };
      const plugin = appJson.expo.plugins.find((p) => Array.isArray(p) && p[0] === "expo-notifications") as [string, Record<string, unknown>] | undefined;
      expect(plugin?.[1]).toMatchObject({ defaultChannel: "default" });
      // The Firebase file is never part of the committed config.
      expect(JSON.stringify(appJson)).not.toContain("google-services");
    });

    it("googleServicesFile comes only from GOOGLE_SERVICES_JSON and only when the file exists", () => {
      expect(variant.applyVariant(base, { GOOGLE_SERVICES_JSON: "/secrets/google-services.json" }, exists).android.googleServicesFile).toBe("/secrets/google-services.json");
      expect(variant.applyVariant(base, { ...STG, GOOGLE_SERVICES_JSON: "/secrets/google-services.json" }, exists).android).toMatchObject({ package: "br.com.plac.force.staging", googleServicesFile: "/secrets/google-services.json" });
      expect(variant.applyVariant(base, { ...PROD, GOOGLE_SERVICES_JSON: "/secrets/google-services.json" }, exists).android).toMatchObject({ package: "br.com.plac.force", googleServicesFile: "/secrets/google-services.json" });
    });

    it("without the variable, or with a missing file, the build goes on without push and the config is untouched", () => {
      expect(variant.applyVariant(base, {}, exists)).toBe(base);
      expect(variant.applyVariant(base, { GOOGLE_SERVICES_JSON: "/missing.json" }, exists)).toBe(base);
      expect(variant.applyVariant(base, { GOOGLE_SERVICES_JSON: "  " }, exists)).toBe(base);
      expect(variant.applyVariant(base, { ...STG }, exists).android.googleServicesFile).toBeUndefined();
      expect(variant.applyVariant(base, { ...PROD, GOOGLE_SERVICES_JSON: "/missing.json" }, exists).android.googleServicesFile).toBeUndefined();
    });
  });

  it("refuses debug signing in the Android config", () => {
    expect(() => variant.applyVariant({ ...base, android: { package: "x", debugSigning: true } }, STG)).toThrow(/debug signing/);
    expect(() => variant.applyVariant({ ...base, android: { package: "x", signing: "debug.keystore" } }, STG)).toThrow(/debug signing/);
  });
});
