use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::time::Instant;

use rstar::{RTree, RTreeObject, AABB};
use serde::{Deserialize, Serialize};

use crate::geom::{
    circumscribed_circle_poly, compute_bbox, compute_edge_bboxes, poly_within_dist, polygon_area,
    rotate_and_normalize, BBox, GeomScratch,
};

pub const DEFAULT_ANGLES: [f64; 8] = [0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0];
pub const DEFAULT_GAP: f64 = 1.003;
pub const DEFAULT_CHECK_GAP: f64 = 1.001;
pub const DEFAULT_TIME_LIMIT: f64 = 110.0;
pub const DEFAULT_SAFETY_MARGIN: f64 = 5.0;
pub const DEFAULT_LATE_REDUCE_RATIO: f64 = 0.25;
pub const NHO_MAX: f64 = 50.0;

fn default_l() -> f64 {
    6000.0
}

fn default_w() -> f64 {
    1500.0
}

#[derive(Clone, Debug, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
pub enum PieceId {
    Str(String),
    Int(i64),
    UInt(u64),
}

#[derive(Debug, Deserialize)]
pub struct PieceInput {
    pub id: PieceId,
    pub quantity: usize,
    pub vertices: Option<Vec<[f64; 2]>>,
    pub radius: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct InputData {
    #[serde(rename = "L", default = "default_l")]
    pub l: f64,
    #[serde(rename = "W", default = "default_w")]
    pub w: f64,
    pub pieces: Vec<PieceInput>,
}

#[derive(Debug, Serialize)]
pub struct PlacementOutput {
    pub set_id: usize,
    pub piece_id: PieceId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vertices: Option<Vec<[f64; 2]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub center: Option<[f64; 2]>,
}

#[derive(Debug, Serialize)]
pub struct OutputData {
    pub placements: Vec<PlacementOutput>,
}

pub struct PackConfig {
    pub time_limit: f64,
    pub safety_margin: f64,
    pub gap: f64,
    pub check_gap: f64,
    pub late_reduce: bool,
    pub late_reduce_ratio: f64,
}

impl Default for PackConfig {
    fn default() -> Self {
        Self {
            time_limit: DEFAULT_TIME_LIMIT,
            safety_margin: DEFAULT_SAFETY_MARGIN,
            gap: DEFAULT_GAP,
            check_gap: DEFAULT_CHECK_GAP,
            late_reduce: true,
            late_reduce_ratio: DEFAULT_LATE_REDUCE_RATIO,
        }
    }
}

pub struct PackResult {
    pub output: OutputData,
    pub sets: usize,
    pub timed_out: bool,
}

#[derive(Clone, Copy, Debug)]
struct Pt(f64, f64);

impl Pt {
    #[inline]
    fn new(x: f64, y: f64) -> Self {
        let nx = if x == 0.0 { 0.0 } else { x };
        let ny = if y == 0.0 { 0.0 } else { y };
        Self(nx, ny)
    }
}

impl PartialEq for Pt {
    fn eq(&self, other: &Self) -> bool {
        self.0.to_bits() == other.0.to_bits() && self.1.to_bits() == other.1.to_bits()
    }
}

impl Eq for Pt {}

impl Hash for Pt {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.0.to_bits().hash(state);
        self.1.to_bits().hash(state);
    }
}

impl Ord for Pt {
    fn cmp(&self, other: &Self) -> Ordering {
        self.0
            .total_cmp(&other.0)
            .then_with(|| self.1.total_cmp(&other.1))
    }
}

impl PartialOrd for Pt {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Clone)]
struct Variant {
    pts: Vec<[f64; 2]>,
    w: f64,
    h: f64,
}

struct PieceType {
    id: PieceId,
    variants: Vec<Variant>,
    radius: Option<f64>,
}

struct MauItem {
    type_idx: usize,
    area: f64,
}

struct PlacedPiece {
    pts: Vec<[f64; 2]>,
    bbox: BBox,
    edge_bboxes: Vec<BBox>,
}

struct PlacedEntry {
    idx: usize,
    aabb: AABB<[f64; 2]>,
}

impl RTreeObject for PlacedEntry {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        self.aabb
    }
}

struct HetGio;

struct SpatialChecker {
    l: f64,
    w: f64,
    check_gap: f64,
    check_gap_sq: f64,
    han: f64,
    t_start: Instant,
    da_dat: Vec<PlacedPiece>,
    tree: RTree<PlacedEntry>,
    scratch: GeomScratch,
}

impl SpatialChecker {
    #[inline]
    fn hop_le(&mut self, goc_pts: &[[f64; 2]], nx: f64, ny: f64, vw: f64, vh: f64) -> bool {
        if nx < 0.0 || ny < 0.0 || nx + vw > self.l || ny + vh > self.w {
            return false;
        }
        if self.da_dat.is_empty() {
            return true;
        }
        let env = AABB::from_corners(
            [nx - self.check_gap, ny - self.check_gap],
            [nx + vw + self.check_gap, ny + vh + self.check_gap],
        );
        for entry in self.tree.locate_in_envelope_intersecting(&env) {
            let p = &self.da_dat[entry.idx];
            if poly_within_dist(
                goc_pts,
                nx,
                ny,
                vw,
                vh,
                &p.pts,
                &p.bbox,
                &p.edge_bboxes,
                self.check_gap,
                self.check_gap_sq,
                &mut self.scratch,
            ) {
                return false;
            }
        }
        true
    }

    fn truot(
        &mut self,
        goc_pts: &[[f64; 2]],
        mut x: f64,
        mut y: f64,
        vw: f64,
        vh: f64,
    ) -> Result<(f64, f64), HetGio> {
        let mut di = true;
        while di {
            if self.t_start.elapsed().as_secs_f64() > self.han {
                return Err(HetGio);
            }
            di = false;
            for &(dx, dy) in &[(-1.0_f64, 0.0_f64), (0.0_f64, -1.0_f64)] {
                let mut buoc = 128.0_f64;
                while buoc >= 0.05 {
                    let nx = x + dx * buoc;
                    let ny = y + dy * buoc;
                    if self.hop_le(goc_pts, nx, ny, vw, vh) {
                        x = nx;
                        y = ny;
                        di = true;
                    } else {
                        buoc *= 0.5;
                    }
                }
            }
        }
        Ok((x, y))
    }

    fn place_piece(&mut self, pts: Vec<[f64; 2]>) -> BBox {
        let bbox = compute_bbox(&pts);
        let edge_bboxes = compute_edge_bboxes(&pts);
        let idx = self.da_dat.len();
        self.da_dat.push(PlacedPiece {
            pts,
            bbox,
            edge_bboxes,
        });
        self.tree.insert(PlacedEntry {
            idx,
            aabb: AABB::from_corners([bbox[0], bbox[1]], [bbox[2], bbox[3]]),
        });
        bbox
    }
}

fn build_variants(p: &PieceInput, l: f64, w_fabric: f64) -> Vec<Variant> {
    if let Some(r) = p.radius {
        let pts = circumscribed_circle_poly(r, 128);
        return vec![Variant {
            pts,
            w: 2.0 * r,
            h: 2.0 * r,
        }];
    }
    let Some(verts) = p.vertices.as_ref() else {
        return Vec::new();
    };
    let mut ra = Vec::new();
    for &deg in &DEFAULT_ANGLES {
        let (pts, vw, vh) = rotate_and_normalize(verts, deg);
        if vw > l || vh > w_fabric {
            continue;
        }
        ra.push(Variant {
            pts,
            w: vw,
            h: vh,
        });
    }
    ra
}

fn hop_bao_nho(variants: &[Variant]) -> Option<(usize, f64, f64)> {
    if variants.is_empty() {
        return None;
    }
    let mut best_k = 0usize;
    let mut best_area = variants[0].w * variants[0].h;
    for (k, v) in variants.iter().enumerate().skip(1) {
        let a = v.w * v.h;
        if a < best_area {
            best_area = a;
            best_k = k;
        }
    }
    let v = &variants[best_k];
    if v.w.max(v.h) <= NHO_MAX {
        Some((best_k, v.w, v.h))
    } else {
        None
    }
}

fn xep_luoi(
    mau: &[MauItem],
    types: &[PieceType],
    l: f64,
    w_fabric: f64,
    gap: f64,
    han: f64,
    t_start: Instant,
) -> PackResult {
    struct GridItem<'a> {
        id: &'a PieceId,
        w: f64,
        h: f64,
        pts: Option<&'a [[f64; 2]]>,
        radius: Option<f64>,
    }

    let mut muc = Vec::with_capacity(mau.len());
    for m in mau {
        let pt = &types[m.type_idx];
        let (k, vw, vh) = hop_bao_nho(&pt.variants).expect("checked small pieces");
        let pts = if pt.radius.is_some() {
            None
        } else {
            Some(pt.variants[k].pts.as_slice())
        };
        muc.push(GridItem {
            id: &pt.id,
            w: vw,
            h: vh,
            pts,
            radius: pt.radius,
        });
    }
    muc.sort_by(|a, b| b.w.total_cmp(&a.w));

    let mut ket_qua = Vec::new();
    let mut x0 = 0.0_f64;
    let mut y = 0.0_f64;
    let mut cot = 0.0_f64;
    let mut so_bo = 0usize;

    while t_start.elapsed().as_secs_f64() <= han {
        let mut tx = x0;
        let mut ty = y;
        let mut tc = cot;
        let mut tam = Vec::with_capacity(muc.len());
        let mut du_cho = true;

        for item in &muc {
            if ty + item.h > w_fabric {
                tx = tx + tc + gap;
                ty = 0.0;
                tc = 0.0;
            }
            if tx + item.w > l || item.h > w_fabric {
                du_cho = false;
                break;
            }
            if let Some(r) = item.radius {
                tam.push(PlacementOutput {
                    set_id: so_bo + 1,
                    piece_id: item.id.clone(),
                    vertices: None,
                    center: Some([tx + r, ty + r]),
                });
            } else if let Some(pts) = item.pts {
                let shifted = pts.iter().map(|&[px, py]| [tx + px, ty + py]).collect();
                tam.push(PlacementOutput {
                    set_id: so_bo + 1,
                    piece_id: item.id.clone(),
                    vertices: Some(shifted),
                    center: None,
                });
            }
            ty += item.h + gap;
            if item.w > tc {
                tc = item.w;
            }
        }

        if !du_cho {
            break;
        }
        x0 = tx;
        y = ty;
        cot = tc;
        so_bo += 1;
        ket_qua.extend(tam);
    }

    PackResult {
        output: OutputData {
            placements: ket_qua,
        },
        sets: so_bo,
        timed_out: false,
    }
}

#[inline]
fn insort_pt(vec: &mut Vec<Pt>, pt: Pt) {
    if let Err(pos) = vec.binary_search(&pt) {
        vec.insert(pos, pt);
    }
}

fn them_neo(
    bbox: BBox,
    gap: f64,
    neo_sorted: &mut Vec<Pt>,
    neo_set: &mut HashSet<Pt>,
    vivos: &mut HashMap<(PieceId, usize), Vec<Pt>>,
) {
    let [a, b, c_x, d] = bbox;
    let candidates = [
        Pt::new(c_x + gap, b),
        Pt::new(a, d + gap),
        Pt::new(c_x + gap, 0.0),
        Pt::new(0.0, d + gap),
        Pt::new(c_x + gap, d + gap),
        Pt::new(c_x + gap, (b + d) * 0.5),
        Pt::new((a + c_x) * 0.5, d + gap),
    ];
    for pt in candidates {
        if neo_set.insert(pt) {
            insort_pt(neo_sorted, pt);
            for lst in vivos.values_mut() {
                insort_pt(lst, pt);
            }
        }
    }
}

pub fn pack_data(data: &InputData, cfg: &PackConfig, t_start: Instant) -> PackResult {
    let l = data.l;
    let w_fabric = data.w;
    let han = cfg.time_limit - cfg.safety_margin;
    let moc_giam = han * (1.0 - cfg.late_reduce_ratio);

    let mut types = Vec::with_capacity(data.pieces.len());
    let mut mau = Vec::new();
    for (type_idx, p) in data.pieces.iter().enumerate() {
        let variants = build_variants(p, l, w_fabric);
        let area = if variants.is_empty() {
            0.0
        } else {
            polygon_area(&variants[0].pts)
        };
        types.push(PieceType {
            id: p.id.clone(),
            variants,
            radius: p.radius,
        });
        for _ in 0..p.quantity {
            mau.push(MauItem { type_idx, area });
        }
    }

    mau.sort_by(|a, b| b.area.total_cmp(&a.area));

    if !mau.is_empty()
        && mau
            .iter()
            .all(|m| hop_bao_nho(&types[m.type_idx].variants).is_some())
    {
        return xep_luoi(&mau, &types, l, w_fabric, cfg.gap, han, t_start);
    }

    let mut checker = SpatialChecker {
        l,
        w: w_fabric,
        check_gap: cfg.check_gap,
        check_gap_sq: cfg.check_gap * cfg.check_gap,
        han,
        t_start,
        da_dat: Vec::new(),
        tree: RTree::new(),
        scratch: GeomScratch::default(),
    };

    let origin = Pt::new(0.0, 0.0);
    let mut neo_sorted = vec![origin];
    let mut neo_set = HashSet::new();
    neo_set.insert(origin);
    let mut vivos: HashMap<(PieceId, usize), Vec<Pt>> = HashMap::new();

    let mut ket_qua = Vec::new();
    let mut so_bo = 0usize;
    let mut het_gio = false;

    while !het_gio {
        let mut tam = Vec::with_capacity(mau.len());
        let mut du_cho = true;

        for m in &mau {
            if t_start.elapsed().as_secs_f64() > han {
                het_gio = true;
                du_cho = false;
                break;
            }
            let pt = &types[m.type_idx];
            let giam = cfg.late_reduce
                && pt.variants.len() > 1
                && t_start.elapsed().as_secs_f64() > moc_giam;

            let mut tot: Option<((f64, f64), usize, f64, f64)> = None;
            let mut timed_out_inner = false;

            for (k, var) in pt.variants.iter().enumerate() {
                if giam && (k % 2 == 1) {
                    continue;
                }
                let lst = vivos
                    .entry((pt.id.clone(), k))
                    .or_insert_with(|| neo_sorted.clone());
                let n = lst.len();
                let mut i = 0usize;
                while i < n {
                    if t_start.elapsed().as_secs_f64() > han {
                        timed_out_inner = true;
                        break;
                    }
                    let Pt(ax, ay) = lst[i];
                    if ax + var.w > l
                        || ay + var.h > w_fabric
                        || !checker.hop_le(&var.pts, ax, ay, var.w, var.h)
                    {
                        i += 1;
                        continue;
                    }
                    match checker.truot(&var.pts, ax, ay, var.w, var.h) {
                        Ok((sx, sy)) => {
                            let score = (sx + var.w, sy);
                            let better = match tot {
                                None => true,
                                Some((best_score, _, _, _)) => {
                                    score.0 < best_score.0
                                        || (score.0 == best_score.0 && score.1 < best_score.1)
                                }
                            };
                            if better {
                                tot = Some((score, k, sx, sy));
                            }
                            break;
                        }
                        Err(HetGio) => {
                            timed_out_inner = true;
                            break;
                        }
                    }
                }
                if timed_out_inner {
                    break;
                }
                lst.drain(0..i);
            }

            if timed_out_inner {
                het_gio = true;
                du_cho = false;
                break;
            }

            let Some((_, best_k, px, py)) = tot else {
                du_cho = false;
                break;
            };

            let placed_pts: Vec<[f64; 2]> = pt.variants[best_k]
                .pts
                .iter()
                .map(|&[vx, vy]| [vx + px, vy + py])
                .collect();

            if let Some(r) = pt.radius {
                tam.push(PlacementOutput {
                    set_id: so_bo + 1,
                    piece_id: pt.id.clone(),
                    vertices: None,
                    center: Some([px + r, py + r]),
                });
            } else {
                tam.push(PlacementOutput {
                    set_id: so_bo + 1,
                    piece_id: pt.id.clone(),
                    vertices: Some(placed_pts.clone()),
                    center: None,
                });
            }

            let bbox = checker.place_piece(placed_pts);
            them_neo(bbox, cfg.gap, &mut neo_sorted, &mut neo_set, &mut vivos);
        }

        if !du_cho {
            // Unfinished set is discarded; loop stops immediately.
            break;
        }
        so_bo += 1;
        ket_qua.extend(tam);
    }

    PackResult {
        output: OutputData {
            placements: ket_qua,
        },
        sets: so_bo,
        timed_out: het_gio,
    }
}
