import { describe, expect, it } from "vitest";
import { menuItemsFor, navItemsFor } from "./nav-items";

describe("navItemsFor", () => {
  it("gives every item a distinct icon and a label", () => {
    const items = navItemsFor(undefined);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.label).not.toBe("");
      expect(item.icon).toBeDefined();
    }
    expect(new Set(items.map((item) => item.icon)).size).toBe(items.length);
  });

  it("has no Aplicativo item and no route to /downloads for any role", () => {
    for (const role of [undefined, "seller", "manager", "admin"]) {
      const items = navItemsFor(role, true);
      expect(items.map((item) => item.label)).not.toContain("Aplicativo");
      expect(items.map((item) => item.to as string)).not.toContain("/downloads");
    }
  });

  it("has no Aguardando liberação item for any profile, whatever the flags (owner 2026-12-03)", () => {
    for (const role of ["seller", "manager", "admin", "technical", "operations", undefined]) {
      expect(navItemsFor(role, true, true).map((item) => item.to)).not.toContain("/aguardando-liberacao");
    }
  });

  it("keeps the top bar to the daily areas and moves every configuration item out of it", () => {
    const daily = ["Início", "Clientes", "Vendas", "Catálogo", "Notificações"];
    const sellerDaily = ["Início", "Clientes", "Vendas", "Catálogo", "Metas", "Notificações"];
    expect(navItemsFor("seller").map((item) => item.label)).toEqual(sellerDaily);
    expect(navItemsFor("seller", false, true).map((item) => item.label)).toEqual(sellerDaily);
    expect(navItemsFor("manager").map((item) => item.label)).toEqual(daily);
    expect(navItemsFor("admin").map((item) => item.label)).toEqual(daily);
    // Aprovações and Integração are out of the Phase 1 view (registry), for every role.
    expect(navItemsFor("manager", true, true).map((item) => item.label)).toEqual(daily);
    expect(navItemsFor("admin", true, true).map((item) => item.label)).toEqual(daily);
    expect(navItemsFor("technical", true, true).map((item) => item.label)).toEqual([]);
    for (const role of ["seller", "manager", "admin"]) {
      const labels = navItemsFor(role, true, true).map((item) => item.label);
      if (role !== "seller") expect(labels).not.toContain("Metas");
      for (const configuration of ["Parâmetros", "Descontos por representante", "Limites de desconto", "Aparelhos", "Perfil"]) {
        expect(labels).not.toContain(configuration);
      }
    }
  });

  it("adds Gestão only for the account the server granted it to", () => {
    for (const role of ["seller", "manager", "admin", undefined]) {
      expect(navItemsFor(role, true, true).map((item) => item.to)).not.toContain("/gestao");
    }
    expect(navItemsFor("manager", false, false, true).map((item) => item.label).at(-1)).toBe("Gestão");
    expect(navItemsFor("operations", false, false, true)).toEqual([]);
  });

  it("puts Parâmetros after Perfil and Aprender, before the rest of the avatar menu, for manager and administrator only", () => {
    const labels = (role: string | undefined, approvals = false) => menuItemsFor(role, approvals).map((item) => item.label);
    expect(labels("seller")).toEqual(["Perfil", "Aprender"]);
    expect(labels("operations")).toEqual(["Perfil", "Aprender"]);
    expect(labels("technical")).toEqual(["Perfil", "Aprender"]);
    expect(labels("manager", true)).toEqual(["Perfil", "Aprender", "Parâmetros"]);
    expect(labels("admin", false)).toEqual(["Perfil", "Aprender", "Parâmetros"]);
    expect(labels("admin", true)).toEqual(["Perfil", "Aprender", "Parâmetros"]);
    // A login with full access has the administrator's menu on top of the manager's.
    expect(menuItemsFor("manager", true, true).map((item) => item.label)).toEqual(labels("admin", true));
    expect(menuItemsFor("seller", true, false).map((item) => item.label)).toEqual(["Perfil", "Aprender"]);
  });
});
