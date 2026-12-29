import type { PagedResult } from "./paging";

export type City = {
  id: number;
  name: string;
  name_kana?: string | null;
  region?: string | null;
  image_thumb_path?: string | null;
  image_path?: string | null;
};

export type Genre = {
  id: number;
  name: string;
  image_thumb_path?: string | null;
  image_path?: string | null;
};

export type AdminCitySummary = Pick<City, "id" | "name">;

export type AdminGenreSummary = Pick<Genre, "id" | "name">;

export type Spot = {
  /** DB取得値には付かない、閲覧用フォールバックの識別。 */
  isSample?: boolean;
  id: number;
  name: string;
  description: string;
  city_id: number;
  genre_id: number;
  lat: number;
  lng: number;
  image_thumb_path?: string | null;
  image_path?: string | null;
  model_path?: string | null;
  reference_url?: string | null;
};

export type Stamp = {
  id: number;
  user_id: number;
  spot_id: number;
  created_at: string;
};

export type Favorite = {
  id: number;
  user_id: number;
  spot_id: number;
  created_at: string;
};

/** お気に入りとスポットスタンプの本人APIが画面へ返す項目。 */
export type SavedSpot = Pick<Favorite | Stamp, "spot_id">;

export type User = {
  id: number;
  auth_id: string | null;
  email: string | null;
  role: UserRole;
  display_name: string;
  created_at: string;
};

export type UserRole = "user" | "admin" | "super_admin";

export type Event = {
  id: number;
  title: string;
  location?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  city_id?: number | null;
};

export type CharacterRenderProfile = {
  scaleMultiplier?: number;
  rotation?: {
    x?: number;
    y?: number;
    z?: number;
  };
  positionOffset?: {
    x?: number;
    y?: number;
    z?: number;
  };
  forceDoubleSide?: boolean;
  disableFrustumCulling?: boolean;
  materialAlphaTest?: number;
  transparent?: boolean;
  depthWrite?: boolean;
  depthTest?: boolean;
  computeVertexNormals?: boolean;
};

export type Character = {
  id: string;
  name: string;
  region: string;
  description: string;
  model_path?: string | null;
  mtl_path?: string | null;
  thumbnail?: string | null;
  /** 紹介内容を確認できる自治体等の公開資料。モデル利用許諾とは別。 */
  source_url?: string;
  tags?: string[];
  renderProfile?: CharacterRenderProfile;
};

export type AdminDashboardSpotSummary = Pick<Spot, "id" | "name" | "city_id"> & {
  created_at?: string | null;
};

export type AdminDashboardEventSummary = Pick<Event, "id" | "title" | "city_id" | "start_date"> & {
  created_at?: string | null;
};

export type AdminDashboardStats = {
  totalUsers: number | null;
  totalSpots: number | null;
  totalEvents: number | null;
  totalAdmins: number | null;
  latestSpots: AdminDashboardSpotSummary[];
  latestEvents: AdminDashboardEventSummary[];
};

export type AdminUserSummary = Pick<User, "id" | "role">;

export type AdminSpotCreateInput = Omit<Spot, "id">;

export type AdminEventCreateInput = Omit<Event, "id">;

export type AdminSpotUpdateInput = Partial<AdminSpotCreateInput>;

export type AdminEventUpdateInput = Partial<AdminEventCreateInput>;

export type AdminListPage<T> = PagedResult<T>;

export type AdminSpotListItem = Spot & {
  city?: AdminCitySummary | null;
  genre?: AdminGenreSummary | null;
};

export type AdminEventListItem = Event & {
  city?: AdminCitySummary | null;
};

/** 公開スタンプ対象。サンプルは本人の進捗計算・保存に使用しない。 */
export type StampCatalog = { spots: Spot[]; cities: City[]; isSample: boolean };

/** 本人限定の市町村スタンプ。地点は同意時のみ約100m単位で保持する。 */
export interface MunicipalStamp {
  id: number;
  municipality_code: string;
  collected_on: string;
  approximate_lat: number | null;
  approximate_lng: number | null;
}
