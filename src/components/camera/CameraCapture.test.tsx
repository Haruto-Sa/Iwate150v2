import { statSync } from "node:fs";
import { join } from "node:path";
import { characterModelCatalog } from "@/lib/characters";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CameraCapture } from "./CameraCapture";

const { sign, acquire, load } = vi.hoisted(() => ({
  sign: vi.fn(() => new Promise(() => {})),
  acquire: vi.fn(async () => ({ onResults: vi.fn() })),
  load: vi.fn(() => new Promise(() => {})),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/lib/storageSignedClient", () => ({ resolveClientStorageUrl: sign }));
vi.mock("@/lib/cameraStream", () => ({ createCameraStream: () => ({ start: vi.fn(), stop: vi.fn() }) }));
vi.mock("./faceMesh", () => ({ acquireFaceMeshInstance: acquire }));
vi.mock("@/lib/cameraModel", () => ({ loadCameraModel: load }));
vi.mock("./cameraRendering", () => ({
  initializeCameraScene: ({ sceneRef }: { sceneRef: { current: object } }) => { sceneRef.current = {}; },
  disposeCameraScene: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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
