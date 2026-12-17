import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { apiError, callsTo, renderApp } from "../test/harness";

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

  it("plays a server video from a blob URL, with captions off by default, and offers a retry on failure", async () => {
    URL.createObjectURL = vi.fn(() => "blob:learn");
    URL.revokeObjectURL = vi.fn();
    const id = "00000000-0000-7000-8000-000000000011";
    const lesson = { id, title: "Entrar no Force", summary: "", durationMinutes: 3, videoId: null, watched: false, video: { version: "v", bytes: 3, thumbnailVersion: "t", captionsVersion: "c" } };
    const body = { tracks: [{ track: "seller", modules: [{ id: "00000000-0000-7000-8000-000000000001", title: "Comece aqui", lessons: [lesson] }] }] };
    let attempts = 0;
    const { user, container } = renderApp(`/aprender?aula=${id}`, {
      handlers: {
        "GET /learn": { body },
        [`GET /learn/lessons/${id}/video`]: () => (++attempts === 1 ? apiError(404, "not_found", "Não encontrado.") : { body: "mp4" }),
        [`GET /learn/lessons/${id}/thumbnail`]: { body: "jpg" },
        [`GET /learn/lessons/${id}/captions`]: { body: "WEBVTT" },
      },
    });
    await user.click(await screen.findByRole("button", { name: /Tentar/ }, { timeout: 8000 }));
    await waitFor(() => expect(container.querySelector("video track")).not.toBeNull());
    const video = container.querySelector("video")!;
    expect(video.getAttribute("src")).toMatch(/^blob:/);
    await waitFor(() => expect(video.getAttribute("poster")).toMatch(/^blob:/));
    expect(video.querySelector("track")?.hasAttribute("default")).toBe(false);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("marks the lesson when the video ends, counts down to the next one and ends the track back at the summary", async () => {
    URL.createObjectURL = vi.fn(() => "blob:learn");
    URL.revokeObjectURL = vi.fn();
    HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
    const video = { version: "v", bytes: 3, thumbnailVersion: null, captionsVersion: null };
    const lesson = (id: string, title: string) => ({ id, title, summary: "", durationMinutes: 1, videoId: null, watched: false, video });
    const first = lesson("00000000-0000-7000-8000-000000000021", "Última do módulo");
    const second = lesson("00000000-0000-7000-8000-000000000022", "Primeira do seguinte");
    const module = (id: string, title: string, item: typeof first) => ({ id, title, lessons: [item] });
    const body = { tracks: [{ track: "seller", modules: [module("00000000-0000-7000-8000-000000000001", "Módulo A", first), module("00000000-0000-7000-8000-000000000002", "Módulo B", second)] }] };
    const { user, container, calls } = renderApp(`/aprender?aula=${first.id}`, {
      handlers: {
        "GET /learn": { body },
        [`GET /learn/lessons/${first.id}/video`]: { body: "mp4" },
        [`GET /learn/lessons/${second.id}/video`]: { body: "mp4" },
        [`PUT /learn/lessons/${first.id}/watched`]: { body: { watched: true } },
        [`PUT /learn/lessons/${second.id}/watched`]: { body: { watched: true } },
      },
    });
    const player = () => container.querySelector("video")!;
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull(), { timeout: 8000 });
    expect(screen.getByRole("button", { name: /Última do módulo/ })).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("0 de 1")).toBeInTheDocument();

    // Cancelled: stays on the lesson.
    fireEvent.ended(player());
    await user.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(screen.queryByText(/Próxima aula em/)).toBeNull();
    expect(callsTo(calls, "PUT", `/learn/lessons/${first.id}/watched`)).toHaveLength(1);

    fireEvent.ended(player());
    expect(await screen.findByText("Próxima aula em 3")).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Primeira do seguinte" }, { timeout: 8000 });
    await waitFor(() => expect(player().autoplay).toBe(true));

    fireEvent.ended(player());
    expect(await screen.findByText("Trilha concluída")).toBeInTheDocument();
    await screen.findByRole("heading", { name: "Módulo A" }, { timeout: 8000 });
    expect(container.querySelector("video")).toBeNull();
  }, 30000);

  it("on a computer shows where to continue, the modules and the progress, and the whole track beside the lesson", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((media: string) => ({ matches: media === "(min-width: 1024px)", media, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const lesson = (id: string, title: string, watched: boolean) => ({ id, title, summary: "", durationMinutes: 2, videoId: "abcdefghijk", watched });
      const module = (id: string, title: string, lessons: ReturnType<typeof lesson>[]) => ({ id, title, lessons });
      const body = {
        tracks: [
          {
            track: "seller",
            modules: [
              module("00000000-0000-7000-8000-000000000001", "Módulo A", [lesson("00000000-0000-7000-8000-000000000031", "Aula um", true)]),
              module("00000000-0000-7000-8000-000000000002", "Módulo B", [lesson("00000000-0000-7000-8000-000000000032", "Aula dois", false)]),
            ],
          },
        ],
      };
      const { user } = renderApp("/aprender", { handlers: { "GET /learn": { body } } });
      const card = within(await screen.findByRole("region", { name: "Seu progresso" }, { timeout: 8000 }));
      expect(card.getByText("50%")).toBeInTheDocument();
      expect(card.getByText("1 de 2")).toBeInTheDocument();
      expect(card.getByText(/^Falta 1 aula, cerca de 2 minutos,/)).toBeInTheDocument();
      expect(screen.getByText("50% · 1 de 2 aulas")).toBeInTheDocument();
      // The current module comes open, the finished one closed.
      expect(screen.getByRole("button", { name: /^1?Módulo B|Módulo B/, expanded: true })).toHaveTextContent("Não iniciado");
      expect(screen.getByRole("button", { name: /Módulo A/, expanded: false })).toHaveTextContent("Concluído");
      await user.click(within(screen.getByRole("region", { name: "Continue de onde parou" })).getByRole("button", { name: "Continuar aula" }));

      await screen.findByRole("heading", { name: "Aula dois", level: 1 });
      expect(screen.getByRole("button", { name: /Módulo B/ })).toHaveAttribute("aria-expanded", "true");
      const closed = screen.getByRole("button", { name: /Módulo A/ });
      expect(closed).toHaveAttribute("aria-expanded", "false");
      expect(closed).toHaveTextContent("Concluído");
      expect(screen.getByRole("button", { name: /Módulo B/ })).toHaveTextContent("0 de 1");
      await user.click(closed);
      await user.click(screen.getByRole("button", { name: /Aula um/ }));
      await screen.findByRole("heading", { name: "Aula um", level: 1 });
    } finally {
      window.matchMedia = original;
    }
  }, 30000);

  it("on a computer invites to start an untouched track and never says Módulo 0", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((media: string) => ({ matches: media === "(min-width: 1024px)", media, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const lesson = (id: string, title: string) => ({ id, title, summary: "", durationMinutes: 2, videoId: "abcdefghijk", watched: false });
      const modules = [
        { id: "00000000-0000-7000-8000-000000000001", title: "Comece aqui", lessons: [lesson("00000000-0000-7000-8000-000000000031", "Aula um")] },
        { id: "00000000-0000-7000-8000-000000000002", title: "Módulo 01 - Primeiros passos", lessons: [lesson("00000000-0000-7000-8000-000000000032", "Aula dois")] },
      ];
      renderApp("/aprender", { handlers: { "GET /learn": { body: { tracks: [{ track: "seller", modules }] } } } });
      const card = within(await screen.findByRole("region", { name: "Comece por aqui" }, { timeout: 8000 }));
      expect(card.getByRole("button", { name: "Começar" })).toBeInTheDocument();
      expect(screen.queryByText(/Módulo 0/)).toBeNull();
      expect(screen.getByRole("heading", { name: "Próxima etapa" }).nextElementSibling).toHaveTextContent("Conclua o Comece aqui para seguir para Primeiros passos.");
      expect(screen.getByRole("button", { name: /Comece aqui.*Não iniciado/ }).querySelector("svg.lucide-play")).not.toBeNull();
    } finally {
      window.matchMedia = original;
    }
  }, 30000);

  it("does not offer the link field for a lesson with a server video and keeps what is stored", async () => {
    const lesson = { id: "00000000-0000-7000-8000-000000000011", title: "Entrar", summary: "", durationMinutes: null, videoId: null, hasVideo: true };
    const content = { modules: [{ id: "00000000-0000-7000-8000-000000000001", track: "seller", title: "Comece aqui", lessons: [lesson] }] };
    const { user, calls } = renderApp("/parametros?aba=aprender", {
      role: "manager",
      handlers: { "GET /learn/content": { body: content }, [`PUT /learn/lessons/${lesson.id}`]: { body: content } },
    });
    expect(await screen.findByText("Vídeo no servidor", undefined, { timeout: 8000 })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Editar Entrar" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByLabelText(/Link do YouTube/)).toBeNull();
    await user.click(dialog.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(callsTo(calls, "PUT", `/learn/lessons/${lesson.id}`)).toHaveLength(1));
    expect(callsTo(calls, "PUT", `/learn/lessons/${lesson.id}`)[0]!.body).not.toHaveProperty("youtubeUrl");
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
