import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import type { LearnPort } from "../data/learn";
import { LearnScreen } from "./learn-screen";
import { renderWithModal } from "./test-modal-wrapper";

const port = (setWatched: LearnPort["setWatched"] = async () => undefined): LearnPort => ({
  setWatched,
  tracks: async () => ({
    tracks: [
      {
        track: "seller",
        modules: [
          {
            id: "m1",
            title: "Comece aqui",
            lessons: [
              { id: "l1", title: "Entrar no Force", summary: "Login e senha.", durationMinutes: 3, videoId: "abcdefghijk", watched: false },
              { id: "l2", title: "Primeiro pedido", summary: "", durationMinutes: null, videoId: "lmnopqrstuv", watched: false },
            ],
          },
        ],
      },
    ],
  }),
});

describe("LearnScreen", () => {
  it("opens a lesson, plays it on YouTube, marks it and goes to the next one", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
    const setWatched = jest.fn(async () => undefined);
    await renderWithModal(<LearnScreen learn={port(setWatched)} offline={false} onBack={() => undefined} onUnauthenticated={() => undefined} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Entrar no Force" }));
    await fireEvent.press(screen.getByRole("button", { name: "Assistir" }));
    expect(open).toHaveBeenCalledWith("https://www.youtube.com/watch?v=abcdefghijk");
    await fireEvent.press(screen.getByText("Marcar como assistida"));
    await waitFor(() => expect(screen.getByText("Assistida")).toBeTruthy());
    expect(setWatched).toHaveBeenCalledWith("l1", true);
    await fireEvent.press(screen.getByText("Próxima aula"));
    expect(screen.getByRole("header", { name: "Primeiro pedido" })).toBeTruthy();
    open.mockRestore();
  });

  it("says it needs internet when offline", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
    await renderWithModal(<LearnScreen learn={port()} offline onBack={() => undefined} onUnauthenticated={() => undefined} />);
    await waitFor(() => expect(screen.queryByText("Precisa de internet para assistir") ?? screen.queryByRole("button", { name: "Entrar no Force" })).toBeTruthy());
    await fireEvent.press(await screen.findByRole("button", { name: "Entrar no Force" }));
    await fireEvent.press(screen.getByRole("button", { name: "Assistir" }));
    expect(open).not.toHaveBeenCalled();
    expect(await screen.findByText("Precisa de internet para assistir")).toBeTruthy();
    open.mockRestore();
  });
});
