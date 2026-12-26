import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CameraFaceResults } from "@/lib/cameraFaceWorker";

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal("Worker", undefined);
});

afterEach(() => {
  vi.doUnmock("@mediapipe/face_mesh");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * 遅れて完了する処理をテストから再開する。
 * @returns 完了待ちと再開操作
 * @example const gate = deferred();
 */
function deferred() {
  let finish!: () => void;
  const promise = new Promise<void>((resolve) => { finish = resolve; });
  return { promise, finish };
}

/**
 * 停止した処理が20秒の期限で初めて失敗することを確認する。
 * @param operation - 待機中の操作
 * @returns 検証の完了
 * @example await expectTimeout(tracker.send({ image }));
 */
async function expectTimeout(operation: Promise<unknown>) {
  const failed = vi.fn();
  void operation.catch(failed);
  await vi.advanceTimersByTimeAsync(19_999);
  expect(failed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(failed).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
}

it.each(["import", "initialize", "send"])("非Workerの%s停止後は再取得でき、遅い結果は破棄する", async (phase) => {
  const gate = deferred();
  const started = deferred();
  const close = vi.fn();
  const results = vi.fn();
  const instances: object[] = [];
  vi.doMock("@mediapipe/face_mesh", async () => {
    if (phase === "import") {
      started.finish();
      await gate.promise;
    }
    return {
      FaceMesh: class {
        listener?: (results: CameraFaceResults) => void;
        /** 生成数を記録する。@example new FaceMesh(); */
        constructor() { instances.push(this); }
        /** 設定を受け流す。@returns なし @example mesh.setOptions(); */
        setOptions() {}
        /** @param listener - 結果通知先 @returns なし @example mesh.onResults(results); */
        onResults(listener: (results: CameraFaceResults) => void) { this.listener = listener; }
        /** @returns 初期化の完了 @example await mesh.initialize(); */
        async initialize() {
          if (phase === "initialize" && instances.length === 1) {
            started.finish();
            await gate.promise;
          }
        }
        /** @returns 最初の通知先への結果送信 @example await mesh.send(); */
        async send() {
          const listener = this.listener;
          if (phase === "send" && instances.length === 1) {
            started.finish();
            await gate.promise;
          }
          listener?.({ multiFaceLandmarks: [] });
        }
        /** @returns 解放記録の完了 @example await mesh.close(); */
        async close() { close(this); }
      },
    };
  });
  const { acquireFaceMeshInstance } = await import("./faceMesh");
  const first = acquireFaceMeshInstance();
  const image = document.createElement("video");
  const pending = phase === "send" ? first.then((tracker) => {
    tracker.onResults(results);
    return tracker.send({ image });
  }) : first;
  await started.promise;
  try {
    await expectTimeout(pending);
    if (phase !== "import") expect(close).toHaveBeenCalledExactlyOnceWith(instances[0]);
    const replacement = acquireFaceMeshInstance();
    gate.finish();
    const current = await replacement;
    await vi.advanceTimersByTimeAsync(0);
    expect(await acquireFaceMeshInstance()).toBe(current);
    expect(results).not.toHaveBeenCalled();
    expect(instances).toHaveLength(phase === "import" ? 1 : 2);
    current.onResults(results);
    await current.send({ image });
    expect(results).toHaveBeenCalledOnce();
  } finally {
    gate.finish();
  }
});
