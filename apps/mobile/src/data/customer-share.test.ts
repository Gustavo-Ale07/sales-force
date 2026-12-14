import { scriptedFetch } from "../test-support";
import { createMobileApiClient } from "./api";
import { createCustomerSharePort, shareMessage, siteOriginOf } from "./customer-share";
import { createRemoteShareLinkRepository } from "./remote-repositories";

const TOKEN = "A".repeat(43);
const PATH = `/p/${TOKEN}`;
const BASE = "https://force.example.com/api/v1";
const link = {
  id: "0190a1b2-0000-7000-8000-000000000001",
  customerCode: 10,
  state: "generated",
  createdAt: "2026-11-30T10:00:00.000Z",
  expiresAt: "2026-12-07T10:00:00.000Z",
  openedAt: null,
  usedAt: null,
  revokedAt: null,
  orderId: null,
};

describe("SHARE-1 seller link", () => {
  it("builds the exact message with the site origin (the server's, without the API path)", () => {
    expect(siteOriginOf(BASE)).toBe("https://force.example.com");
    expect(shareMessage("https://force.example.com", PATH)).toBe(`Olá! Segue o link para fazer seu pedido na Plac: https://force.example.com${PATH}`);
  });

  it("refuses a path that is not a share path", () => {
    expect(() => shareMessage("https://x", "/evil")).toThrow("share_path_invalid");
  });

  it("generates online and hands the message to the share list; the repository adapter posts to the customer route", async () => {
    const scripted = scriptedFetch(() => ({ status: 201, body: { link, token: TOKEN, path: PATH } }));
    const repository = createRemoteShareLinkRepository(createMobileApiClient(BASE, { fetch: scripted.fetch }));
    const share = jest.fn(async () => undefined);
    await createCustomerSharePort(repository, BASE, share).shareLink(10);
    expect(scripted.requests[0]?.method).toBe("POST");
    expect(new URL(scripted.requests[0]?.url ?? "").pathname).toBe("/api/v1/customers/10/share-links");
    expect(share).toHaveBeenCalledWith(`Olá! Segue o link para fazer seu pedido na Plac: https://force.example.com${PATH}`);
  });

  it("shares nothing when the server refuses", async () => {
    const scripted = scriptedFetch(() => ({ status: 409, body: { error: { code: "conflict", message: "Limite de links" } } }));
    const repository = createRemoteShareLinkRepository(createMobileApiClient(BASE, { fetch: scripted.fetch }));
    const share = jest.fn(async () => undefined);
    await expect(createCustomerSharePort(repository, BASE, share).shareLink(10)).rejects.toBeDefined();
    expect(share).not.toHaveBeenCalled();
  });

  it("usual link posts to the usual route and shares the same message; availability reads usual-items", async () => {
    const scripted = scriptedFetch((request) => (request.method === "POST" ? { status: 201, body: { link, token: TOKEN, path: PATH } } : { status: 200, body: { available: true } }));
    const share = jest.fn(async () => undefined);
    const port = createCustomerSharePort(createRemoteShareLinkRepository(createMobileApiClient(BASE, { fetch: scripted.fetch })), BASE, share);
    expect(await port.usualAvailable(10)).toBe(true);
    expect(new URL(scripted.requests[0]?.url ?? "").pathname).toBe("/api/v1/customers/10/usual-items");
    await port.shareLink(10, "usual");
    expect(scripted.requests[1]?.method).toBe("POST");
    expect(new URL(scripted.requests[1]?.url ?? "").pathname).toBe("/api/v1/customers/10/share-links/usual");
    expect(share).toHaveBeenCalledWith(`Olá! Segue o link para fazer seu pedido na Plac: https://force.example.com${PATH}`);
  });

  it("usual link 409 no_usual_items shares nothing", async () => {
    const scripted = scriptedFetch(() => ({ status: 409, body: { code: "conflict", message: "Sem histórico", details: { reason: "no_usual_items" } } }));
    const share = jest.fn(async () => undefined);
    const port = createCustomerSharePort(createRemoteShareLinkRepository(createMobileApiClient(BASE, { fetch: scripted.fetch })), BASE, share);
    await expect(port.shareLink(10, "usual")).rejects.toMatchObject({ reason: "no_usual_items" });
    expect(share).not.toHaveBeenCalled();
  });

  it("lists the links of a customer and revokes by id", async () => {
    const scripted = scriptedFetch((request) => (request.method === "GET" ? { status: 200, body: { items: [link] } } : { status: 200, body: { ...link, state: "revoked" } }));
    const port = createCustomerSharePort(createRemoteShareLinkRepository(createMobileApiClient(BASE, { fetch: scripted.fetch })), BASE, async () => undefined);
    expect(await port.list(10)).toHaveLength(1);
    expect((await port.revoke(link.id)).state).toBe("revoked");
    expect(new URL(scripted.requests[1]?.url ?? "").pathname).toBe(`/api/v1/share-links/${link.id}/revoke`);
  });
});
