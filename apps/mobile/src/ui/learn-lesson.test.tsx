import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { fakeLearn, lesson, tracksOf } from "../data/learn-test-doubles";
import { LearnScreen } from "./learn-screen";
import { renderWithModal } from "./test-modal-wrapper";

/** The player inside the app, as a fake `expo-video`: the test fires its events. */
const mockListeners = new Map<string, (event: unknown) => void>();
const mockPlay = jest.fn();
jest.mock("./learn-video", () => {
  const { View } = jest.requireActual("react-native");
  const { useState } = jest.requireActual("react");
  const video = {
    VideoView: View,
    useVideoPlayer: (_uri: string, setup: (player: unknown) => void) => {
      const [player] = useState(() => {
        const created = {
          play: () => mockPlay(),
          addListener: (name: string, listener: (event: unknown) => void) => {
            mockListeners.set(name, listener);
            return { remove: () => undefined };
          },
        };
        setup(created);
        return created;
      });
      return player;
    },
  };
  return { inAppVideo: () => video, openInPhonePlayer: jest.fn() };
});

const props = { offline: true, onBack: () => undefined, onUnauthenticated: () => undefined };
const end = () => act(async () => mockListeners.get("playToEnd")?.(undefined));
const second = () => act(async () => void jest.advanceTimersByTime(1000));

afterEach(() => jest.useRealTimers());

it("marks at the end of the video, counts down, plays the next one and ends the track at the summary", async () => {
  const { library, server } = fakeLearn(tracksOf({ seller: [lesson("l1", "v1"), lesson("l2", "v2")] }));
  await library.use({ id: "u1", role: "seller" });
  await library.sync();
  await library.download();
  server.offline = true;
  await renderWithModal(<LearnScreen learn={library} {...props} />);
  await fireEvent.press(await screen.findByRole("button", { name: "Aula l1, baixada" }));
  await waitFor(() => expect(mockListeners.has("playToEnd")).toBe(true));
  expect(mockPlay).not.toHaveBeenCalled();
  expect(screen.getByText("0 de 2")).toBeTruthy();

  jest.useFakeTimers();
  await end();
  expect(screen.getByText("Próxima aula em 3")).toBeTruthy();
  await fireEvent.press(screen.getByText("Cancelar"));
  await second();
  expect(screen.queryByText(/Próxima aula em/)).toBeNull();
  expect(screen.getByText("1 de 2")).toBeTruthy();

  await end();
  await second();
  expect(screen.getByText("Próxima aula em 2")).toBeTruthy();
  await second();
  await second();
  expect(mockPlay).toHaveBeenCalledTimes(1);

  await end();
  expect(screen.getByText("Trilha concluída")).toBeTruthy();
  await second();
  await second();
  await second();
  expect(screen.getByRole("button", { name: "Aula l2, assistida, baixada" })).toBeTruthy();
});
