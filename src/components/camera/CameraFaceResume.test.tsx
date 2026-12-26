import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createCameraFaceWorker } from "@/lib/cameraFaceWorker";
import { createCameraStream } from "@/lib/cameraStream";
import { CameraCapture } from "./CameraCapture";
import { acquireFaceMeshInstance, forgetFailedFaceMeshInstance } from "./faceMesh";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/cameraFaceWorker", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/cameraFaceWorker")>(),
  createCameraFaceWorker: vi.fn(),
}));
vi.mock("@/lib/cameraStream", () => ({
  createCameraStream: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
}));
vi.mock("@/lib/cameraModel", () => ({ loadCameraModel: () => new Promise(() => {}) }));
vi.mock("./cameraRendering", () => ({
  initializeCameraScene: ({ sceneRef }: { sceneRef: { current: object } }) => { sceneRef.current = {}; },
  disposeCameraScene: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("非表示中に失敗した推論を破棄し、復帰後は新しい共有検出器だけにフレームを送る", async () => {
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("MediaStream", class {});
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn() } });
  vi.stubGlobal("Worker", vi.fn());
  vi.stubGlobal("OffscreenCanvas", vi.fn());
  vi.stubGlobal("createImageBitmap", vi.fn());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  let failFrame!: (error: Error) => void;
  const pending = new Promise<void>((_, reject) => { failFrame = reject; });
  const old = { send: vi.fn(() => pending), close: vi.fn().mockResolvedValue(undefined), onResults: vi.fn() };
  const fresh = { send: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined), onResults: vi.fn() };
  vi.mocked(createCameraFaceWorker).mockResolvedValueOnce(old).mockResolvedValueOnce(fresh);
  render(<CameraCapture />);
  await waitFor(() => expect(old.onResults).toHaveBeenCalled());
  expect(await acquireFaceMeshInstance()).toBe(old);
  fireEvent.click(screen.getByRole("button", { name: "そばっち" }));
  const streams = vi.mocked(createCameraStream).mock.calls;
  const frame = streams[0][1].onFrame();
  expect(old.send).toHaveBeenCalledOnce();
  hidden.mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  await act(async () => {
    failFrame(new Error("Face worker timed out"));
    await frame;
  });
  expect(old.close).toHaveBeenCalledOnce();
  expect(createCameraFaceWorker).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() => expect(fresh.onResults).toHaveBeenCalled());
  expect(await acquireFaceMeshInstance()).toBe(fresh);
  expect(createCameraFaceWorker).toHaveBeenCalledTimes(2);
  await act(() => streams[1][1].onFrame());
  expect(fresh.send).toHaveBeenCalledOnce();
  expect(old.send).toHaveBeenCalledOnce();
  expect(fresh.close).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  forgetFailedFaceMeshInstance(fresh);
});
