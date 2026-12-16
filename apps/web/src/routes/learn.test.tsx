import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { callsTo, renderApp } from "../test/harness";

const tracks = {
  tracks: [
    {
      track: "seller",
      modules: [
        {
          id: "00000000-0000-7000-8000-000000000001",
          title: "Comece aqui",
          lessons: [
            { id: "00000000-0000-7000-8000-000000000011", title: "Entrar no Force", summary: "Login e senha.", durationMinutes: 3, videoId: "abcdefghijk", watched: true },
            { id: "00000000-0000-7000-8000-000000000012", title: "Primeiro pedido", summary: "Do cliente ao envio.", durationMinutes: null, videoId: "lmnopqrstuv", watched: false },
          ],
        },
      ],
    },
  ],
};

describe("Aprender", () => {
  it("lists the lessons with progress, opens a lesson with the no-cookie player and goes to the next one", async () => {
    const { user, container, calls } = renderApp("/aprender", {
      handlers: { "GET /learn": { body: tracks }, "PUT /learn/lessons/00000000-0000-7000-8000-000000000012/watched": { body: { watched: true } } },
    });
    expect(await screen.findByRole("progressbar", { name: "Progresso de Comece aqui" }, { timeout: 8000 })).toHaveAttribute("aria-valuenow", "50");
    await user.click(screen.getByRole("button", { name: /Entrar no Force/ }));
    await screen.findByRole("heading", { name: "Entrar no Force" });
    expect(container.querySelector("iframe")?.getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/abcdefghijk");
    await user.click(screen.getByRole("button", { name: "Próxima aula" }));
    await screen.findByRole("heading", { name: "Primeiro pedido" });
    expect(screen.queryByRole("button", { name: "Próxima aula" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Marcar como assistida" }));
    await screen.findByRole("button", { name: "Sumário" });
    expect(callsTo(calls, "PUT", "/learn/lessons/00000000-0000-7000-8000-000000000012/watched")).toHaveLength(1);
  });

  it("saves a lesson with its link from Parâmetros", async () => {
    const content = { modules: [{ id: "00000000-0000-7000-8000-000000000001", track: "seller", title: "Comece aqui", lessons: [] }] };
    const { user, calls } = renderApp("/parametros?aba=aprender", {
      role: "manager",
      handlers: { "GET /learn/content": { body: content }, "POST /learn/modules/00000000-0000-7000-8000-000000000001/lessons": { body: content } },
    });
    await user.click(await screen.findByRole("button", { name: "Nova aula em Comece aqui" }, { timeout: 8000 }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByLabelText(/Título/), "Entrar no Force");
    await user.type(dialog.getByLabelText(/Link do YouTube/), "https://youtu.be/abcdefghijk");
    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    expect(callsTo(calls, "POST", "/learn/modules/00000000-0000-7000-8000-000000000001/lessons")).toHaveLength(1);
  });
});
