import { statSync } from "node:fs";
import { join } from "node:path";
import { characterModelCatalog } from "@/lib/characters";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CameraCapture } from "./CameraCapture";

const { sign, acquire, load, recreate, createStream, push } = vi.hoisted(() => ({
  recreate: vi.fn(),
  push: vi.fn(),
  createStream: vi.fn<typeof import("@/lib/cameraStream").createCameraStream>(() => ({ start: vi.fn(), stop: vi.fn() })),
  sign: vi.fn(() => new Promise(() => {})),
  acquire: vi.fn(async () => ({ onResults: vi.fn(), close: vi.fn().mockResolvedValue(undefined) })),
  load: vi.fn(() => new Promise(() => {})),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/storageSignedClient", () => ({ resolveClientStorageUrl: sign }));
vi.mock("@/lib/cameraStream", () => ({ createCameraStream: createStream, resolveActiveFacingMode: () => "user" }));
vi.mock("./faceMesh", async (importOriginal) => ({
  ...await importOriginal<typeof import("./faceMesh")>(),
  acquireFaceMeshInstance: acquire,
  recreateFaceMeshInstance: recreate,
}));
vi.mock("@/lib/cameraModel", () => ({ loadCameraModel: load }));
vi.mock("./cameraRendering", () => ({
  initializeCameraScene: ({ sceneRef }: { sceneRef: { current: object } }) => { sceneRef.current = {}; },
  disposeCameraScene: vi.fn(),
  drawCameraFrame: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  sessionStorage.clear();
});

it("署名サービスが応答しなくても顔検出を準備し、選択した同梱モデルだけを読み込む", async () => {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("MediaStream", class {});
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
  render(<CameraCapture />);
  await waitFor(() => expect(acquire).toHaveBeenCalledOnce());
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "そばっち" }));
  await waitFor(() => expect(load).toHaveBeenCalledOnce());
  expect(load).toHaveBeenCalledWith("sobacchi", "/models/wanko1.obj", "/models/wanko1.mtl", expect.any(AbortSignal));
  expect(sign).not.toHaveBeenCalled();
});

it("カメラ用のモデルと材質がすべて同梱されている", () => {
  for (const model of characterModelCatalog) {
    for (const path of [model.model_path, model.mtl_path]) {
      if (path) expect(statSync(join("public", path)).size).toBeGreaterThan(0);
    }
  }
});

it.each(["initialize", "send"])("%sのModule.argumentsエラーから復旧できなくても通常撮影に戻れる", async (phase) => {
  const failure = new Error("Module.arguments is unavailable");
  const send = vi.fn().mockRejectedValue(failure);
  const mesh = { onResults: vi.fn(), close: vi.fn(), send };
  if (phase === "initialize") acquire.mockRejectedValueOnce(failure);
  else acquire.mockResolvedValueOnce(mesh);
  recreate.mockRejectedValueOnce(new Error("recovery failed"));
  const track = Object.assign(new EventTarget(), { readyState: "live", muted: false, stop: vi.fn() });
  class Stream {
    /** @returns テスト用トラック @example stream.getTracks(); */
    getTracks() { return [track]; }
    /** @returns テスト用映像トラック @example stream.getVideoTracks(); */
    getVideoTracks() { return [track]; }
  }
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("MediaStream", Stream);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,YQ==");
  createStream.mockImplementationOnce((video) => {
    Object.defineProperties(video, {
      srcObject: { value: new Stream(), writable: true },
      readyState: { value: HTMLMediaElement.HAVE_CURRENT_DATA },
    });
    return { start: vi.fn(), stop: vi.fn() };
  });
  render(<CameraCapture />);
  await waitFor(() => expect(acquire).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "そばっち" }));
  const { onFrame } = createStream.mock.calls[0][1];
  if (phase === "send") await act(() => onFrame());
  expect(recreate).toHaveBeenCalledOnce();
  expect(screen.getByRole("alert")).toHaveTextContent("顔検出を開始できませんでした");
  expect(screen.getByRole("button", { name: "読み込み直す" })).toBeEnabled();
  await act(() => onFrame());
  expect(recreate).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(phase === "send" ? 1 : 0);
  fireEvent.click(screen.getByRole("button", { name: "キャラクターを外す" }));
  fireEvent.click(screen.getByRole("button", { name: "写真を撮る" }));
  expect(push).toHaveBeenCalledExactlyOnceWith("/camera/edit");
});

it("pagehideで映像を解放し、pageshowで撮影中だったカメラだけを一度再開する", async () => {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const stop = vi.fn();
  createStream.mockReturnValueOnce({ start: vi.fn(), stop });
  render(<CameraCapture />);
  await waitFor(() => expect(acquire).toHaveBeenCalledOnce());
  fireEvent(window, new Event("pagehide"));
  expect(stop).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "写真を撮る" })).toBeDisabled();
  fireEvent(window, new Event("pageshow"));
  await waitFor(() => expect(screen.getByRole("button", { name: "写真を撮る" })).toBeEnabled());
  fireEvent(window, new Event("pageshow"));
  expect(createStream).toHaveBeenCalledTimes(2);
});

it("非表示のタブで開いたときは映像を取得せず、表示時に一度だけ起動する", async () => {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const start = vi.fn();
  createStream.mockReturnValueOnce({ start, stop: vi.fn() });
  render(<CameraCapture />);
  fireEvent(window, new Event("pageshow"));
  expect(createStream).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
  expect(acquire).not.toHaveBeenCalled();

  hidden.mockReturnValue(false);
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(screen.getByRole("button", { name: "写真を撮る" })).toBeEnabled());
  fireEvent(window, new Event("pageshow"));
  fireEvent(document, new Event("visibilitychange"));
  expect(createStream).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(acquire).toHaveBeenCalledOnce();
});
