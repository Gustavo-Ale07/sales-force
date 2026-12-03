import { act, renderHook, waitFor } from "@testing-library/react-native";
import { usePagedList } from "./use-paged-list";

const page = (items: string[], pageNumber = 1) => ({ items, total: items.length, page: pageNumber, pageSize: 25 });

describe("usePagedList quiet re-read (RT-1)", () => {
  it("keeps the rows (status stays ready) while the quiet read runs and swaps them when it ends; a failure changes nothing", async () => {
    let answer: Promise<ReturnType<typeof page>> | null = null;
    let data = ["a"];
    const load = jest.fn(async () => (answer ?? Promise.resolve(page(data))));
    const { result, rerender } = await renderHook(({ quiet }: { quiet: string }) => usePagedList<string>(load, "", () => undefined, undefined, quiet), { initialProps: { quiet: "1" } });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.items).toEqual(["a"]);

    let finish: (value: ReturnType<typeof page>) => void = () => undefined;
    answer = new Promise((resolve) => (finish = resolve));
    rerender({ quiet: "2" });
    expect(result.current.status).toBe("ready");
    expect(result.current.items).toEqual(["a"]);
    await act(async () => finish(page(["a", "b"])));
    await waitFor(() => expect(result.current.items).toEqual(["a", "b"]));
    expect(result.current.status).toBe("ready");

    data = ["x"];
    answer = Promise.reject(new Error("offline"));
    answer.catch(() => undefined);
    rerender({ quiet: "3" });
    await act(async () => undefined);
    expect(result.current.items).toEqual(["a", "b"]);
    expect(result.current.status).toBe("ready");
  });
});
