export interface PieceInput {
  id: string | number;
  quantity: number;
  vertices?: [number, number][];
  radius?: number;
}

export interface ProblemData {
  L?: number;
  W?: number;
  pieces: PieceInput[];
}

export interface Placement {
  set_id: number;
  piece_id: string | number;
  vertices?: [number, number][];
  center?: [number, number];
}

export interface LayoutOutput {
  placements: Placement[];
}

export type OrderingMode = "area_desc" | "max_dim_desc" | "bbox_area_desc";
export type AnchorMode = "2pt" | "4pt" | "6pt";

export interface PackConfig {
  angles?: number[];
  ordering?: OrderingMode;
  anchors?: AnchorMode;
  gap?: number;
  check_gap?: number;
  time_limit?: number;
  bien_an_toan?: number;
  giam_cuoi?: boolean;
  giam_cuoi_ty_le?: number;
  t_start_ms?: number;
}

export interface PackResult {
  layout: LayoutOutput;
  het_gio: boolean;
}
