import { ApiRequestError } from "./api";
import { createLearnLibrary } from "./learn-library";
import { cueAt, parseVtt } from "./learn-captions";
import { fakeLearn, lesson, tracksOf } from "./learn-test-doubles";

const seller = { id: "u1", role: "seller" };
const manager = { id: "u2", role: "manager" };

describe("lessons on the phone", () => {
  it("downloads by itself on Wi-Fi only; a tap downloads on mobile data", async () => {
    const { library, device } = fakeLearn();
    device.wifi = false;
    await library.use(seller);
    await library.sync();
    expect(device.requests).toEqual([]);
    expect(library.snapshot().tracks).not.toBeNull();
    expect(await library.download()).toBe(true);
    expect(library.snapshot().files.l1).toEqual({ video: "file:///v1.mp4", thumbnail: "file:///t1.jpg", captions: "file:///c1.vtt" });

    const onWifi = fakeLearn();
    await onWifi.library.use(seller);
    await onWifi.library.sync();
    expect(onWifi.library.snapshot().files.l1?.video).toBe("file:///v1.mp4");
  });

  it("resumes an interrupted download from the .part and renames it only when complete", async () => {
    const { library, device } = fakeLearn();
    device.cutVideoAt = 4;
    await library.use(seller);
    await library.refresh();
    expect(await library.download()).toBe(false);
    expect(device.files.get("v1.mp4.part")?.length).toBe(4);
    expect(library.snapshot().files.l1?.video).toBeNull();
    device.cutVideoAt = null;
    expect(await library.refresh().then(() => library.download())).toBe(true);
    expect(device.requests).toContainEqual(["/learn/lessons/l1/video", 4]);
    expect(device.files.get("v1.mp4")?.length).toBe(10);
    expect(device.files.has("v1.mp4.part")).toBe(false);
  });

  it("downloads a replaced video again and drops what was removed", async () => {
    const { library, device, server } = fakeLearn();
    await library.use(seller);
    await library.sync();
    server.tracks = tracksOf({ seller: [lesson("l1", "v2")] });
    await library.sync();
    expect(device.files.has("v2.mp4")).toBe(true);
    expect(device.files.has("v1.mp4")).toBe(false);
    server.tracks = tracksOf({ seller: [] });
    await library.sync();
    expect([...device.files.keys()]).toEqual([]);
  });

  it("deletes manager files and the catalogue on sign-out, keeping the seller track", async () => {
    const { library, device } = fakeLearn(tracksOf({ seller: [lesson("l1", "v1")], manager: [lesson("g1", "g")] }));
    await library.use(manager);
    await library.sync();
    expect(device.files.has("g.mp4")).toBe(true);
    await library.leave();
    expect(device.files.has("g.mp4")).toBe(false);
    expect(device.files.has("v1.mp4")).toBe(true);
    expect(library.snapshot().tracks).toBeNull();
    expect(device.index).toContain('"tracks":null');
  });

  it("does not show another account a track its role does not allow", async () => {
    const all = tracksOf({ seller: [lesson("l1", "v1")], manager: [lesson("g1", "g")] });
    const { library, device, server } = fakeLearn(all);
    await library.use(manager);
    await library.sync();
    // Restarted app, another account, no network.
    server.offline = true;
    const restarted = createLearnLibrary({ port: server.port, io: device.io });
    await restarted.use(seller);
    expect(restarted.snapshot().tracks).toBeNull();
    expect(device.files.has("g.mp4")).toBe(false);
  });

  it("works in airplane mode and sends the marks later", async () => {
    const { library, device, server } = fakeLearn();
    await library.use(seller);
    await library.sync();
    server.offline = true;
    const restarted = createLearnLibrary({ port: server.port, io: device.io });
    await restarted.use(seller);
    await restarted.sync();
    await restarted.setWatched("l1", true);
    const found = restarted.snapshot().tracks?.[0]?.modules[0]?.lessons[0];
    expect(found).toMatchObject({ summary: "Login e senha.", watched: true });
    expect(restarted.snapshot().files.l1).toMatchObject({ video: "file:///v1.mp4", thumbnail: "file:///t1.jpg" });
    expect(server.marked).toEqual([]);
    server.offline = false;
    await restarted.refresh();
    expect(server.marked).toEqual([["l1", true]]);
    await restarted.refresh();
    expect(server.marked).toHaveLength(1);
  });

  it("an expired session is reported, and a lesson without the new field (older server) does not crash", async () => {
    const old = lesson("l1", "v1") as unknown as Record<string, unknown>;
    delete old.video;
    const { library, server } = fakeLearn(tracksOf({ seller: [old as never] }));
    await library.use(seller);
    await library.sync();
    expect(library.snapshot().files.l1).toEqual({ video: null, thumbnail: null, captions: null });
    server.port.tracks = async () => {
      throw new ApiRequestError({ status: 401, message: "x" });
    };
    await expect(library.refresh()).rejects.toBeInstanceOf(ApiRequestError);
  });
});

describe("captions", () => {
  it("reads the cue of the moment", () => {
    const cues = parseVtt("WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nOlá\n\n00:01:00.000 --> 00:01:02.000\n<i>Fim</i>\n");
    expect(cueAt(cues, 1.2)).toBe("Olá");
    expect(cueAt(cues, 3)).toBeNull();
    expect(cueAt(cues, 61)).toBe("Fim");
  });
});
