import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountSubject } from "./browserSessionId";
import { fetchSessionOwner } from "./sessionOwner";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({
  client: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(),
}));
vi.mock("./authServer", () => ({ getServerAdminClient: db.client }));

const row = { id: 17, auth_id: "oauth:google:example", role: "admin" };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_SECRET", "session-owner-test-only");
  for (const query of [db.client, db.from, db.select, db.eq]) query.mockReturnValue(db);
  db.maybeSingle.mockResolvedValue({ data: row, error: null });
});
afterEach(() => vi.unstubAllEnvs());

it("ログイン時の利用者番号で現在の本人行だけを確認する", async () => {
  const user = { id: accountSubject(row.auth_id, row.id), appUserId: row.id };
  await expect(fetchSessionOwner(user)).resolves.toEqual(row);
  expect(db.from).toHaveBeenCalledWith("users");
  expect(db.select).toHaveBeenCalledWith("id,auth_id,role");
  expect(db.eq.mock.calls).toEqual([["id", row.id]]);
});

it.each([undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])("利用者番号 %s は照会前に拒否する", async appUserId => {
  await expect(fetchSessionOwner({ id: accountSubject(row.auth_id, row.id), appUserId })).rejects.toMatchObject({ status: 401 });
  expect(db.client).not.toHaveBeenCalled();
});

it("削除済みの本人行を認証元の同じ新規行で補わない", async () => {
  db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(fetchSessionOwner({ id: accountSubject(row.auth_id, row.id), appUserId: row.id })).resolves.toBeNull();
  expect(db.maybeSingle).toHaveBeenCalledOnce();
});

it.each([
  { ...row, id: 18 },
  { ...row, auth_id: "oauth:google:someone-else" },
  { ...row, auth_id: null },
])("番号または認証元が異なる管理者行を返さない %#", async data => {
  db.maybeSingle.mockResolvedValue({ data, error: null });
  await expect(fetchSessionOwner({ id: accountSubject(row.auth_id, row.id), appUserId: row.id })).rejects.toMatchObject({ status: 503 });
});

it("再登録前の照合値と新しい番号を組み合わせても拒否する", async () => {
  const stale = accountSubject(row.auth_id, row.id - 1);
  await expect(fetchSessionOwner({ id: stale, appUserId: row.id })).rejects.toMatchObject({ status: 503 });
});

it("接続不能やDBエラーを削除済みと混同しない", async () => {
  const user = { id: accountSubject(row.auth_id, row.id), appUserId: row.id };
  db.client.mockReturnValueOnce(null);
  await expect(fetchSessionOwner(user)).rejects.toMatchObject({ status: 503 });
  db.maybeSingle.mockResolvedValue({ data: row, error: { message: "private error" } });
  await expect(fetchSessionOwner(user)).rejects.toMatchObject({ status: 503 });
});
