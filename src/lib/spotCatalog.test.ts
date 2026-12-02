import { afterEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => {
  const limit = vi.fn();
  const builder = { select: vi.fn(), not: vi.fn(), gte: vi.fn(), lte: vi.fn(), order: vi.fn(), limit };
  for (const key of ["select", "not", "gte", "lte", "order"] as const) builder[key].mockReturnValue(builder);
  return { builder, limit };
});
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ from: () => query.builder }) }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.resetModules(); });

describe("公開地図のスポット取得", () => {
  it.each(["error", "empty", "success"])("%sをサンプルと区別する", async (state) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-public-key");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const data = state === "success" ? [{ id: 123, name: "実スポット" }] : [];
    query.limit.mockResolvedValue({ data, error: state === "error" ? { message: "Unavailable" } : null });
    const { fetchSpotCatalog } = await import("./supabaseClient");
    const result = await fetchSpotCatalog();
    expect(result.isSample).toBe(state === "error");
    if (state === "error") expect(result.spots.length).toBeGreaterThan(0);
    else expect(result.spots).toEqual(data);
  });
});
