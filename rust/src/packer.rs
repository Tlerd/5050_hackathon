use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use rstar::{RTree, RTreeObject, AABB};
use serde::{Deserialize, Serialize};

use crate::geom::{
    circumscribed_circle_poly, compute_bbox, compute_edge_bboxes, norm_deg, piece_special_angles,
    poly_within_dist, polygon_area, polygon_perimeter, convex_hull, rotate_and_normalize, BBox,
    GeomScratch,
};

#[allow(dead_code)]
pub const DEFAULT_ANGLES: [f64; 8] = [0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0];
pub const DEFAULT_GAP: f64 = 1.003;
pub const DEFAULT_CHECK_GAP: f64 = 1.001;
pub const DEFAULT_TIME_LIMIT: f64 = 85.0;
pub const DEFAULT_SAFETY_MARGIN: f64 = 3.0;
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

#[derive(Clone, Debug, Serialize)]
pub struct PlacementOutput {
    pub set_id: usize,
    pub piece_id: PieceId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vertices: Option<Vec<[f64; 2]>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub center: Option<[f64; 2]>,
}

#[derive(Clone, Debug, Serialize)]
pub struct OutputData {
    pub placements: Vec<PlacementOutput>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunMode {
    Default,
    Deep,
}

impl Default for RunMode {
    fn default() -> Self {
        Self::Deep
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderingKind {
    AreaDesc,
    MaxDimDesc,
    BboxAreaDesc,
    PerimeterDesc,
    WidthDesc,
    HeightDesc,
    ConcavityDesc,
    SolidityAsc,
    RandomShuffle,
    PerturbedArea,
}

impl Default for OrderingKind {
    fn default() -> Self {
        Self::AreaDesc
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnchorKind {
    Pt4,
    Pt6,
    Pt8,
    Pt10,
}

impl Default for AnchorKind {
    fn default() -> Self {
        Self::Pt6
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaceScoreKind {
    RightX,
    RightXPlusY,
    LeftX,
    CenterX,
    GlobalMaxX,
}

impl Default for PlaceScoreKind {
    fn default() -> Self {
        Self::RightX
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct AttemptConfig {
    pub name: String,
    pub angles_count: usize,
    pub use_mbr: bool,
    pub use_le: bool,
    pub dedup_variants: bool,
    pub ordering: OrderingKind,
    pub order_jitter: f64,
    pub anchors: AnchorKind,
    pub gap: f64,
    pub check_gap: f64,
    pub slide_min_step: f64,
    pub k_cand: usize,
    pub place_score: PlaceScoreKind,
    pub score_wy: f64,
    pub batch_sets: usize,
    pub slide_down_first: bool,
    pub late_reduce: bool,
    pub seed_offset: u64,
}

impl Default for AttemptConfig {
    fn default() -> Self {
        Self {
            name: "default".to_string(),
            angles_count: 8,
            use_mbr: false,
            use_le: false,
            dedup_variants: false,
            ordering: OrderingKind::AreaDesc,
            order_jitter: 0.0,
            anchors: AnchorKind::Pt6,
            gap: DEFAULT_GAP,
            check_gap: DEFAULT_CHECK_GAP,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            score_wy: 0.0,
            batch_sets: 1,
            slide_down_first: false,
            late_reduce: true,
            seed_offset: 0,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct SearchConfig {
    pub mode: RunMode,
    pub time_limit: f64,
    pub safety_margin: f64,
    pub threads: usize,
    pub seed: u64,
    pub tail_budget_ratio: f64,
    pub enable_tail_squeeze: bool,
    pub tail_angles: usize,
    pub tail_use_mbr: bool,
    pub tail_use_le: bool,
    pub tail_anchors: AnchorKind,
    pub tail_gap: f64,
    pub tail_check_gap: f64,
    pub tail_slide_min_step: f64,
    pub tail_k_cand: usize,
    pub tail_repack_depths: Vec<usize>,
    pub max_top_states: usize,
    pub random_restart_angles: usize,
    pub random_restart_use_mbr: bool,
    pub random_restart_use_le: bool,
    pub random_restart_anchors: AnchorKind,
    pub random_restart_gap: f64,
    pub random_restart_check_gap: f64,
    pub random_restart_slide_min_step: f64,
    pub random_restart_k_cand: usize,
    pub random_restart_jitter: f64,
    pub random_restart_batch2_every: usize,
    pub max_full_attempts: Option<usize>,
    pub portfolio: Vec<AttemptConfig>,
}

impl Default for SearchConfig {
    fn default() -> Self {
        Self {
            mode: RunMode::Deep,
            time_limit: DEFAULT_TIME_LIMIT,
            safety_margin: DEFAULT_SAFETY_MARGIN,
            threads: 1,
            seed: 42,
            tail_budget_ratio: 0.25,
            enable_tail_squeeze: true,
            tail_angles: 24,
            tail_use_mbr: true,
            tail_use_le: true,
            tail_anchors: AnchorKind::Pt6,
            tail_gap: 1.0012,
            tail_check_gap: 1.0004,
            tail_slide_min_step: 0.02,
            tail_k_cand: 3,
            tail_repack_depths: vec![0, 1, 2],
            max_top_states: 3,
            random_restart_angles: 16,
            random_restart_use_mbr: true,
            random_restart_use_le: false,
            random_restart_anchors: AnchorKind::Pt6,
            random_restart_gap: 1.0015,
            random_restart_check_gap: 1.0005,
            random_restart_slide_min_step: 0.05,
            random_restart_k_cand: 2,
            random_restart_jitter: 0.25,
            random_restart_batch2_every: 5,
            max_full_attempts: None,
            portfolio: default_portfolio(),
        }
    }
}

pub fn default_portfolio() -> Vec<AttemptConfig> {
    vec![
        // 1. MBR + LE with 16 angles, tighter gap
        AttemptConfig {
            name: "a16_mbr_area_6pt_tight".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: true,
            dedup_variants: true,
            ordering: OrderingKind::AreaDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            late_reduce: false,
            ..Default::default()
        },
        // 2. 16 angles + MBR, k_cand=2, GlobalMaxX scoring
        AttemptConfig {
            name: "a16_mbr_area_gmax_k2".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::AreaDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 2,
            place_score: PlaceScoreKind::GlobalMaxX,
            late_reduce: false,
            ..Default::default()
        },
        // 3. MaxDimDesc with 16+MBR
        AttemptConfig {
            name: "a16_mbr_maxdim_6pt".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::MaxDimDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            late_reduce: false,
            ..Default::default()
        },
        // 4. BboxAreaDesc with 16+MBR
        AttemptConfig {
            name: "a16_mbr_bbox_6pt".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::BboxAreaDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            late_reduce: false,
            ..Default::default()
        },
        // 5. ConcavityDesc with 16+MBR + 8pt anchors
        AttemptConfig {
            name: "a16_mbr_concav_8pt".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::ConcavityDesc,
            anchors: AnchorKind::Pt8,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            late_reduce: false,
            ..Default::default()
        },
        // 6. 24 angles + MBR, RightXPlusY
        AttemptConfig {
            name: "a24_mbr_area_xy".to_string(),
            angles_count: 24,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::AreaDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0012,
            check_gap: 1.0004,
            slide_min_step: 0.03,
            k_cand: 1,
            place_score: PlaceScoreKind::RightXPlusY,
            score_wy: 0.15,
            late_reduce: false,
            ..Default::default()
        },
        // 7. Batch 2 sets together (interleaving large pieces of 2 sets)
        AttemptConfig {
            name: "a16_mbr_batch2_area".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::AreaDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            batch_sets: 2,
            late_reduce: false,
            ..Default::default()
        },
        // 8. PerimeterDesc + LeftX + k_cand=2
        AttemptConfig {
            name: "a16_mbr_perim_leftx_k2".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: true,
            dedup_variants: true,
            ordering: OrderingKind::PerimeterDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 2,
            place_score: PlaceScoreKind::LeftX,
            late_reduce: false,
            ..Default::default()
        },
        // 9. SolidityAsc + 8pt anchors
        AttemptConfig {
            name: "a16_mbr_solidity_8pt".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::SolidityAsc,
            anchors: AnchorKind::Pt8,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            late_reduce: false,
            ..Default::default()
        },
        // 10. 36 angles + MBR, AreaDesc
        AttemptConfig {
            name: "a36_mbr_area_6pt".to_string(),
            angles_count: 36,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::AreaDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0012,
            check_gap: 1.0004,
            slide_min_step: 0.05,
            k_cand: 1,
            place_score: PlaceScoreKind::RightX,
            late_reduce: false,
            ..Default::default()
        },
        // 11. HeightDesc + 10pt anchors + GlobalMaxX
        AttemptConfig {
            name: "a16_mbr_height_10pt_gmax".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: false,
            dedup_variants: true,
            ordering: OrderingKind::HeightDesc,
            anchors: AnchorKind::Pt10,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 2,
            place_score: PlaceScoreKind::GlobalMaxX,
            late_reduce: false,
            ..Default::default()
        },
        // 12. WidthDesc + CenterX
        AttemptConfig {
            name: "a16_mbr_width_cx".to_string(),
            angles_count: 16,
            use_mbr: true,
            use_le: true,
            dedup_variants: true,
            ordering: OrderingKind::WidthDesc,
            anchors: AnchorKind::Pt6,
            gap: 1.0015,
            check_gap: 1.0005,
            slide_min_step: 0.05,
            k_cand: 2,
            place_score: PlaceScoreKind::CenterX,
            late_reduce: false,
            ..Default::default()
        },
    ]
}

pub struct PackResult {
    pub output: OutputData,
    pub sets: usize,
    pub used_len: f64,
    pub timed_out: bool,
    pub attempts_run: usize,
    pub tail_attempts_run: usize,
    pub best_attempt: String,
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

/// Deterministic SplitMix64 PRNG (no external crate dependency).
#[derive(Clone)]
struct Rng64(u64);

impl Rng64 {
    fn new(seed: u64) -> Self {
        Self(seed ^ 0x9E37_79B9_7F4A_7C15)
    }

    #[inline]
    fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    #[inline]
    fn next_f64(&mut self) -> f64 {
        // Uniform in [0, 1)
        ((self.next_u64() >> 11) as f64) * (1.0 / ((1u64 << 53) as f64))
    }

    fn shuffle<T>(&mut self, slice: &mut [T]) {
        for i in (1..slice.len()).rev() {
            let j = (self.next_u64() as usize) % (i + 1);
            slice.swap(i, j);
        }
    }
}

#[derive(Clone)]
struct Variant {
    pts: Vec<[f64; 2]>,
    w: f64,
    h: f64,
}

#[derive(Clone)]
struct PieceType {
    id: PieceId,
    variants: Vec<Variant>,
    radius: Option<f64>,
}

struct PieceMeta {
    id: PieceId,
    quantity: usize,
    radius: Option<f64>,
    orig_verts: Option<Vec<[f64; 2]>>,
    area: f64,
    perimeter: f64,
    solidity: f64,
    mbr_deg: f64,
    le_deg: f64,
    min_bbox_area: f64,
    min_max_dim: f64,
    min_w: f64,
    min_h: f64,
    concavity: f64,
}

#[derive(Clone)]
struct PlacedPiece {
    pts: Vec<[f64; 2]>,
    bbox: BBox,
    edge_bboxes: Vec<BBox>,
}

#[derive(Clone)]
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

#[derive(Clone)]
struct SpatialChecker {
    l: f64,
    w: f64,
    check_gap: f64,
    check_gap_sq: f64,
    da_dat: Vec<PlacedPiece>,
    tree: RTree<PlacedEntry>,
    used_len: f64,
}

impl SpatialChecker {
    fn new(l: f64, w: f64, check_gap: f64) -> Self {
        let clamped_gap = check_gap.max(1.0001);
        Self {
            l,
            w,
            check_gap: clamped_gap,
            check_gap_sq: clamped_gap * clamped_gap,
            da_dat: Vec::new(),
            tree: RTree::new(),
            used_len: 0.0,
        }
    }

    fn with_new_gap(&self, check_gap: f64) -> Self {
        let mut cloned = self.clone();
        let clamped_gap = check_gap.max(1.0001);
        cloned.check_gap = clamped_gap;
        cloned.check_gap_sq = clamped_gap * clamped_gap;
        cloned
    }

    #[inline]
    fn hop_le(
        &self,
        goc_pts: &[[f64; 2]],
        nx: f64,
        ny: f64,
        vw: f64,
        vh: f64,
        scratch: &mut GeomScratch,
    ) -> bool {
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
                scratch,
            ) {
                return false;
            }
        }
        true
    }

    fn rebuild_tree(&mut self) {
        let entries: Vec<PlacedEntry> = self
            .da_dat
            .iter()
            .enumerate()
            .map(|(idx, p)| PlacedEntry {
                idx,
                aabb: AABB::from_corners([p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]),
            })
            .collect();
        self.tree = RTree::bulk_load(entries);
    }

    fn truot(
        &self,
        goc_pts: &[[f64; 2]],
        mut x: f64,
        mut y: f64,
        vw: f64,
        vh: f64,
        min_step: f64,
        slide_down_first: bool,
        deadline: f64,
        t_start: Instant,
        scratch: &mut GeomScratch,
    ) -> Result<(f64, f64), HetGio> {
        let dirs: [(f64, f64); 2] = if slide_down_first {
            [(0.0, -1.0), (-1.0, 0.0)]
        } else {
            [(-1.0, 0.0), (0.0, -1.0)]
        };
        let mut di = true;
        while di {
            if t_start.elapsed().as_secs_f64() > deadline {
                return Err(HetGio);
            }
            di = false;
            for &(dx, dy) in &dirs {
                let mut buoc = 128.0_f64;
                while buoc >= min_step {
                    let nx = x + dx * buoc;
                    let ny = y + dy * buoc;
                    if self.hop_le(goc_pts, nx, ny, vw, vh, scratch) {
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
        if bbox[2] > self.used_len {
            self.used_len = bbox[2];
        }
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

#[inline]
fn insort_anchor(vec: &mut Vec<(Pt, usize)>, item: (Pt, usize)) {
    let pos = vec.partition_point(|&(p, _)| p < item.0);
    if pos < vec.len() && vec[pos].0 == item.0 {
        return;
    }
    vec.insert(pos, item);
}

fn anchor_candidates(bbox: BBox, gap: f64, kind: AnchorKind) -> Vec<Pt> {
    let [a, b, c_x, d] = bbox;
    let mut pts = Vec::with_capacity(11);
    pts.push(Pt::new(c_x + gap, b));
    pts.push(Pt::new(a, d + gap));
    pts.push(Pt::new(c_x + gap, 0.0));
    pts.push(Pt::new(0.0, d + gap));
    if matches!(kind, AnchorKind::Pt4) {
        return pts;
    }
    pts.push(Pt::new(c_x + gap, d + gap));
    pts.push(Pt::new(c_x + gap, (b + d) * 0.5));
    pts.push(Pt::new((a + c_x) * 0.5, d + gap));
    if matches!(kind, AnchorKind::Pt6) {
        return pts;
    }
    pts.push(Pt::new((a + c_x) * 0.5, 0.0));
    pts.push(Pt::new(0.0, (b + d) * 0.5));
    if matches!(kind, AnchorKind::Pt8) {
        return pts;
    }
    pts.push(Pt::new(c_x + gap, b + 0.25 * (d - b)));
    pts.push(Pt::new(c_x + gap, b + 0.75 * (d - b)));
    pts.push(Pt::new(a + 0.25 * (c_x - a), d + gap));
    pts.push(Pt::new(a + 0.75 * (c_x - a), d + gap));
    pts
}

#[derive(Clone)]
struct AnchorPool {
    neo_sorted: Vec<(Pt, usize)>,
    neo_set: HashSet<Pt>,
    next_id: usize,
    /// Flat per-(type_idx, variant_idx) dead bitsets indexed by `pt_id`.
    dead_bits: Vec<Vec<u64>>,
    max_variants: usize,
}

impl AnchorPool {
    fn new(num_types: usize, max_variants: usize) -> Self {
        let origin = Pt::new(0.0, 0.0);
        let mut neo_set = HashSet::new();
        neo_set.insert(origin);
        Self {
            neo_sorted: vec![(origin, 0)],
            neo_set,
            next_id: 1,
            dead_bits: vec![Vec::new(); num_types * max_variants],
            max_variants,
        }
    }

    fn rebuild_for_pieces(
        placed: &[PlacedPiece],
        gap: f64,
        kind: AnchorKind,
        num_types: usize,
        max_variants: usize,
    ) -> Self {
        let mut pool = Self::new(num_types, max_variants);
        for p in placed {
            pool.add_bbox(p.bbox, gap, kind);
        }
        pool
    }

    fn add_bbox(&mut self, bbox: BBox, gap: f64, kind: AnchorKind) {
        for pt in anchor_candidates(bbox, gap, kind) {
            if self.neo_set.insert(pt) {
                let id = self.next_id;
                self.next_id += 1;
                insort_anchor(&mut self.neo_sorted, (pt, id));
            }
        }
    }

    fn add_bbox_tracked(
        &mut self,
        bbox: BBox,
        gap: f64,
        kind: AnchorKind,
        added_pts: &mut Vec<Pt>,
    ) {
        for pt in anchor_candidates(bbox, gap, kind) {
            if self.neo_set.insert(pt) {
                let id = self.next_id;
                self.next_id += 1;
                insort_anchor(&mut self.neo_sorted, (pt, id));
                added_pts.push(pt);
            }
        }
    }

    #[inline]
    fn is_dead(&self, slot: usize, pt_id: usize) -> bool {
        let bits = &self.dead_bits[slot];
        let word = pt_id >> 6;
        word < bits.len() && ((bits[word] >> (pt_id & 63)) & 1) != 0
    }

    #[inline]
    fn mark_dead_tracked(&mut self, slot: usize, pt_id: usize, dead_undo: &mut Vec<(usize, usize)>) {
        let bits = &mut self.dead_bits[slot];
        let word = pt_id >> 6;
        if word >= bits.len() {
            bits.resize(word + 1, 0);
        }
        let mask = 1u64 << (pt_id & 63);
        if (bits[word] & mask) == 0 {
            bits[word] |= mask;
            dead_undo.push((slot, pt_id));
        }
    }

    fn rollback(&mut self, old_next_id: usize, added_pts: &[Pt], dead_undo: &[(usize, usize)]) {
        for &(slot, pt_id) in dead_undo {
            let word = pt_id >> 6;
            if word < self.dead_bits[slot].len() {
                self.dead_bits[slot][word] &= !(1u64 << (pt_id & 63));
            }
        }
        if !added_pts.is_empty() {
            for pt in added_pts {
                self.neo_set.remove(pt);
            }
            self.neo_sorted.retain(|&(_, id)| id < old_next_id);
        }
        self.next_id = old_next_id;
    }

    #[inline]
    fn slot(&self, type_idx: usize, var_idx: usize) -> usize {
        type_idx * self.max_variants + var_idx
    }
}

#[derive(Clone)]
struct PackState {
    checker: SpatialChecker,
    anchors: AnchorPool,
    placements: Vec<PlacementOutput>,
    sets: usize,
}

fn variants_match(a: &Variant, b: &Variant) -> bool {
    if (a.w - b.w).abs() > 1e-5 || (a.h - b.h).abs() > 1e-5 || a.pts.len() != b.pts.len() {
        return false;
    }
    for (pa, pb) in a.pts.iter().zip(&b.pts) {
        if (pa[0] - pb[0]).abs() > 1e-4 || (pa[1] - pb[1]).abs() > 1e-4 {
            return false;
        }
    }
    true
}

fn build_variants_for_meta(
    meta: &PieceMeta,
    l: f64,
    w_fabric: f64,
    angles_count: usize,
    use_mbr: bool,
    use_le: bool,
    dedup: bool,
) -> Vec<Variant> {
    if let Some(r) = meta.radius {
        let pts = circumscribed_circle_poly(r, 128);
        return vec![Variant {
            pts,
            w: 2.0 * r,
            h: 2.0 * r,
        }];
    }
    let Some(verts) = meta.orig_verts.as_ref() else {
        return Vec::new();
    };

    let n_ang = angles_count.max(1);
    let step = 360.0 / (n_ang as f64);
    let mut angles: Vec<f64> = (0..n_ang).map(|i| norm_deg((i as f64) * step)).collect();
    if use_mbr {
        for q in 0..4 {
            angles.push(norm_deg(meta.mbr_deg + 90.0 * (q as f64)));
        }
    }
    if use_le {
        for q in 0..4 {
            angles.push(norm_deg(meta.le_deg + 90.0 * (q as f64)));
        }
    }

    let mut ra: Vec<Variant> = Vec::with_capacity(angles.len());
    let mut seen_angles: Vec<f64> = Vec::with_capacity(angles.len());
    for deg in angles {
        if dedup && seen_angles.iter().any(|&a| (a - deg).abs() < 1e-4) {
            continue;
        }
        seen_angles.push(deg);
        let (pts, vw, vh) = rotate_and_normalize(verts, deg);
        if vw > l || vh > w_fabric {
            continue;
        }
        let var = Variant {
            pts,
            w: vw,
            h: vh,
        };
        if dedup && ra.iter().any(|v| variants_match(v, &var)) {
            continue;
        }
        ra.push(var);
    }
    ra
}

fn precompute_metas(data: &InputData) -> Vec<PieceMeta> {
    let mut metas = Vec::with_capacity(data.pieces.len());
    for p in &data.pieces {
        if let Some(r) = p.radius {
            let d = 2.0 * r;
            let area = std::f64::consts::PI * r * r;
            metas.push(PieceMeta {
                id: p.id.clone(),
                quantity: p.quantity,
                radius: Some(r),
                orig_verts: None,
                area,
                perimeter: 2.0 * std::f64::consts::PI * r,
                solidity: 1.0,
                mbr_deg: 0.0,
                le_deg: 0.0,
                min_bbox_area: d * d,
                min_max_dim: d,
                min_w: d,
                min_h: d,
                concavity: d * d - area,
            });
            continue;
        }
        let verts = p.vertices.as_deref().unwrap_or(&[]);
        let area = polygon_area(verts);
        let perimeter = polygon_perimeter(verts);
        let hull = convex_hull(verts);
        let hull_area = polygon_area(&hull).max(area).max(1e-9);
        let solidity = (area / hull_area).clamp(0.0, 1.0);
        let (mbr_deg, le_deg) = piece_special_angles(verts);

        let mut min_bbox_area = f64::INFINITY;
        let mut min_max_dim = f64::INFINITY;
        let mut min_w = f64::INFINITY;
        let mut min_h = f64::INFINITY;
        for q in 0..8 {
            let deg = (q as f64) * 45.0;
            let (_, vw, vh) = rotate_and_normalize(verts, deg);
            min_bbox_area = min_bbox_area.min(vw * vh);
            min_max_dim = min_max_dim.min(vw.max(vh));
            min_w = min_w.min(vw);
            min_h = min_h.min(vh);
        }
        let (_, mw, mh) = rotate_and_normalize(verts, mbr_deg);
        min_bbox_area = min_bbox_area.min(mw * mh);
        min_max_dim = min_max_dim.min(mw.max(mh));
        min_w = min_w.min(mw.min(mh));
        min_h = min_h.min(mw.min(mh));

        metas.push(PieceMeta {
            id: p.id.clone(),
            quantity: p.quantity,
            radius: None,
            orig_verts: p.vertices.clone(),
            area,
            perimeter,
            solidity,
            mbr_deg,
            le_deg,
            min_bbox_area,
            min_max_dim,
            min_w,
            min_h,
            concavity: (min_bbox_area - area).max(0.0),
        });
    }
    metas
}

#[derive(Clone, Copy)]
struct TemplateItem {
    type_idx: usize,
    set_offset: usize,
    key: f64,
}

fn build_order(
    metas: &[PieceMeta],
    batch_sets: usize,
    ordering: OrderingKind,
    jitter: f64,
    rng: &mut Rng64,
) -> Vec<TemplateItem> {
    let mut items = Vec::new();
    for set_offset in 0..batch_sets.max(1) {
        for (type_idx, m) in metas.iter().enumerate() {
            let base_key = match ordering {
                OrderingKind::AreaDesc => -m.area,
                OrderingKind::MaxDimDesc => -m.min_max_dim,
                OrderingKind::BboxAreaDesc => -m.min_bbox_area,
                OrderingKind::PerimeterDesc => -m.perimeter,
                OrderingKind::WidthDesc => -m.min_w,
                OrderingKind::HeightDesc => -m.min_h,
                OrderingKind::ConcavityDesc => -m.concavity,
                OrderingKind::SolidityAsc => m.solidity,
                OrderingKind::RandomShuffle => 0.0,
                OrderingKind::PerturbedArea => -m.area,
            };
            for _ in 0..m.quantity {
                let key = if jitter > 0.0 && !matches!(ordering, OrderingKind::RandomShuffle) {
                    let mult = 1.0 + (rng.next_f64() * 2.0 - 1.0) * jitter;
                    base_key * mult
                } else {
                    base_key
                };
                items.push(TemplateItem {
                    type_idx,
                    set_offset,
                    key,
                });
            }
        }
    }
    if matches!(ordering, OrderingKind::RandomShuffle) {
        rng.shuffle(&mut items);
    } else {
        items.sort_by(|a, b| a.key.total_cmp(&b.key));
    }
    items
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
    metas: &[PieceMeta],
    types: &[PieceType],
    l: f64,
    w_fabric: f64,
    gap: f64,
    deadline: f64,
    t_start: Instant,
) -> PackResult {
    struct GridItem<'a> {
        id: &'a PieceId,
        w: f64,
        h: f64,
        pts: Option<&'a [[f64; 2]]>,
        radius: Option<f64>,
    }

    let mut items = Vec::new();
    for (type_idx, m) in metas.iter().enumerate() {
        for _ in 0..m.quantity {
            items.push((type_idx, m.area));
        }
    }
    items.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut muc = Vec::with_capacity(items.len());
    for (type_idx, _) in &items {
        let pt = &types[*type_idx];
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
    let mut used_len = 0.0_f64;

    while t_start.elapsed().as_secs_f64() <= deadline {
        let mut tx = x0;
        let mut ty = y;
        let mut tc = cot;
        let mut tam = Vec::with_capacity(muc.len());
        let mut du_cho = true;
        let mut max_rx = used_len;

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
            max_rx = max_rx.max(tx + item.w);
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
        used_len = max_rx;
        so_bo += 1;
        ket_qua.extend(tam);
    }

    PackResult {
        output: OutputData {
            placements: ket_qua,
        },
        sets: so_bo,
        used_len,
        timed_out: false,
        attempts_run: 1,
        tail_attempts_run: 0,
        best_attempt: "grid".to_string(),
    }
}

#[inline]
fn eval_place_score(
    kind: PlaceScoreKind,
    wy: f64,
    cur_max_x: f64,
    sx: f64,
    sy: f64,
    vw: f64,
) -> (f64, f64, f64) {
    match kind {
        PlaceScoreKind::RightX => (sx + vw, sy, sx),
        PlaceScoreKind::RightXPlusY => (sx + vw + wy * sy, sx + vw, sy),
        PlaceScoreKind::LeftX => (sx, sy, sx + vw),
        PlaceScoreKind::CenterX => (sx + 0.5 * vw, sy, sx + vw),
        PlaceScoreKind::GlobalMaxX => (cur_max_x.max(sx + vw), sx + vw, sy),
    }
}

#[inline]
fn score_better(a: (f64, f64, f64), b: (f64, f64, f64)) -> bool {
    a.0 < b.0 || (a.0 == b.0 && (a.1 < b.1 || (a.1 == b.1 && a.2 < b.2)))
}

fn rollback_pack_state(
    state: &mut PackState,
    old_da_len: usize,
    old_used_len: f64,
    old_next_id: usize,
    added_pts: &[Pt],
    dead_undo: &[(usize, usize)],
) {
    let grew = state.checker.da_dat.len() > old_da_len;
    if grew {
        state.checker.da_dat.truncate(old_da_len);
        state.checker.rebuild_tree();
    }
    state.checker.used_len = old_used_len;
    state.anchors.rollback(old_next_id, added_pts, dead_undo);
}

/// Pack one batch of `batch_sets` sets on top of `state`.
/// Returns `Ok(true)` if the entire batch was placed (committing into `state`),
/// `Ok(false)` if it did not fit (leaving `state` unmodified), or `Err(HetGio)` on deadline.
fn try_pack_batch(
    state: &mut PackState,
    types: &[PieceType],
    order: &[TemplateItem],
    batch_sets: usize,
    cfg: &AttemptConfig,
    deadline: f64,
    moc_giam: Option<f64>,
    t_start: Instant,
    scratch: &mut GeomScratch,
) -> Result<bool, HetGio> {
    let old_da_len = state.checker.da_dat.len();
    let old_used_len = state.checker.used_len;
    let old_next_id = state.anchors.next_id;
    let mut added_pts: Vec<Pt> = Vec::with_capacity(order.len() * 8);
    let mut dead_undo: Vec<(usize, usize)> = Vec::with_capacity(256);
    let mut tam = Vec::with_capacity(order.len());
    let l = state.checker.l;
    let w_fabric = state.checker.w;
    let gap = cfg.gap.max(cfg.check_gap).max(1.0002);
    let k_cand = cfg.k_cand.max(1);
    let min_step = cfg.slide_min_step.max(0.005);

    for item in order {
        if t_start.elapsed().as_secs_f64() > deadline {
            rollback_pack_state(
                state,
                old_da_len,
                old_used_len,
                old_next_id,
                &added_pts,
                &dead_undo,
            );
            return Err(HetGio);
        }
        let pt = &types[item.type_idx];
        let giam = cfg.late_reduce
            && pt.variants.len() > 1
            && moc_giam.is_some_and(|m| t_start.elapsed().as_secs_f64() > m);

        let mut tot: Option<((f64, f64, f64), usize, f64, f64)> = None;

        for (k, var) in pt.variants.iter().enumerate() {
            if giam && (k % 2 == 1) {
                continue;
            }
            let slot = state.anchors.slot(item.type_idx, k);
            let n = state.anchors.neo_sorted.len();
            let mut valid_seen = 0usize;
            let mut i = 0usize;

            while i < n {
                if t_start.elapsed().as_secs_f64() > deadline {
                    rollback_pack_state(
                        state,
                        old_da_len,
                        old_used_len,
                        old_next_id,
                        &added_pts,
                        &dead_undo,
                    );
                    return Err(HetGio);
                }
                let (Pt(ax, ay), pt_id) = state.anchors.neo_sorted[i];
                if ax + var.w > l {
                    // Anchors are sorted by ascending x; none after this can fit in [0, L].
                    break;
                }
                if state.anchors.is_dead(slot, pt_id) {
                    i += 1;
                    continue;
                }
                if ay + var.h > w_fabric
                    || !state.checker.hop_le(&var.pts, ax, ay, var.w, var.h, scratch)
                {
                    if valid_seen == 0 {
                        state.anchors.mark_dead_tracked(slot, pt_id, &mut dead_undo);
                    }
                    i += 1;
                    continue;
                }
                let (sx, sy) = match state.checker.truot(
                    &var.pts,
                    ax,
                    ay,
                    var.w,
                    var.h,
                    min_step,
                    cfg.slide_down_first,
                    deadline,
                    t_start,
                    scratch,
                ) {
                    Ok(v) => v,
                    Err(HetGio) => {
                        rollback_pack_state(
                            state,
                            old_da_len,
                            old_used_len,
                            old_next_id,
                            &added_pts,
                            &dead_undo,
                        );
                        return Err(HetGio);
                    }
                };
                let sc = eval_place_score(
                    cfg.place_score,
                    cfg.score_wy,
                    state.checker.used_len,
                    sx,
                    sy,
                    var.w,
                );
                let better = match tot {
                    None => true,
                    Some((best_sc, _, _, _)) => score_better(sc, best_sc),
                };
                if better {
                    tot = Some((sc, k, sx, sy));
                }
                valid_seen += 1;
                if valid_seen >= k_cand {
                    break;
                }
                i += 1;
            }
        }

        let Some((_, best_k, px, py)) = tot else {
            rollback_pack_state(
                state,
                old_da_len,
                old_used_len,
                old_next_id,
                &added_pts,
                &dead_undo,
            );
            return Ok(false);
        };

        let placed_pts: Vec<[f64; 2]> = pt.variants[best_k]
            .pts
            .iter()
            .map(|&[vx, vy]| [vx + px, vy + py])
            .collect();

        let set_id = state.sets + item.set_offset + 1;
        if let Some(r) = pt.radius {
            tam.push(PlacementOutput {
                set_id,
                piece_id: pt.id.clone(),
                vertices: None,
                center: Some([px + r, py + r]),
            });
        } else {
            tam.push(PlacementOutput {
                set_id,
                piece_id: pt.id.clone(),
                vertices: Some(placed_pts.clone()),
                center: None,
            });
        }

        let bbox = state.checker.place_piece(placed_pts);
        state
            .anchors
            .add_bbox_tracked(bbox, gap, cfg.anchors, &mut added_pts);
    }

    state.placements.extend(tam);
    state.sets += batch_sets;
    Ok(true)
}

#[derive(Clone)]
struct SolutionRecord {
    sets: usize,
    used_len: f64,
    attempt_name: String,
    output: OutputData,
    /// Snapshots of `PackState` at `(sets - 2, sets - 1, sets)` if available.
    snapshots: Vec<PackState>,
}

impl SolutionRecord {
    fn is_better_than(&self, other: &Self) -> bool {
        self.sets > other.sets
            || (self.sets == other.sets && self.used_len + 1e-6 < other.used_len)
    }
}

struct VariantCacheKey {
    angles_count: usize,
    use_mbr: bool,
    use_le: bool,
    dedup: bool,
}

fn get_or_build_types(
    cache: &Mutex<HashMap<(usize, bool, bool, bool), Arc<Vec<PieceType>>>>,
    metas: &[PieceMeta],
    l: f64,
    w_fabric: f64,
    key: VariantCacheKey,
) -> Arc<Vec<PieceType>> {
    let tuple = (key.angles_count, key.use_mbr, key.use_le, key.dedup);
    {
        let guard = cache.lock().unwrap();
        if let Some(v) = guard.get(&tuple) {
            return Arc::clone(v);
        }
    }
    let built: Vec<PieceType> = metas
        .iter()
        .map(|m| PieceType {
            id: m.id.clone(),
            variants: build_variants_for_meta(
                m,
                l,
                w_fabric,
                key.angles_count,
                key.use_mbr,
                key.use_le,
                key.dedup,
            ),
            radius: m.radius,
        })
        .collect();
    let arc = Arc::new(built);
    let mut guard = cache.lock().unwrap();
    Arc::clone(guard.entry(tuple).or_insert_with(|| Arc::clone(&arc)))
}

fn run_full_attempt(
    metas: &[PieceMeta],
    types: &[PieceType],
    l: f64,
    w_fabric: f64,
    cfg: &AttemptConfig,
    base_seed: u64,
    deadline: f64,
    t_start: Instant,
    moc_giam: Option<f64>,
) -> (SolutionRecord, bool) {
    let max_variants = types.iter().map(|t| t.variants.len()).max().unwrap_or(1).max(1);
    let mut state = PackState {
        checker: SpatialChecker::new(l, w_fabric, cfg.check_gap),
        anchors: AnchorPool::new(types.len(), max_variants),
        placements: Vec::new(),
        sets: 0,
    };
    let mut ring: Vec<PackState> = Vec::with_capacity(4);
    let mut scratch = GeomScratch::default();
    let mut rng = Rng64::new(base_seed ^ cfg.seed_offset);
    let mut timed_out = false;

    let batch = cfg.batch_sets.max(1);
    let fixed_order = if matches!(
        cfg.ordering,
        OrderingKind::RandomShuffle | OrderingKind::PerturbedArea
    ) || cfg.order_jitter > 0.0
    {
        None
    } else {
        Some(build_order(metas, batch, cfg.ordering, 0.0, &mut rng))
    };

    loop {
        if t_start.elapsed().as_secs_f64() > deadline {
            timed_out = true;
            break;
        }
        let order_buf;
        let order_slice = match &fixed_order {
            Some(o) => o.as_slice(),
            None => {
                order_buf = build_order(metas, batch, cfg.ordering, cfg.order_jitter, &mut rng);
                order_buf.as_slice()
            }
        };
        match try_pack_batch(
            &mut state,
            types,
            order_slice,
            batch,
            cfg,
            deadline,
            moc_giam,
            t_start,
            &mut scratch,
        ) {
            Ok(true) => {
                ring.push(state.clone());
                if ring.len() > 3 {
                    ring.remove(0);
                }
            }
            Ok(false) => {
                // If batched (>1) failed, try 1-set packing to pick up any odd remaining set.
                if batch > 1 {
                    let single_order =
                        build_order(metas, 1, cfg.ordering, cfg.order_jitter, &mut rng);
                    match try_pack_batch(
                        &mut state,
                        types,
                        &single_order,
                        1,
                        cfg,
                        deadline,
                        moc_giam,
                        t_start,
                        &mut scratch,
                    ) {
                        Ok(true) => {
                            ring.push(state.clone());
                            if ring.len() > 3 {
                                ring.remove(0);
                            }
                            continue;
                        }
                        Ok(false) => break,
                        Err(HetGio) => {
                            timed_out = true;
                            break;
                        }
                    }
                }
                break;
            }
            Err(HetGio) => {
                timed_out = true;
                break;
            }
        }
    }

    let used_len = state.checker.used_len;
    let sets = state.sets;
    let placements = state.placements;
    (
        SolutionRecord {
            sets,
            used_len,
            attempt_name: cfg.name.clone(),
            output: OutputData { placements },
            snapshots: ring,
        },
        timed_out,
    )
}

fn update_best_and_pool(
    best: &mut SolutionRecord,
    top_pool: &mut Vec<SolutionRecord>,
    candidate: SolutionRecord,
    max_top_states: usize,
) {
    if candidate.is_better_than(best) {
        *best = candidate.clone();
    }
    if candidate.sets == 0 {
        return;
    }
    // Keep top states that match `best.sets` (discard outdated lower-set states).
    top_pool.retain(|r| r.sets == best.sets);
    if candidate.sets == best.sets {
        let dup = top_pool
            .iter()
            .any(|r| (r.used_len - candidate.used_len).abs() < 1e-3 && r.attempt_name == candidate.attempt_name);
        if !dup {
            top_pool.push(candidate);
            top_pool.sort_by(|a, b| a.used_len.total_cmp(&b.used_len));
            if top_pool.len() > max_top_states.max(1) {
                top_pool.truncate(max_top_states.max(1));
            }
        }
    }
}

fn run_tail_attempt(
    base_snapshots: &[PackState],
    depth: usize,
    tail_idx: usize,
    metas: &[PieceMeta],
    types: &[PieceType],
    cfg: &SearchConfig,
    deadline: f64,
    t_start: Instant,
    scratch: &mut GeomScratch,
) -> Result<Option<SolutionRecord>, HetGio> {
    let nsnap = base_snapshots.len();
    if nsnap == 0 {
        return Ok(None);
    }
    let back = (depth + 1).min(nsnap);
    let base_idx = nsnap - back;
    let base_state = &base_snapshots[base_idx];
    let target_sets_added = back;
    let max_variants = types.iter().map(|t| t.variants.len()).max().unwrap_or(1).max(1);

    let mut state = PackState {
        checker: base_state.checker.with_new_gap(cfg.tail_check_gap),
        anchors: AnchorPool::rebuild_for_pieces(
            &base_state.checker.da_dat,
            cfg.tail_gap,
            cfg.tail_anchors,
            types.len(),
            max_variants,
        ),
        placements: base_state.placements.clone(),
        sets: base_state.sets,
    };

    let mut rng = Rng64::new(
        cfg.seed
            ^ (tail_idx as u64).wrapping_mul(0x517C_C1B7_2722_0A95)
            ^ ((depth as u64) + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15),
    );

    let orderings = [
        OrderingKind::PerturbedArea,
        OrderingKind::AreaDesc,
        OrderingKind::MaxDimDesc,
        OrderingKind::BboxAreaDesc,
        OrderingKind::ConcavityDesc,
        OrderingKind::RandomShuffle,
        OrderingKind::PerimeterDesc,
        OrderingKind::SolidityAsc,
    ];
    let ord = orderings[tail_idx % orderings.len()];
    let score_modes = [
        PlaceScoreKind::RightX,
        PlaceScoreKind::GlobalMaxX,
        PlaceScoreKind::RightXPlusY,
        PlaceScoreKind::LeftX,
    ];
    let pscore = score_modes[(tail_idx / 2) % score_modes.len()];
    let pooled = target_sets_added >= 2 && (tail_idx % 3 == 2);

    let attempt_cfg = AttemptConfig {
        name: format!("tail_d{depth}_{tail_idx}"),
        angles_count: cfg.tail_angles,
        use_mbr: cfg.tail_use_mbr,
        use_le: cfg.tail_use_le,
        dedup_variants: true,
        ordering: ord,
        order_jitter: if matches!(ord, OrderingKind::PerturbedArea) {
            0.30
        } else {
            0.0
        },
        anchors: cfg.tail_anchors,
        gap: cfg.tail_gap,
        check_gap: cfg.tail_check_gap,
        slide_min_step: cfg.tail_slide_min_step,
        k_cand: cfg.tail_k_cand,
        place_score: pscore,
        score_wy: if matches!(pscore, PlaceScoreKind::RightXPlusY) {
            0.15
        } else {
            0.0
        },
        batch_sets: if pooled { target_sets_added } else { 1 },
        slide_down_first: tail_idx % 2 == 1,
        late_reduce: false,
        seed_offset: tail_idx as u64,
    };

    let mut ring = Vec::with_capacity(4);
    for prev in &base_snapshots[..=base_idx] {
        ring.push(prev.clone());
    }

    if pooled {
        let order = build_order(
            metas,
            target_sets_added,
            ord,
            attempt_cfg.order_jitter,
            &mut rng,
        );
        if !try_pack_batch(
            &mut state,
            types,
            &order,
            target_sets_added,
            &attempt_cfg,
            deadline,
            None,
            t_start,
            scratch,
        )? {
            return Ok(None);
        }
        ring.push(state.clone());
        // Try fitting one extra set after the pooled batch too.
        let extra_order = build_order(metas, 1, ord, attempt_cfg.order_jitter, &mut rng);
        if try_pack_batch(
            &mut state,
            types,
            &extra_order,
            1,
            &attempt_cfg,
            deadline,
            None,
            t_start,
            scratch,
        )? {
            ring.push(state.clone());
        }
    } else {
        let mut added = 0usize;
        while added < target_sets_added + 2 {
            let order = build_order(metas, 1, ord, attempt_cfg.order_jitter, &mut rng);
            if !try_pack_batch(
                &mut state,
                types,
                &order,
                1,
                &attempt_cfg,
                deadline,
                None,
                t_start,
                scratch,
            )? {
                break;
            }
            added += 1;
            ring.push(state.clone());
        }
        if added == 0 || added + 1 < target_sets_added {
            return Ok(None);
        }
    }

    if ring.len() > 3 {
        let start = ring.len() - 3;
        ring.drain(0..start);
    }

    Ok(Some(SolutionRecord {
        sets: state.sets,
        used_len: state.checker.used_len,
        attempt_name: attempt_cfg.name,
        output: OutputData {
            placements: state.placements,
        },
        snapshots: ring,
    }))
}

pub fn pack_data(data: &InputData, cfg: &SearchConfig, t_start: Instant) -> PackResult {
    let l = data.l;
    let w_fabric = data.w;
    let han = (cfg.time_limit - cfg.safety_margin).max(0.1);
    let metas = precompute_metas(data);

    let cache: Mutex<HashMap<(usize, bool, bool, bool), Arc<Vec<PieceType>>>> =
        Mutex::new(HashMap::new());

    // Attempt 0: exact baseline default (8 angles at 45 deg, area_desc, 6pt, 1.003/1.001, late_reduce).
    let default_types = get_or_build_types(
        &cache,
        &metas,
        l,
        w_fabric,
        VariantCacheKey {
            angles_count: 8,
            use_mbr: false,
            use_le: false,
            dedup: false,
        },
    );

    if !metas.is_empty()
        && metas
            .iter()
            .enumerate()
            .all(|(i, _)| hop_bao_nho(&default_types[i].variants).is_some())
    {
        return xep_luoi(&metas, &default_types, l, w_fabric, DEFAULT_GAP, han, t_start);
    }

    let default_cfg = AttemptConfig::default();
    let moc_giam_default = Some(han * (1.0 - DEFAULT_LATE_REDUCE_RATIO));
    let (base_sol, base_timed_out) = run_full_attempt(
        &metas,
        &default_types,
        l,
        w_fabric,
        &default_cfg,
        cfg.seed,
        han,
        t_start,
        moc_giam_default,
    );

    if matches!(cfg.mode, RunMode::Default) || base_timed_out {
        return PackResult {
            output: base_sol.output,
            sets: base_sol.sets,
            used_len: base_sol.used_len,
            timed_out: base_timed_out,
            attempts_run: 1,
            tail_attempts_run: 0,
            best_attempt: base_sol.attempt_name,
        };
    }

    let best_mutex = Mutex::new(base_sol.clone());
    let pool_mutex = Mutex::new(vec![base_sol]);
    let attempts_run = AtomicUsize::new(1);
    let tail_attempts_run = AtomicUsize::new(0);
    let any_timed_out = AtomicBool::new(false);

    let tail_ratio = if cfg.enable_tail_squeeze {
        cfg.tail_budget_ratio.clamp(0.0, 0.7)
    } else {
        0.0
    };
    let phase1_deadline = han * (1.0 - tail_ratio);
    let n_threads = cfg.threads.max(1);
    let portfolio = &cfg.portfolio;
    let next_idx = AtomicUsize::new(0);

    // Phase 1: Portfolio + seeded random restarts until `phase1_deadline` (or `max_full_attempts`).
    std::thread::scope(|s| {
        for _ in 0..n_threads {
            s.spawn(|| loop {
                if t_start.elapsed().as_secs_f64() > phase1_deadline {
                    break;
                }
                let idx = next_idx.fetch_add(1, AtomicOrdering::Relaxed);
                if let Some(cap) = cfg.max_full_attempts {
                    if idx + 1 >= cap {
                        break;
                    }
                }
                let attempt_cfg = if idx < portfolio.len() {
                    portfolio[idx].clone()
                } else {
                    let r_idx = idx - portfolio.len();
                    let use_shuffle = r_idx % 4 == 3;
                    let score_modes = [
                        PlaceScoreKind::RightX,
                        PlaceScoreKind::GlobalMaxX,
                        PlaceScoreKind::RightXPlusY,
                    ];
                    let pscore = score_modes[r_idx % score_modes.len()];
                    AttemptConfig {
                        name: format!("rand_{r_idx}"),
                        angles_count: cfg.random_restart_angles,
                        use_mbr: cfg.random_restart_use_mbr,
                        use_le: cfg.random_restart_use_le,
                        dedup_variants: true,
                        ordering: if use_shuffle {
                            OrderingKind::RandomShuffle
                        } else {
                            OrderingKind::PerturbedArea
                        },
                        order_jitter: if use_shuffle {
                            0.0
                        } else {
                            cfg.random_restart_jitter
                        },
                        anchors: cfg.random_restart_anchors,
                        gap: cfg.random_restart_gap,
                        check_gap: cfg.random_restart_check_gap,
                        slide_min_step: cfg.random_restart_slide_min_step,
                        k_cand: cfg.random_restart_k_cand,
                        place_score: pscore,
                        score_wy: if matches!(pscore, PlaceScoreKind::RightXPlusY) {
                            0.15
                        } else {
                            0.0
                        },
                        batch_sets: if cfg.random_restart_batch2_every > 0
                            && (r_idx % cfg.random_restart_batch2_every == cfg.random_restart_batch2_every - 1)
                        {
                            2
                        } else {
                            1
                        },
                        slide_down_first: r_idx % 3 == 2,
                        late_reduce: false,
                        seed_offset: (idx as u64 + 1).wrapping_mul(0x9E37_79B9_7F4A_7C15),
                    }
                };

                let types = get_or_build_types(
                    &cache,
                    &metas,
                    l,
                    w_fabric,
                    VariantCacheKey {
                        angles_count: attempt_cfg.angles_count,
                        use_mbr: attempt_cfg.use_mbr,
                        use_le: attempt_cfg.use_le,
                        dedup: attempt_cfg.dedup_variants,
                    },
                );
                let (sol, timed_out) = run_full_attempt(
                    &metas,
                    &types,
                    l,
                    w_fabric,
                    &attempt_cfg,
                    cfg.seed,
                    phase1_deadline,
                    t_start,
                    None,
                );
                if timed_out {
                    any_timed_out.store(true, AtomicOrdering::Relaxed);
                } else {
                    attempts_run.fetch_add(1, AtomicOrdering::Relaxed);
                    let mut b = best_mutex.lock().unwrap();
                    let mut p = pool_mutex.lock().unwrap();
                    update_best_and_pool(&mut b, &mut p, sol, cfg.max_top_states);
                }
            });
        }
    });

    // Phase 2: Tail squeeze and tail repack on top-K best layouts until `han`.
    if cfg.enable_tail_squeeze && t_start.elapsed().as_secs_f64() < han {
        let depths = if cfg.tail_repack_depths.is_empty() {
            vec![0]
        } else {
            cfg.tail_repack_depths.clone()
        };
        let tail_types = get_or_build_types(
            &cache,
            &metas,
            l,
            w_fabric,
            VariantCacheKey {
                angles_count: cfg.tail_angles,
                use_mbr: cfg.tail_use_mbr,
                use_le: cfg.tail_use_le,
                dedup: true,
            },
        );
        let tail_counter = AtomicUsize::new(0);

        std::thread::scope(|s| {
            for _ in 0..n_threads {
                s.spawn(|| {
                    let mut scratch = GeomScratch::default();
                    loop {
                        if t_start.elapsed().as_secs_f64() > han {
                            any_timed_out.store(true, AtomicOrdering::Relaxed);
                            break;
                        }
                        let tidx = tail_counter.fetch_add(1, AtomicOrdering::Relaxed);
                        let depth = depths[tidx % depths.len()];

                        let chosen_snapshots = {
                            let pool = pool_mutex.lock().unwrap();
                            if pool.is_empty() {
                                None
                            } else {
                                let rec = &pool[(tidx / depths.len()) % pool.len()];
                                if rec.snapshots.is_empty() {
                                    None
                                } else {
                                    Some(rec.snapshots.clone())
                                }
                            }
                        };

                        let Some(snaps) = chosen_snapshots else {
                            continue;
                        };

                        match run_tail_attempt(
                            &snaps,
                            depth,
                            tidx,
                            &metas,
                            &tail_types,
                            cfg,
                            han,
                            t_start,
                            &mut scratch,
                        ) {
                            Ok(Some(sol)) => {
                                tail_attempts_run.fetch_add(1, AtomicOrdering::Relaxed);
                                let mut b = best_mutex.lock().unwrap();
                                let mut p = pool_mutex.lock().unwrap();
                                update_best_and_pool(&mut b, &mut p, sol, cfg.max_top_states);
                            }
                            Ok(None) => {
                                tail_attempts_run.fetch_add(1, AtomicOrdering::Relaxed);
                            }
                            Err(HetGio) => {
                                any_timed_out.store(true, AtomicOrdering::Relaxed);
                                break;
                            }
                        }
                    }
                });
            }
        });
    }

    let final_best = best_mutex.into_inner().unwrap();
    PackResult {
        output: final_best.output,
        sets: final_best.sets,
        used_len: final_best.used_len,
        timed_out: any_timed_out.load(AtomicOrdering::Relaxed),
        attempts_run: attempts_run.load(AtomicOrdering::Relaxed),
        tail_attempts_run: tail_attempts_run.load(AtomicOrdering::Relaxed),
        best_attempt: final_best.attempt_name,
    }
}
