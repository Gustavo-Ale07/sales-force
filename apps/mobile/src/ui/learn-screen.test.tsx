import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";
import { fakeLearn, lesson, tracksOf } from "../data/learn-test-doubles";
import { LearnScreen } from "./learn-screen";
import { openInPhonePlayer } from "./learn-video";
import { renderWithModal } from "./test-modal-wrapper";

// An APK without expo-video: the downloaded file opens in the phone's player.
jest.mock("./learn-video", () => ({ inAppVideo: () => null, openInPhonePlayer: jest.fn(async () => undefined) }));

const youtube = { ...lesson("y1", "x", ""), video: null, videoId: "abcdefghijk" };
const props = { onBack: () => undefined, onUnauthenticated: () => undefined };

async function prepared(tracks = tracksOf({ seller: [lesson("l1", "v1"), youtube] })) {
  const fake = fakeLearn(tracks);
  await fake.library.use({ id: "u1", role: "seller" });
  return fake;
}

describe("LearnScreen", () => {
  it("downloads on the tap, shows it, plays the file, marks and goes on to the YouTube lesson", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true as never);
    const { library, server } = await prepared();
    await renderWithModal(<LearnScreen learn={library} offline={false} {...props} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Baixar aulas" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Aula l1, baixada" }));
    await fireEvent.press(screen.getByRole("button", { name: "Assistir" }));
    expect(openInPhonePlayer).toHaveBeenCalledWith("file:///v1.mp4");
    expect(open).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText("Marcar como assistida"));
    await waitFor(() => expect(screen.getByText("Assistida")).toBeTruthy());
    expect(server.marked).toEqual([["l1", true]]);
    await fireEvent.press(screen.getByText("Próxima aula"));
    await fireEvent.press(screen.getByRole("button", { name: "Assistir" }));
    expect(open).toHaveBeenCalledWith("https://www.youtube.com/watch?v=abcdefghijk");
    open.mockRestore();
  });

  it("in airplane mode reads, plays and marks a downloaded lesson", async () => {
    const { library, server } = await prepared(tracksOf({ seller: [lesson("l1", "v1")] }));
    await library.sync();
    server.offline = true;
    await renderWithModal(<LearnScreen learn={library} offline {...props} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Aula l1, baixada" }));
    expect(screen.getByText("Login e senha.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Assistir" }));
    expect(openInPhonePlayer).toHaveBeenCalledWith("file:///v1.mp4");
    await fireEvent.press(screen.getByText("Marcar como assistida"));
    await waitFor(() => expect(screen.getByText("Assistida")).toBeTruthy());
    expect(server.marked).toEqual([]);
  });

  it("says it needs internet when offline with nothing on the phone", async () => {
    const { library } = await prepared();
    await renderWithModal(<LearnScreen learn={library} offline {...props} />);
    expect(screen.getByText("Precisa de internet para assistir")).toBeTruthy();
  });
});
