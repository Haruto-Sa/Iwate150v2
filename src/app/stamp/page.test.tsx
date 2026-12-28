import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import StampPage from "./page";
import type { Spot, Stamp } from "@/lib/types";

const session = vi.fn();
const api = vi.hoisted(() => ({
  fetchStampCatalog: vi.fn(),
  fetchUserStamps: vi.fn(),
  createStamp: vi.fn(),
  fetchMunicipalStamps: vi.fn(),
  collectMunicipalStamp: vi.fn(),
  deleteMunicipalStamp: vi.fn(),
}));
vi.mock("@/components/auth/SessionProvider", () => ({
  useAuthSession: () => session(),
}));
vi.mock("@/lib/privateUserClient", () => api);
vi.mock("next/dynamic", () => ({
  default: () => () => <div aria-label="スタンプ地図" />,
}));
const spot: Spot = {
  id: 1,
  name: "盛岡城跡公園",
  description: "公園",
  city_id: 1,
  genre_id: 1,
  lat: 39.7,
  lng: 141.1,
};
const stamp: Stamp = {
  id: 1,
  spot_id: 1,
  user_id: 1,
  created_at: "2026-01-01",
};
const geo = vi.fn();

/**
 * テスト用の現在地を返す。
 * @param lat - 緯度
 * @param accuracy - 誤差
 * @returns 位置情報
 * @example position();
 */
function position(lat = 39.7, accuracy = 10): GeolocationPosition {
  return {
    coords: { latitude: lat, longitude: 141.1, accuracy },
    timestamp: Date.now(),
  } as GeolocationPosition;
}

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchMunicipalStamps.mockResolvedValue([]);
  session.mockReturnValue({ user: null, status: "unauthenticated" });
  api.fetchStampCatalog.mockResolvedValue({
    spots: [spot],
    cities: [
      { id: 1, name: "盛岡市" },
      { id: 2, name: "対象未登録の市町村" },
    ],
    isSample: false,
  });
  api.fetchUserStamps.mockResolvedValue([]);
  api.createStamp.mockResolvedValue(stamp);
  geo.mockImplementation((success: PositionCallback) => success(position()));
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: geo },
  });
});

describe("公開スタンプマップと本人収集", () => {
  it("サンプルIDが本人記録と一致しても進捗に使わず、収集・保存を止める", async () => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    api.fetchStampCatalog.mockResolvedValue({
      spots: [spot],
      cities: [{ id: 1, name: "盛岡市" }],
      isSample: true,
    });
    api.fetchUserStamps.mockResolvedValue([stamp]);
    render(<StampPage />);
    expect(await screen.findByText(/サンプル表示中/)).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "位置情報を取得" }),
    );
    expect(
      await screen.findByRole("button", {
        name: `${spot.name}のスタンプを収集`,
      }),
    ).toBeDisabled();
    expect(screen.queryByText("1 / 1スポット取得")).toBeNull();
    await userEvent.click(screen.getByText("盛岡市", { selector: "summary span" }));
    expect(screen.queryAllByRole("link", { name: spot.name })).toHaveLength(0);
    expect(screen.getAllByText(spot.name)).toHaveLength(2);
    expect(api.createStamp).not.toHaveBeenCalled();
  });

  it("未ログインでも対象を閲覧でき、現在地取得だけでは記録もサンプルも保存しない", async () => {
    const user = userEvent.setup();
    render(<StampPage />);
    expect(
      await screen.findByRole("heading", { name: "岩手のスタンプマップ" }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "ログインしてスタンプを集める" }),
    ).toHaveAttribute("href", "/login?next=%2Fstamps");
    expect(geo).not.toHaveBeenCalled();
    await user.click(screen.getByText("盛岡市", { selector: "summary span" }));
    expect(screen.getByRole("link", { name: spot.name })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "位置情報を取得" }));
    expect(
      await screen.findByRole("link", { name: "ログインして収集" }),
    ).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(api.fetchUserStamps).not.toHaveBeenCalled();
    expect(api.createStamp).not.toHaveBeenCalled();
  });

  it("本人取得が失敗しても公開対象を表示し、0件と誤認させず再取得できる", async () => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    api.fetchUserStamps.mockRejectedValueOnce(new Error("503"));
    render(<StampPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("進捗は未確認");
    expect(
      screen.getByRole("heading", { name: "岩手のスタンプマップ" }),
    ).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "進捗をもう一度読み込む" }),
    );
    expect(await screen.findByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
  });

  it("収集時に現在地を再確認し、保存が確認された時だけ市町村の進捗を増やす", async () => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    render(<StampPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "位置情報を取得" }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: `${spot.name}のスタンプを収集`,
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "スタンプを獲得しました",
    );
    expect(geo).toHaveBeenCalledTimes(2);
    expect(api.createStamp).toHaveBeenCalledWith("A", 1);
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
    expect(screen.getByText("1 / 1スポット取得")).toBeVisible();
    expect(screen.getByText("対象未登録")).toBeVisible();
  });

  it.each([
    [40, 10, "200m以内"],
    [39.7, 500, "誤差が大きい"],
  ])(
    "現在地が変わった場合や精度不足では保存しない (%s, %s)",
    async (lat, accuracy, error) => {
      session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
      render(<StampPage />);
      await userEvent.click(
        await screen.findByRole("button", { name: "位置情報を取得" }),
      );
      geo.mockImplementation((success: PositionCallback) =>
        success(position(lat, accuracy)),
      );
      await userEvent.click(
        await screen.findByRole("button", {
          name: `${spot.name}のスタンプを収集`,
        }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(error);
      expect(api.createStamp).not.toHaveBeenCalled();
      expect(screen.getByRole("progressbar")).toHaveAttribute(
        "aria-valuenow",
        "0",
      );
    },
  );

  it("位置情報拒否を案内し、地図と対象一覧の閲覧を残す", async () => {
    geo.mockImplementation(
      (_success: PositionCallback, error: PositionErrorCallback) =>
        error({ code: 1 } as GeolocationPositionError),
    );
    render(<StampPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "位置情報を取得" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "地図と対象一覧はそのまま閲覧できます",
    );
    expect(screen.getByText("盛岡市", { selector: "summary span" })).toBeVisible();
    expect(api.createStamp).not.toHaveBeenCalled();
  });

  it("保存失敗は進捗に反映せず、再試行できる", async () => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    api.createStamp.mockRejectedValueOnce(new Error("保存できませんでした"));
    render(<StampPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "位置情報を取得" }),
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: `${spot.name}のスタンプを収集`,
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "保存できませんでした",
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    await userEvent.click(
      screen.getByRole("button", { name: `${spot.name}のスタンプを収集` }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "スタンプを獲得しました",
    );
  });

  it("A→B→A切替後の古い保存応答を反映せず、重複クリックも送らない", async () => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    let finish!: (record: Stamp) => void;
    api.createStamp.mockReturnValueOnce(
      new Promise<Stamp>((resolve) => {
        finish = resolve;
      }),
    );
    const { rerender } = render(<StampPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "位置情報を取得" }),
    );
    const button = await screen.findByRole("button", {
      name: `${spot.name}のスタンプを収集`,
    });
    await userEvent.dblClick(button);
    await waitFor(() => expect(api.createStamp).toHaveBeenCalledTimes(1));
    session.mockReturnValue({ user: { id: "B" }, status: "authenticated" });
    rerender(<StampPage />);
    await waitFor(() => expect(api.fetchUserStamps).toHaveBeenCalledWith("B"));
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    rerender(<StampPage />);
    await act(async () => finish(stamp));
    expect(await screen.findByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    expect(screen.queryByText(/スタンプを獲得しました/)).toBeNull();
    expect(screen.queryByText(/現在地の推定誤差/)).toBeNull();
  });

  it("遅い位置情報応答を切替後のアカウントへ表示しない", async () => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    let complete!: PositionCallback;
    geo.mockImplementation((success: PositionCallback) => {
      complete = success;
    });
    const { rerender } = render(<StampPage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "位置情報を取得" }),
    );
    session.mockReturnValue({ user: null, status: "unauthenticated" });
    rerender(<StampPage />);
    await act(async () => complete(position()));
    expect(screen.queryByText(/現在地の推定誤差/)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(api.createStamp).not.toHaveBeenCalled();
  });
});

describe("市町村スタンプの再読み込み", () => {
  const record = {
    id: 3, municipality_code: "03201", collected_on: "2026-12-27",
    approximate_lat: null, approximate_lng: null,
  };

  it.each(["押印", "削除", "初回通信失敗"])("初回の遅い応答で再取得後の記録を上書きしない（%s）", async mode => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    const user = userEvent.setup();
    const initial = Promise.withResolvers<typeof record[]>();
    const deleting = mode === "削除";
    api.fetchMunicipalStamps.mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce(deleting ? [record] : []);
    api.collectMunicipalStamp.mockResolvedValue(record);
    api.deleteMunicipalStamp.mockResolvedValue(undefined);
    render(<StampPage />);
    const reload = screen.getByRole("button", { name: "市町村の記録を再読み込み" });
    expect(reload).toBeEnabled();
    await user.click(reload);
    expect(api.fetchMunicipalStamps.mock.calls).toEqual([["A"], ["A"]]);
    const remove = "盛岡市のスタンプを削除";
    if (deleting) {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      try {
        await user.click(await screen.findByRole("button", { name: remove }));
        expect(api.deleteMunicipalStamp).toHaveBeenCalledWith("A", "03201");
      } finally {
        confirm.mockRestore();
      }
    } else {
      await user.click(await screen.findByRole("button", { name: "現在地の市町村スタンプを押す" }));
      expect(api.collectMunicipalStamp).toHaveBeenCalledOnce();
    }
    const progress = deleting ? "0 / 33市町村" : "1 / 33市町村";
    expect(await screen.findByText(progress)).toBeVisible();
    await act(async () => {
      if (mode === "初回通信失敗") initial.reject(new Error("unavailable"));
      else initial.resolve(deleting ? [record] : []);
    });
    expect(screen.queryByText("市町村の記録を確認できません。")).not.toBeInTheDocument();
    expect(screen.getByText(progress)).toBeVisible();
    expect(screen.queryAllByRole("button", { name: remove })).toHaveLength(deleting ? 0 : 1);
  });
});

it.each([1, 3])("市町村の測位拒否・タイムアウト（code=%i）では保存せず再試行できる", async code => {
  session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
  geo.mockImplementationOnce((_: PositionCallback, reject: PositionErrorCallback) => {
    reject({ code } as GeolocationPositionError);
  });
  api.collectMunicipalStamp.mockResolvedValueOnce({
    id: 1, municipality_code: "03201", collected_on: "2026-12-27",
    approximate_lat: null, approximate_lng: null,
  });
  render(<StampPage />);
  expect(await screen.findByText("0 / 33市町村")).toBeVisible();
  const consent = screen.getByRole("checkbox", { name: /今回の取得地点付近も残す/ });
  await userEvent.click(consent);
  expect(consent).toBeChecked();
  const collect = screen.getByRole("button", { name: "現在地の市町村スタンプを押す" });
  await userEvent.click(collect);
  expect(await screen.findByRole("alert")).toHaveTextContent("取得できませんでした");
  expect(consent).not.toBeChecked();
  expect(api.collectMunicipalStamp).not.toHaveBeenCalled();
  expect(screen.getByText("0 / 33市町村")).toBeVisible();
  await userEvent.click(collect);
  expect(await screen.findByText("1 / 33市町村")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(api.collectMunicipalStamp).toHaveBeenCalledExactlyOnceWith("A", expect.any(Object), false);
});

describe("市町村スタンプの測位結果の検証", () => {
  beforeEach(() => {
    session.mockReturnValue({ user: { id: "A" }, status: "authenticated" });
    api.collectMunicipalStamp.mockResolvedValue({
      id: 1, municipality_code: "03201", collected_on: "2026-12-28",
      approximate_lat: null, approximate_lng: null,
    });
  });

  it("測位が無応答なら15秒で再試行でき、前回の遅延成功による二重押印を防ぐ", async () => {
    const callbacks: PositionCallback[] = [];
    geo.mockImplementation((success: PositionCallback) => { callbacks.push(success); });
    render(<StampPage />);
    expect(await screen.findByText("0 / 33市町村")).toBeVisible();
    const collect = screen.getByRole("button", { name: "現在地の市町村スタンプを押す" });
    const consent = screen.getByRole("checkbox", { name: /今回の取得地点付近も残す/ });
    fireEvent.click(consent);
    vi.useFakeTimers();
    try {
      fireEvent.click(collect);
      await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
      expect(collect).toBeDisabled();
      expect(screen.queryByRole("alert")).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole("alert")).toHaveTextContent("時間内に現在地を取得できませんでした。もう一度お試しください。");
      expect(collect).toBeEnabled();
      expect(consent).not.toBeChecked();
      fireEvent.click(collect);
      expect(callbacks).toHaveLength(2);
      await act(async () => { callbacks[0](position(39.8)); });
      expect(api.collectMunicipalStamp).not.toHaveBeenCalled();
      expect(collect).toBeDisabled();
      expect(screen.getByText("0 / 33市町村")).toBeVisible();
      const fresh = position();
      await act(async () => { callbacks[1](fresh); });
      expect(api.collectMunicipalStamp).toHaveBeenCalledExactlyOnceWith("A", fresh, false);
      expect(screen.getByText("1 / 33市町村")).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it.each([
    { reason: "60秒超過", offset: -60_001 },
    { reason: "5秒超の未来", offset: 5_001 },
    { reason: "時刻がNaN", offset: NaN },
    { reason: "緯度がNaN", latitude: NaN },
    { reason: "経度が無限大", longitude: Infinity },
    { reason: "緯度が範囲外", latitude: 91 },
    { reason: "経度が範囲外", longitude: -181 },
    { reason: "精度がゼロ", accuracy: 0 },
    { reason: "精度が負", accuracy: -1 },
    { reason: "精度がNaN", accuracy: NaN },
    { reason: "精度が100m超", accuracy: 101 },
  ])("$reason の測位結果を送信せず操作を戻す", async ({ offset = 0, latitude = 39.7, longitude = 141.1, accuracy = 10 }) => {
    geo.mockImplementationOnce((success: PositionCallback) => {
      const sample = position();
      success({ ...sample, coords: { ...sample.coords, latitude, longitude, accuracy }, timestamp: sample.timestamp + offset });
    });
    render(<StampPage />);
    expect(await screen.findByText("0 / 33市町村")).toBeVisible();
    const collect = screen.getByRole("button", { name: "現在地の市町村スタンプを押す" });
    // 境界の1ミリ秒が検証中に経過しないよう、測位開始時だけ時計を固定する。
    vi.useFakeTimers({ toFake: ["Date"] });
    try { await act(async () => { fireEvent.click(collect); }); }
    finally { vi.useRealTimers(); }
    expect(geo).toHaveBeenCalledOnce();
    expect(api.collectMunicipalStamp).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByText("0 / 33市町村")).toBeVisible();
    expect(collect).toBeEnabled();
  });
});
