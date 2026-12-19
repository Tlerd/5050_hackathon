// Derived from Sparrow (https://github.com/JeroenGar/sparrow, commit 6186a79ecc33ba74a4b559b74eb68910c830e073)
// Copyright (c) 2025 Jeroen Gardeyn, KU Leuven
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

use std::cmp::Ordering;
use std::f64::consts::PI;
use std::time::Instant;
use std::sync::atomic::{AtomicBool, Ordering as AtOrd};

use serde::{Deserialize, Serialize};

use crate::geom::{compute_bbox, norm_deg, point_in_polygon, BBox};
use crate::jagua_cd::{
    circle_poly_within_dist, poles_within_dist, world_poly_narrow_within_dist, EdgeBoxes,
    HazardIndex, Pole, Surrogate,
};
use crate::packer::{OutputData, PieceId, PlacementOutput};

const GLS_WEIGHT_MAX_INC_RATIO: f64 = 2.0;
const GLS_WEIGHT_MIN_INC_RATIO: f64 = 1.2;
const GLS_WEIGHT_DECAY: f64 = 0.95;
const GLS_WEIGHT_MAX: f64 = 1e10;
const OVERLAP_PROXY_EPSILON_DIAM_RATIO: f64 = 0.01;

const CD_STEP_SUCCESS: f64 = 1.1;
const CD_STEP_FAIL: f64 = 0.5;
const PRE_REFINE_CD_TL_RATIOS: (f64, f64) = (0.25, 0.02);
const PRE_REFINE_CD_R_STEPS: (f64, f64) = (5.0_f64 * PI / 180.0, 1.0_f64 * PI / 180.0);
const SND_REFINE_CD_TL_RATIOS: (f64, f64) = (0.01, 0.001);
const SND_REFINE_CD_R_STEPS: (f64, f64) = (0.5_f64 * PI / 180.0, 0.05_f64 * PI / 180.0);
const UNIQUE_SAMPLE_THRESHOLD: f64 = 0.05;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct SparrowSepConfig {
    pub sep_gap: f64,
    pub iter_no_imprv_limit: usize,
    pub strike_limit: usize,
    pub n_container_samples: usize,
    pub n_focussed_samples: usize,
    pub n_coord_descents: usize,
    pub sampler_angles: usize,
    pub lbf_restart_every: usize,
    pub solution_pool_stddev: f64,
    pub large_item_ch_percentile: f64,
    /// Give up on a target set count after this many seconds without solving it.
    /// 0 disables the early stop (old behaviour: search until the deadline).
    pub stall_seconds: f64,
    /// Restart a separation round when, over the last `round_stall_seconds`, its best loss fell by less than
    /// `round_stall_gain` (a fraction, e.g. 0.25 = 25%). 0 seconds = never.
    pub round_stall_seconds: f64,
    pub round_stall_gain: f64,
    /// Density stop rule: do not try a target whose inflated density (n*A'_set/(L*W)) exceeds this. 0 = off.
    pub max_density: f64,
    /// Parallel independent attempts per n+1 target (1 = old behaviour).
    pub sep_threads: usize,
    /// If > 0: first try the density-predicted set count directly (budget in seconds), then fall back to n+1.
    pub jump_seconds: f64,
    /// Soft density cap: a target above `max_density` still gets this many seconds (0 = hard stop).
    pub over_cap_seconds: f64,
    /// Every k-th round (k > 0) starts with a two-tier build: separate the large items alone, then add the small ones.
    pub two_tier_every: usize,
    /// Every k-th round (k > 0) starts with ruin-and-recreate on the best pool layout: remove a region, reinsert.
    pub rr_every: usize,
    /// Share of the sheet area that ruin-and-recreate clears (0..1).
    pub rr_frac: f64,
    /// Helium idea: additive GLS weights w += eta*loss/max (zero loss: w = 1 + 0.95(w-1)), capped at rmax * mean.
    pub gls_additive: bool,
    pub gls_eta: f64,
    pub gls_rmax: f64,
    /// Proven upper bound on the set count (Helium's pigeonhole bound, computed by the caller). 0 = none.
    pub max_sets: usize,
    /// A'_set = sum q*(A + P*g/2 + pi*g^2/4). Filled in by the packer, not by config.
    #[serde(skip)]
    pub set_area_infl: f64,
}

impl Default for SparrowSepConfig {
    fn default() -> Self {
        Self {
            sep_gap: 1.003,
            iter_no_imprv_limit: 120,
            strike_limit: 3,
            n_container_samples: 50,
            n_focussed_samples: 25,
            n_coord_descents: 3,
            sampler_angles: 4,
            lbf_restart_every: 3,
            solution_pool_stddev: 0.25,
            large_item_ch_percentile: 0.75,
            stall_seconds: 0.0,
            round_stall_seconds: 0.0,
            round_stall_gain: 0.25,
            max_density: 0.0,
            sep_threads: 1,
            jump_seconds: 0.0,
            over_cap_seconds: 0.0,
            two_tier_every: 0,
            rr_every: 0,
            rr_frac: 0.2,
            gls_additive: false,
            gls_eta: 1.0,
            gls_rmax: 50.0,
            max_sets: 0,
            set_area_infl: 0.0,
        }
    }
}

/// Deterministic Xoshiro256++ PRNG for separation search.
#[derive(Clone)]
pub struct SepRng {
    s: [u64; 4],
}

impl SepRng {
    pub fn new(mut seed: u64) -> Self {
        let mut s = [0u64; 4];
        for slot in &mut s {
            seed = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
            let mut z = seed;
            z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
            *slot = z ^ (z >> 31);
        }
        Self { s }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let res = (self.s[0].wrapping_add(self.s[3]))
            .rotate_left(23)
            .wrapping_add(self.s[0]);
        let t = self.s[1] << 17;
        self.s[2] ^= self.s[0];
        self.s[3] ^= self.s[1];
        self.s[1] ^= self.s[2];
        self.s[0] ^= self.s[3];
        self.s[2] ^= t;
        self.s[3] = self.s[3].rotate_left(45);
        res
    }

    #[inline]
    pub fn next_f64(&mut self) -> f64 {
        ((self.next_u64() >> 11) as f64) * (1.0 / ((1u64 << 53) as f64))
    }

    #[inline]
    pub fn range_f64(&mut self, lo: f64, hi: f64) -> f64 {
        if hi <= lo {
            lo
        } else {
            lo + (hi - lo) * self.next_f64()
        }
    }

    #[inline]
    pub fn range_usize(&mut self, hi: usize) -> usize {
        (self.next_u64() as usize) % hi
    }

    pub fn shuffle<T>(&mut self, slice: &mut [T]) {
        for i in (1..slice.len()).rev() {
            let j = self.range_usize(i + 1);
            slice.swap(i, j);
        }
    }

    /// Standard normal sample via Box-Muller transform.
    pub fn next_normal(&mut self) -> f64 {
        let u1 = self.next_f64().max(1e-12);
        let u2 = self.next_f64();
        (-2.0 * u1.ln()).sqrt() * (2.0 * PI * u2).cos()
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Transform2D {
    pub rot_rad: f64,
    pub tx: f64,
    pub ty: f64,
}

#[derive(Clone)]
pub struct PoseTemplate {
    pub rot_rad: f64,
    pub local_pts: Vec<[f64; 2]>,
    pub poles: Vec<Pole>,
    pub rel_bbox: BBox,
    pub min_dim: f64,
}

pub struct SepItemProto {
    pub type_idx: usize,
    pub id: PieceId,
    pub quantity: usize,
    pub radius: Option<f64>,
    pub pivot: [f64; 2],
    pub local_verts: Vec<[f64; 2]>,
    pub base_poles: Vec<Pole>,
    pub n_ff_poles: usize,
    pub convex_hull_area: f64,
    pub diameter: f64,
    pub min_dim: f64,
    pub templates: Vec<PoseTemplate>,
}

impl SepItemProto {
    pub fn new_poly(
        type_idx: usize,
        id: PieceId,
        quantity: usize,
        orig_verts: &[[f64; 2]],
        surr: &Surrogate,
        mbr_deg: f64,
        le_deg: f64,
        sampler_angles: usize,
        l: f64,
        w_fabric: f64,
    ) -> Self {
        let pivot = if let Some(poi) = surr.poles.first() {
            [poi.x, poi.y]
        } else {
            let bb = compute_bbox(orig_verts);
            [0.5 * (bb[0] + bb[2]), 0.5 * (bb[1] + bb[3])]
        };
        let local_verts: Vec<[f64; 2]> = orig_verts
            .iter()
            .map(|&[x, y]| [x - pivot[0], y - pivot[1]])
            .collect();
        let base_poles: Vec<Pole> = surr
            .poles
            .iter()
            .map(|p| Pole {
                x: p.x - pivot[0],
                y: p.y - pivot[1],
                r: p.r,
            })
            .collect();

        let n_ang = sampler_angles.max(4);
        let step = 360.0 / (n_ang as f64);
        let mut degs: Vec<f64> = (0..n_ang).map(|i| norm_deg((i as f64) * step)).collect();
        for q in 0..4 {
            degs.push(norm_deg(mbr_deg + 90.0 * (q as f64)));
            degs.push(norm_deg(le_deg + 90.0 * (q as f64)));
        }
        let mut seen: Vec<f64> = Vec::with_capacity(degs.len());
        let mut templates = Vec::with_capacity(degs.len());
        let mut min_dim = f64::INFINITY;

        for deg in degs {
            if seen.iter().any(|&a| (a - deg).abs() < 1e-4) {
                continue;
            }
            seen.push(deg);
            let rot_rad = deg.to_radians();
            let (c, s) = (rot_rad.cos(), rot_rad.sin());
            let local_pts: Vec<[f64; 2]> = local_verts
                .iter()
                .map(|&[x, y]| [x * c - y * s, x * s + y * c])
                .collect();
            let rel_bbox = compute_bbox(&local_pts);
            let vw = rel_bbox[2] - rel_bbox[0];
            let vh = rel_bbox[3] - rel_bbox[1];
            if vw > l || vh > w_fabric {
                continue;
            }
            let md = vw.min(vh);
            if md < min_dim {
                min_dim = md;
            }
            let poles = base_poles
                .iter()
                .map(|p| Pole {
                    x: p.x * c - p.y * s,
                    y: p.x * s + p.y * c,
                    r: p.r,
                })
                .collect();
            templates.push(PoseTemplate {
                rot_rad,
                local_pts,
                poles,
                rel_bbox,
                min_dim: md,
            });
        }
        if !min_dim.is_finite() {
            let bb = compute_bbox(&local_verts);
            min_dim = (bb[2] - bb[0]).min(bb[3] - bb[1]).max(1.0);
        }

        Self {
            type_idx,
            id,
            quantity,
            radius: None,
            pivot,
            local_verts,
            base_poles,
            n_ff_poles: surr.n_ff_poles,
            convex_hull_area: surr.convex_hull_area,
            diameter: surr.diameter,
            min_dim,
            templates,
        }
    }

    pub fn new_circle(type_idx: usize, id: PieceId, quantity: usize, r: f64) -> Self {
        let area = PI * r * r;
        let pole = Pole { x: 0.0, y: 0.0, r };
        let tpl = PoseTemplate {
            rot_rad: 0.0,
            local_pts: Vec::new(),
            poles: vec![pole],
            rel_bbox: [-r, -r, r, r],
            min_dim: 2.0 * r,
        };
        Self {
            type_idx,
            id,
            quantity,
            radius: Some(r),
            pivot: [0.0, 0.0],
            local_verts: Vec::new(),
            base_poles: vec![pole],
            n_ff_poles: 1,
            convex_hull_area: area,
            diameter: 2.0 * r,
            min_dim: 2.0 * r,
            templates: vec![tpl],
        }
    }
}

#[derive(Clone)]
struct PlacedGeom {
    type_idx: usize,
    dt: Transform2D,
    pts: Vec<[f64; 2]>,
    poles: Vec<Pole>,
    bbox: BBox,
    edge_boxes: EdgeBoxes,
}

fn build_placed_geom(proto: &SepItemProto, dt: Transform2D) -> PlacedGeom {
    if let Some(r) = proto.radius {
        let poles = vec![Pole {
            x: dt.tx,
            y: dt.ty,
            r,
        }];
        let bbox = [dt.tx - r, dt.ty - r, dt.tx + r, dt.ty + r];
        return PlacedGeom {
            type_idx: proto.type_idx,
            dt,
            pts: Vec::new(),
            poles,
            bbox,
            edge_boxes: EdgeBoxes::new(&[]),
        };
    }
    let (c, s) = (dt.rot_rad.cos(), dt.rot_rad.sin());
    let pts: Vec<[f64; 2]> = proto
        .local_verts
        .iter()
        .map(|&[x, y]| [x * c - y * s + dt.tx, x * s + y * c + dt.ty])
        .collect();
    let poles: Vec<Pole> = proto
        .base_poles
        .iter()
        .map(|p| Pole {
            x: p.x * c - p.y * s + dt.tx,
            y: p.x * s + p.y * c + dt.ty,
            r: p.r,
        })
        .collect();
    let bbox = compute_bbox(&pts);
    let edge_boxes = EdgeBoxes::new(&pts);
    PlacedGeom {
        type_idx: proto.type_idx,
        dt,
        pts,
        poles,
        bbox,
        edge_boxes,
    }
}

#[derive(Clone)]
struct SepLayout {
    l: f64,
    w: f64,
    gap: f64,
    gap_sq: f64,
    items: Vec<PlacedGeom>,
    index: HazardIndex,
}

impl SepLayout {
    fn new(l: f64, w: f64, gap: f64, protos: &[SepItemProto], placements: &[(usize, Transform2D)]) -> Self {
        let mut items = Vec::with_capacity(placements.len());
        let mut index = HazardIndex::default();
        for (idx, &(type_idx, dt)) in placements.iter().enumerate() {
            let g = build_placed_geom(&protos[type_idx], dt);
            index.insert(idx, g.bbox);
            items.push(g);
        }
        Self {
            l,
            w,
            gap,
            gap_sq: gap * gap,
            items,
            index,
        }
    }

    fn move_item(&mut self, idx: usize, proto: &SepItemProto, new_dt: Transform2D) {
        let old_bbox = self.items[idx].bbox;
        self.index.remove(idx, old_bbox);
        let g = build_placed_geom(proto, new_dt);
        self.index.insert(idx, g.bbox);
        self.items[idx] = g;
    }

    fn push_item(&mut self, proto: &SepItemProto, dt: Transform2D) -> usize {
        let idx = self.items.len();
        let g = build_placed_geom(proto, dt);
        self.index.insert(idx, g.bbox);
        self.items.push(g);
        idx
    }

    fn snapshot(&self) -> Vec<(usize, Transform2D)> {
        self.items.iter().map(|g| (g.type_idx, g.dt)).collect()
    }

    fn restore(&mut self, protos: &[SepItemProto], snap: &[(usize, Transform2D)]) {
        self.items.clear();
        self.index = HazardIndex::default();
        for (idx, &(type_idx, dt)) in snap.iter().enumerate() {
            let g = build_placed_geom(&protos[type_idx], dt);
            self.index.insert(idx, g.bbox);
            self.items.push(g);
        }
    }
}

#[inline]
fn overlap_area_proxy(p1s: &[Pole], p2s: &[Pole], epsilon: f64, gap: f64) -> f64 {
    let mut total_overlap = 0.0;
    for p1 in p1s {
        for p2 in p2s {
            let dx = p1.x - p2.x;
            let dy = p1.y - p2.y;
            let dist = (dx * dx + dy * dy).sqrt();
            let pd = (p1.r + p2.r + gap) - dist;
            let pd_decay = if pd >= epsilon {
                pd
            } else {
                (epsilon * epsilon) / (-pd + 2.0 * epsilon)
            };
            total_overlap += pd_decay * p1.r.min(p2.r);
        }
    }
    total_overlap * PI
}

#[inline]
fn quantify_poly_poly(
    p1s: &[Pole],
    proto1: &SepItemProto,
    p2s: &[Pole],
    proto2: &SepItemProto,
    gap: f64,
) -> f64 {
    let epsilon = proto1.diameter.max(proto2.diameter) * OVERLAP_PROXY_EPSILON_DIAM_RATIO;
    let proxy = overlap_area_proxy(p1s, p2s, epsilon, gap) + epsilon * epsilon;
    let pen1 = proto1.convex_hull_area.sqrt();
    let pen2 = proto2.convex_hull_area.sqrt();
    proxy.sqrt() * (pen1 * pen2).sqrt()
}

#[inline]
fn quantify_container(bbox: &BBox, proto: &SepItemProto, l: f64, w: f64) -> f64 {
    let sw = (bbox[2] - bbox[0]).max(1e-6);
    let sh = (bbox[3] - bbox[1]).max(1e-6);
    let s_area = sw * sh;
    let iw = (bbox[2].min(l) - bbox[0].max(0.0)).max(0.0);
    let ih = (bbox[3].min(w) - bbox[1].max(0.0)).max(0.0);
    let overlap = if iw > 0.0 && ih > 0.0 {
        (s_area - iw * ih) + 0.0001 * s_area
    } else {
        let scx = 0.5 * (bbox[0] + bbox[2]);
        let scy = 0.5 * (bbox[1] + bbox[3]);
        let dx = scx - 0.5 * l;
        let dy = scy - 0.5 * w;
        s_area + (dx * dx + dy * dy).sqrt()
    };
    2.0 * overlap.sqrt() * proto.convex_hull_area.sqrt()
}

#[inline]
fn outside_container(bbox: &BBox, l: f64, w: f64) -> bool {
    bbox[0] < 0.0 || bbox[1] < 0.0 || bbox[2] > l || bbox[3] > w
}

#[inline]
fn items_collide_exact(
    a_pts: &[[f64; 2]],
    a_poles: &[Pole],
    a_bbox: &BBox,
    a_proto: &SepItemProto,
    b: &PlacedGeom,
    b_proto: &SepItemProto,
    gap: f64,
    gap_sq: f64,
) -> bool {
    match (a_proto.radius, b_proto.radius) {
        (Some(ra), Some(rb)) => {
            let dx = a_poles[0].x - b.poles[0].x;
            let dy = a_poles[0].y - b.poles[0].y;
            let thresh = ra + rb + gap;
            dx * dx + dy * dy <= thresh * thresh
        }
        (Some(ra), None) => {
            circle_poly_within_dist(a_poles[0].x, a_poles[0].y, ra, &b.pts, &b.bbox, &b.edge_boxes, gap)
        }
        (None, Some(rb)) => {
            // Note: when checking candidate A against placed circle B without A's EdgeBoxes,
            // test B's center against A's edges directly.
            let cx = b.poles[0].x;
            let cy = b.poles[0].y;
            let thresh = rb + gap;
            if cx + thresh < a_bbox[0]
                || cx - thresh > a_bbox[2]
                || cy + thresh < a_bbox[1]
                || cy - thresh > a_bbox[3]
            {
                return false;
            }
            if cx >= a_bbox[0]
                && cx <= a_bbox[2]
                && cy >= a_bbox[1]
                && cy <= a_bbox[3]
                && point_in_polygon(cx, cy, a_pts)
            {
                return true;
            }
            let thresh_sq = thresh * thresh;
            let na = a_pts.len();
            for i in 0..na {
                let p0 = a_pts[i];
                let p1 = a_pts[(i + 1) % na];
                if crate::geom::point_seg_dist_sq(cx, cy, p0[0], p0[1], p1[0], p1[1]) <= thresh_sq {
                    return true;
                }
            }
            false
        }
        (None, None) => {
            let n_aff = a_proto.n_ff_poles.min(a_poles.len());
            let n_bff = b_proto.n_ff_poles.min(b.poles.len());
            poles_within_dist(&a_poles[..n_aff], &b.poles[..n_bff], gap)
                || world_poly_narrow_within_dist(
                    a_pts,
                    a_bbox,
                    &b.pts,
                    &b.bbox,
                    &b.edge_boxes,
                    gap,
                    gap_sq,
                )
        }
    }
}

#[derive(Clone, Copy)]
struct CTEntry {
    loss: f64,
    weight: f64,
}

#[derive(Clone)]
struct CollisionTracker {
    n: usize,
    pair: Vec<CTEntry>,
    cont: Vec<CTEntry>,
    cand_buf: Vec<usize>,
}

impl CollisionTracker {
    fn new(layout: &SepLayout, protos: &[SepItemProto]) -> Self {
        let n = layout.items.len();
        let mut ct = Self {
            n,
            pair: vec![CTEntry { loss: 0.0, weight: 1.0 }; n * n],
            cont: vec![CTEntry { loss: 0.0, weight: 1.0 }; n],
            cand_buf: Vec::with_capacity(64),
        };
        for i in 0..n {
            ct.recompute_item(i, layout, protos);
        }
        ct
    }

    fn recompute_item(&mut self, i: usize, layout: &SepLayout, protos: &[SepItemProto]) {
        let n = self.n;
        for j in 0..n {
            self.pair[i * n + j].loss = 0.0;
            self.pair[j * n + i].loss = 0.0;
        }
        self.cont[i].loss = 0.0;

        let a = &layout.items[i];
        let a_proto = &protos[a.type_idx];
        if outside_container(&a.bbox, layout.l, layout.w) {
            self.cont[i].loss = quantify_container(&a.bbox, a_proto, layout.l, layout.w);
        }

        let q = [
            a.bbox[0] - layout.gap,
            a.bbox[1] - layout.gap,
            a.bbox[2] + layout.gap,
            a.bbox[3] + layout.gap,
        ];
        self.cand_buf.clear();
        layout.index.any_overlapping(q, |j| {
            if j != i {
                self.cand_buf.push(j);
            }
            false
        });

        for &j in &self.cand_buf {
            let b = &layout.items[j];
            let b_proto = &protos[b.type_idx];
            if items_collide_exact(
                &a.pts,
                &a.poles,
                &a.bbox,
                a_proto,
                b,
                b_proto,
                layout.gap,
                layout.gap_sq,
            ) {
                let loss = quantify_poly_poly(&a.poles, a_proto, &b.poles, b_proto, layout.gap);
                self.pair[i * n + j].loss = loss;
                self.pair[j * n + i].loss = loss;
            }
        }
    }

    fn restore_losses_keep_weights(&mut self, saved: &Self) {
        for (a, b) in self.pair.iter_mut().zip(&saved.pair) {
            a.loss = b.loss;
        }
        for (a, b) in self.cont.iter_mut().zip(&saved.cont) {
            a.loss = b.loss;
        }
    }

    fn update_weights_additive(&mut self, eta: f64, rmax: f64) {
        let n = self.n;
        let mut max_loss = 0.0_f64;
        for c in &self.cont {
            max_loss = max_loss.max(c.loss);
        }
        for i in 0..n {
            for j in (i + 1)..n {
                max_loss = max_loss.max(self.pair[i * n + j].loss);
            }
        }
        if max_loss <= 0.0 {
            return;
        }
        let step = |w: f64, l: f64| if l == 0.0 { 1.0 + GLS_WEIGHT_DECAY * (w - 1.0) } else { w + eta * l / max_loss };
        for c in &mut self.cont {
            c.weight = step(c.weight, c.loss).max(1.0);
        }
        let mut sum = 0.0;
        let mut cnt = 0usize;
        for i in 0..n {
            for j in (i + 1)..n {
                let e = &mut self.pair[i * n + j];
                e.weight = step(e.weight, e.loss).max(1.0);
                if e.weight > 1.0 {
                    sum += e.weight;
                    cnt += 1;
                }
            }
        }
        let cap = if cnt > 0 { (rmax * sum / cnt as f64).max(1.0) } else { GLS_WEIGHT_MAX };
        for i in 0..n {
            for j in (i + 1)..n {
                let w = self.pair[i * n + j].weight.min(cap);
                self.pair[i * n + j].weight = w;
                self.pair[j * n + i].weight = w;
            }
        }
        for c in &mut self.cont {
            c.weight = c.weight.min(cap.max(1.0));
        }
    }

    fn update_weights(&mut self) {
        let mut max_loss = 0.0_f64;
        for c in &self.cont {
            if c.loss > max_loss {
                max_loss = c.loss;
            }
        }
        let n = self.n;
        for i in 0..n {
            for j in (i + 1)..n {
                let l = self.pair[i * n + j].loss;
                if l > max_loss {
                    max_loss = l;
                }
            }
        }
        if max_loss <= 0.0 {
            return;
        }
        for c in &mut self.cont {
            let mult = if c.loss == 0.0 {
                GLS_WEIGHT_DECAY
            } else {
                GLS_WEIGHT_MIN_INC_RATIO
                    + (GLS_WEIGHT_MAX_INC_RATIO - GLS_WEIGHT_MIN_INC_RATIO) * (c.loss / max_loss)
            };
            c.weight = (c.weight * mult).clamp(1.0, GLS_WEIGHT_MAX);
        }
        for i in 0..n {
            for j in (i + 1)..n {
                let e = &mut self.pair[i * n + j];
                let mult = if e.loss == 0.0 {
                    GLS_WEIGHT_DECAY
                } else {
                    GLS_WEIGHT_MIN_INC_RATIO
                        + (GLS_WEIGHT_MAX_INC_RATIO - GLS_WEIGHT_MIN_INC_RATIO) * (e.loss / max_loss)
                };
                let w = (e.weight * mult).clamp(1.0, GLS_WEIGHT_MAX);
                e.weight = w;
                self.pair[j * n + i].weight = w;
            }
        }
    }

    #[inline]
    fn get_loss(&self, i: usize) -> f64 {
        let n = self.n;
        let row = &self.pair[i * n..(i + 1) * n];
        let mut s = self.cont[i].loss;
        for e in row {
            s += e.loss;
        }
        s
    }

    fn total_loss(&self) -> f64 {
        let mut s: f64 = self.cont.iter().map(|c| c.loss).sum();
        let n = self.n;
        for i in 0..n {
            for j in (i + 1)..n {
                s += self.pair[i * n + j].loss;
            }
        }
        s
    }

    #[allow(dead_code)]
    fn total_weighted_loss(&self) -> f64 {
        let mut s: f64 = self.cont.iter().map(|c| c.loss * c.weight).sum();
        let n = self.n;
        for i in 0..n {
            for j in (i + 1)..n {
                let e = self.pair[i * n + j];
                s += e.loss * e.weight;
            }
        }
        s
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum SampleEval {
    Clear { loss: f64 },
    Collision { loss: f64 },
    Invalid,
}

impl Eq for SampleEval {}

impl Ord for SampleEval {
    fn cmp(&self, other: &Self) -> Ordering {
        match (self, other) {
            (SampleEval::Invalid, SampleEval::Invalid) => Ordering::Equal,
            (SampleEval::Invalid, _) => Ordering::Greater,
            (_, SampleEval::Invalid) => Ordering::Less,
            (SampleEval::Collision { .. }, SampleEval::Clear { .. }) => Ordering::Greater,
            (SampleEval::Clear { .. }, SampleEval::Collision { .. }) => Ordering::Less,
            (SampleEval::Collision { loss: a }, SampleEval::Collision { loss: b })
            | (SampleEval::Clear { loss: a }, SampleEval::Clear { loss: b }) => a.total_cmp(b),
        }
    }
}

impl PartialOrd for SampleEval {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

struct BestSamples {
    size: usize,
    samples: Vec<(Transform2D, SampleEval)>,
    unique_thresh: f64,
}

impl BestSamples {
    fn new(size: usize, unique_thresh: f64) -> Self {
        Self {
            size: size.max(1),
            samples: Vec::with_capacity(size + 1),
            unique_thresh,
        }
    }

    fn upper_bound(&self) -> SampleEval {
        if let Some((_, eval)) = self.samples.get(self.size - 1) {
            *eval
        } else {
            SampleEval::Invalid
        }
    }

    fn report(&mut self, dt: Transform2D, eval: SampleEval) {
        if eval >= self.upper_bound() {
            return;
        }
        let any_sim = self
            .samples
            .iter()
            .any(|(d, _)| dtransfs_similar(*d, dt, self.unique_thresh));
        if !any_sim {
            if self.samples.len() == self.size {
                self.samples.pop();
            }
            self.samples.push((dt, eval));
            self.samples.sort_by(|a, b| a.1.cmp(&b.1));
        } else {
            let better_all = self
                .samples
                .iter()
                .filter(|(d, _)| dtransfs_similar(*d, dt, self.unique_thresh))
                .all(|(_, se)| eval < *se);
            if better_all {
                self.samples
                    .retain(|(d, _)| !dtransfs_similar(*d, dt, self.unique_thresh));
                self.samples.push((dt, eval));
                self.samples.sort_by(|a, b| a.1.cmp(&b.1));
            }
        }
    }

    fn best(&self) -> Option<(Transform2D, SampleEval)> {
        self.samples.first().copied()
    }
}

#[inline]
fn dtransfs_similar(a: Transform2D, b: Transform2D, thresh: f64) -> bool {
    if (a.tx - b.tx).abs() < thresh && (a.ty - b.ty).abs() < thresh {
        let mut da = (a.rot_rad - b.rot_rad).rem_euclid(2.0 * PI);
        if da > PI {
            da = 2.0 * PI - da;
        }
        da < 1.0_f64.to_radians()
    } else {
        false
    }
}

struct SamplerEntry {
    tpl_idx: usize,
    rot_rad: f64,
    x_lo: f64,
    x_hi: f64,
    y_lo: f64,
    y_hi: f64,
}

struct UniformSampler {
    entries: Vec<SamplerEntry>,
}

impl UniformSampler {
    fn new(sample_bbox: BBox, proto: &SepItemProto, l: f64, w: f64) -> Option<Self> {
        let mut entries = Vec::with_capacity(proto.templates.len());
        for (tpl_idx, tpl) in proto.templates.iter().enumerate() {
            let cx_lo = -tpl.rel_bbox[0];
            let cx_hi = l - tpl.rel_bbox[2];
            let cy_lo = -tpl.rel_bbox[1];
            let cy_hi = w - tpl.rel_bbox[3];
            if cx_lo > cx_hi || cy_lo > cy_hi {
                continue;
            }
            let x_lo = cx_lo.max(sample_bbox[0]);
            let x_hi = cx_hi.min(sample_bbox[2]);
            let y_lo = cy_lo.max(sample_bbox[1]);
            let y_hi = cy_hi.min(sample_bbox[3]);
            if x_lo <= x_hi && y_lo <= y_hi {
                entries.push(SamplerEntry {
                    tpl_idx,
                    rot_rad: tpl.rot_rad,
                    x_lo,
                    x_hi,
                    y_lo,
                    y_hi,
                });
            }
        }
        if entries.is_empty() {
            None
        } else {
            Some(Self { entries })
        }
    }

    #[inline]
    fn sample(&self, rng: &mut SepRng) -> (Transform2D, Option<usize>) {
        let e = &self.entries[rng.range_usize(self.entries.len())];
        let tx = rng.range_f64(e.x_lo, e.x_hi);
        let ty = rng.range_f64(e.y_lo, e.y_hi);
        (
            Transform2D {
                rot_rad: e.rot_rad,
                tx,
                ty,
            },
            Some(e.tpl_idx),
        )
    }
}

struct SepEvaluator<'a> {
    layout: &'a SepLayout,
    protos: &'a [SepItemProto],
    proto: &'a SepItemProto,
    ct: Option<&'a CollisionTracker>,
    ignore_idx: Option<usize>,
    // Cached local rotation to avoid trig + rotating vertices on translational CD steps.
    cached_rot: f64,
    cached_local_pts: Vec<[f64; 2]>,
    cached_local_poles: Vec<Pole>,
    // Reusable scratch buffers for zero-alloc candidate checks.
    cand_pts: Vec<[f64; 2]>,
    cand_poles: Vec<Pole>,
    overlap_indices: Vec<usize>,
    visited_gen: Vec<u32>,
    gen: u32,
    n_evals: usize,
}

impl<'a> SepEvaluator<'a> {
    fn new(
        layout: &'a SepLayout,
        protos: &'a [SepItemProto],
        proto: &'a SepItemProto,
        ct: Option<&'a CollisionTracker>,
        ignore_idx: Option<usize>,
    ) -> Self {
        let n_items = layout.items.len();
        Self {
            layout,
            protos,
            proto,
            ct,
            ignore_idx,
            cached_rot: f64::NAN,
            cached_local_pts: vec![[0.0, 0.0]; proto.local_verts.len()],
            cached_local_poles: vec![Pole { x: 0.0, y: 0.0, r: 0.0 }; proto.base_poles.len()],
            cand_pts: Vec::with_capacity(proto.local_verts.len()),
            cand_poles: Vec::with_capacity(proto.base_poles.len()),
            overlap_indices: Vec::with_capacity(32),
            visited_gen: vec![0; n_items],
            gen: 0,
            n_evals: 0,
        }
    }

    fn prepare_local(&mut self, rot_rad: f64, tpl_hint: Option<usize>) {
        if (self.cached_rot - rot_rad).abs() < 1e-12 {
            return;
        }
        if let Some(ti) = tpl_hint {
            let tpl = &self.proto.templates[ti];
            if (tpl.rot_rad - rot_rad).abs() < 1e-12 {
                self.cached_local_pts.copy_from_slice(&tpl.local_pts);
                self.cached_local_poles.copy_from_slice(&tpl.poles);
                self.cached_rot = rot_rad;
                return;
            }
        }
        let (c, s) = (rot_rad.cos(), rot_rad.sin());
        for (dst, &[x, y]) in self.cached_local_pts.iter_mut().zip(&self.proto.local_verts) {
            *dst = [x * c - y * s, x * s + y * c];
        }
        for (dst, src) in self.cached_local_poles.iter_mut().zip(&self.proto.base_poles) {
            *dst = Pole {
                x: src.x * c - src.y * s,
                y: src.x * s + src.y * c,
                r: src.r,
            };
        }
        self.cached_rot = rot_rad;
    }

    fn evaluate(
        &mut self,
        dt: Transform2D,
        tpl_hint: Option<usize>,
        upper_bound: Option<SampleEval>,
    ) -> SampleEval {
        self.n_evals += 1;
        let loss_bound = match upper_bound {
            Some(SampleEval::Collision { loss }) => loss,
            Some(SampleEval::Clear { .. }) => 0.0,
            _ => f64::INFINITY,
        };

        let mut total_loss = 0.0;
        let cand_bbox: BBox;

        if let Some(r) = self.proto.radius {
            self.cand_pts.clear();
            self.cand_poles.clear();
            self.cand_poles.push(Pole {
                x: dt.tx,
                y: dt.ty,
                r,
            });
            cand_bbox = [dt.tx - r, dt.ty - r, dt.tx + r, dt.ty + r];
        } else {
            self.prepare_local(dt.rot_rad, tpl_hint);
            self.cand_pts.clear();
            let mut min_x = f64::INFINITY;
            let mut min_y = f64::INFINITY;
            let mut max_x = f64::NEG_INFINITY;
            let mut max_y = f64::NEG_INFINITY;
            for &[lx, ly] in &self.cached_local_pts {
                let wx = lx + dt.tx;
                let wy = ly + dt.ty;
                if wx < min_x {
                    min_x = wx;
                }
                if wy < min_y {
                    min_y = wy;
                }
                if wx > max_x {
                    max_x = wx;
                }
                if wy > max_y {
                    max_y = wy;
                }
                self.cand_pts.push([wx, wy]);
            }
            self.cand_poles.clear();
            for p in &self.cached_local_poles {
                self.cand_poles.push(Pole {
                    x: p.x + dt.tx,
                    y: p.y + dt.ty,
                    r: p.r,
                });
            }
            cand_bbox = [min_x, min_y, max_x, max_y];
        }

        if outside_container(&cand_bbox, self.layout.l, self.layout.w) {
            let cw = match (self.ct, self.ignore_idx) {
                (Some(ct), Some(idx)) => ct.cont[idx].weight,
                _ => 1.0,
            };
            total_loss += quantify_container(&cand_bbox, self.proto, self.layout.l, self.layout.w) * cw;
            if total_loss > loss_bound {
                return SampleEval::Invalid;
            }
        }

        let query = [
            cand_bbox[0] - self.layout.gap,
            cand_bbox[1] - self.layout.gap,
            cand_bbox[2] + self.layout.gap,
            cand_bbox[3] + self.layout.gap,
        ];
        self.overlap_indices.clear();
        self.layout.index.any_overlapping(query, |j| {
            if Some(j) != self.ignore_idx {
                self.overlap_indices.push(j);
            }
            false
        });

        self.gen = self.gen.wrapping_add(1);
        let gen = self.gen;
        let mut any_collision = total_loss > 0.0;

        // Pass 1: fail-fast surrogate poles check (and exact circle checks).
        if self.proto.radius.is_none() {
            let a_ff = &self.cand_poles[..self.proto.n_ff_poles.min(self.cand_poles.len())];
            for &j in &self.overlap_indices {
                let b = &self.layout.items[j];
                let b_proto = &self.protos[b.type_idx];
                if b_proto.radius.is_some() {
                    continue;
                }
                let b_ff = &b.poles[..b_proto.n_ff_poles.min(b.poles.len())];
                if poles_within_dist(a_ff, b_ff, self.layout.gap) {
                    self.visited_gen[j] = gen;
                    any_collision = true;
                    let w = match (self.ct, self.ignore_idx) {
                        (Some(ct), Some(idx)) => ct.pair[idx * ct.n + j].weight,
                        _ => 1.0,
                    };
                    total_loss +=
                        quantify_poly_poly(&self.cand_poles, self.proto, &b.poles, b_proto, self.layout.gap)
                            * w;
                    if total_loss > loss_bound {
                        return SampleEval::Invalid;
                    }
                }
            }
        }

        // Pass 2: exact narrow-phase edge & containment check for remaining overlapping bboxes.
        for &j in &self.overlap_indices {
            if self.visited_gen[j] == gen {
                continue;
            }
            let b = &self.layout.items[j];
            let b_proto = &self.protos[b.type_idx];
            let hit = match (self.proto.radius, b_proto.radius) {
                (Some(ra), Some(rb)) => {
                    let dx = self.cand_poles[0].x - b.poles[0].x;
                    let dy = self.cand_poles[0].y - b.poles[0].y;
                    let thresh = ra + rb + self.layout.gap;
                    dx * dx + dy * dy <= thresh * thresh
                }
                (Some(ra), None) => circle_poly_within_dist(
                    self.cand_poles[0].x,
                    self.cand_poles[0].y,
                    ra,
                    &b.pts,
                    &b.bbox,
                    &b.edge_boxes,
                    self.layout.gap,
                ),
                (None, Some(_)) => items_collide_exact(
                    &self.cand_pts,
                    &self.cand_poles,
                    &cand_bbox,
                    self.proto,
                    b,
                    b_proto,
                    self.layout.gap,
                    self.layout.gap_sq,
                ),
                (None, None) => world_poly_narrow_within_dist(
                    &self.cand_pts,
                    &cand_bbox,
                    &b.pts,
                    &b.bbox,
                    &b.edge_boxes,
                    self.layout.gap,
                    self.layout.gap_sq,
                ),
            };
            if hit {
                any_collision = true;
                let w = match (self.ct, self.ignore_idx) {
                    (Some(ct), Some(idx)) => ct.pair[idx * ct.n + j].weight,
                    _ => 1.0,
                };
                total_loss +=
                    quantify_poly_poly(&self.cand_poles, self.proto, &b.poles, b_proto, self.layout.gap)
                        * w;
                if total_loss > loss_bound {
                    return SampleEval::Invalid;
                }
            }
        }

        if !any_collision {
            SampleEval::Clear { loss: 0.0 }
        } else {
            SampleEval::Collision { loss: total_loss }
        }
    }
}

#[derive(Clone, Copy)]
enum CDAxis {
    Horizontal,
    Vertical,
    ForwardDiag,
    BackwardDiag,
    Wiggle,
}

impl CDAxis {
    fn random(rng: &mut SepRng, wiggle: bool) -> Self {
        let hi = if wiggle { 6 } else { 4 };
        match rng.range_usize(hi) {
            0 => CDAxis::Horizontal,
            1 => CDAxis::Vertical,
            2 => CDAxis::ForwardDiag,
            3 => CDAxis::BackwardDiag,
            _ => CDAxis::Wiggle,
        }
    }
}

struct CDConfig {
    t_step_init: f64,
    t_step_limit: f64,
    r_step_init: f64,
    r_step_limit: f64,
    wiggle: bool,
}

fn refine_coord_desc(
    init_dt: Transform2D,
    init_eval: SampleEval,
    evaluator: &mut SepEvaluator<'_>,
    cfg: CDConfig,
    rng: &mut SepRng,
) -> (Transform2D, SampleEval) {
    let mut pos = init_dt;
    let mut eval = init_eval;
    let mut axis = CDAxis::random(rng, cfg.wiggle);
    let mut sx = cfg.t_step_init;
    let mut sy = cfg.t_step_init;
    let mut sr = cfg.r_step_init;
    let mut steps = 0usize;

    while !(sx < cfg.t_step_limit && sy < cfg.t_step_limit && (sr < cfg.r_step_limit || !cfg.wiggle))
        && steps < 400
    {
        steps += 1;
        let cands = match axis {
            CDAxis::Horizontal => [
                Transform2D { tx: pos.tx + sx, ..pos },
                Transform2D { tx: pos.tx - sx, ..pos },
            ],
            CDAxis::Vertical => [
                Transform2D { ty: pos.ty + sy, ..pos },
                Transform2D { ty: pos.ty - sy, ..pos },
            ],
            CDAxis::ForwardDiag => [
                Transform2D { tx: pos.tx + sx, ty: pos.ty + sy, ..pos },
                Transform2D { tx: pos.tx - sx, ty: pos.ty - sy, ..pos },
            ],
            CDAxis::BackwardDiag => [
                Transform2D { tx: pos.tx - sx, ty: pos.ty + sy, ..pos },
                Transform2D { tx: pos.tx + sx, ty: pos.ty - sy, ..pos },
            ],
            CDAxis::Wiggle => [
                Transform2D { rot_rad: pos.rot_rad + sr, ..pos },
                Transform2D { rot_rad: pos.rot_rad - sr, ..pos },
            ],
        };
        let e0 = evaluator.evaluate(cands[0], None, Some(eval));
        let bound1 = if e0 < eval { e0 } else { eval };
        let e1 = evaluator.evaluate(cands[1], None, Some(bound1));
        let (best_c, best_e) = if e0 <= e1 { (cands[0], e0) } else { (cands[1], e1) };

        let better = best_e < eval;
        let worse = best_e > eval;
        if !worse {
            pos = best_c;
            eval = best_e;
        }
        let mult = if better { CD_STEP_SUCCESS } else { CD_STEP_FAIL };
        match axis {
            CDAxis::Horizontal => sx *= mult,
            CDAxis::Vertical => sy *= mult,
            CDAxis::ForwardDiag | CDAxis::BackwardDiag => {
                let sm = mult.sqrt();
                sx *= sm;
                sy *= sm;
            }
            CDAxis::Wiggle => sr *= mult,
        }
        if !better {
            axis = CDAxis::random(rng, cfg.wiggle);
        }
    }

    (pos, eval)
}

fn search_placement(
    layout: &SepLayout,
    protos: &[SepItemProto],
    type_idx: usize,
    ref_idx: Option<usize>,
    ct: Option<&CollisionTracker>,
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
) -> Option<(Transform2D, SampleEval)> {
    let proto = &protos[type_idx];
    let mut best_samples =
        BestSamples::new(cfg.n_coord_descents, proto.min_dim * UNIQUE_SAMPLE_THRESHOLD);
    let mut evaluator = SepEvaluator::new(layout, protos, proto, ct, ref_idx);
    let sheet_bbox = [0.0, 0.0, layout.l, layout.w];

    if let Some(idx) = ref_idx {
        let dt = layout.items[idx].dt;
        let eval = evaluator.evaluate(dt, None, Some(best_samples.upper_bound()));
        best_samples.report(dt, eval);

        if let Some(focussed) = UniformSampler::new(layout.items[idx].bbox, proto, layout.l, layout.w)
        {
            for _ in 0..cfg.n_focussed_samples {
                let (dt, tpl_idx) = focussed.sample(rng);
                let eval = evaluator.evaluate(dt, tpl_idx, Some(best_samples.upper_bound()));
                best_samples.report(dt, eval);
            }
        }
    }

    if let Some(cont_sampler) = UniformSampler::new(sheet_bbox, proto, layout.l, layout.w) {
        for _ in 0..cfg.n_container_samples {
            let (dt, tpl_idx) = cont_sampler.sample(rng);
            let eval = evaluator.evaluate(dt, tpl_idx, Some(best_samples.upper_bound()));
            best_samples.report(dt, eval);
        }
    }

    let wiggle = proto.radius.is_none();
    let pre_cfg = CDConfig {
        t_step_init: proto.min_dim * PRE_REFINE_CD_TL_RATIOS.0,
        t_step_limit: proto.min_dim * PRE_REFINE_CD_TL_RATIOS.1,
        r_step_init: PRE_REFINE_CD_R_STEPS.0,
        r_step_limit: PRE_REFINE_CD_R_STEPS.1,
        wiggle,
    };
    let final_cfg = CDConfig {
        t_step_init: proto.min_dim * SND_REFINE_CD_TL_RATIOS.0,
        t_step_limit: proto.min_dim * SND_REFINE_CD_TL_RATIOS.1,
        r_step_init: SND_REFINE_CD_R_STEPS.0,
        r_step_limit: SND_REFINE_CD_R_STEPS.1,
        wiggle,
    };

    let starts = best_samples.samples.clone();
    for (dt, eval) in starts {
        let (d_dt, d_eval) = refine_coord_desc(dt, eval, &mut evaluator, CDConfig { ..pre_cfg }, rng);
        best_samples.report(d_dt, d_eval);
    }

    best_samples
        .best()
        .map(|(dt, eval)| refine_coord_desc(dt, eval, &mut evaluator, final_cfg, rng))
}

fn disrupt_solution(
    layout: &mut SepLayout,
    protos: &[SepItemProto],
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
) {
    let n = layout.items.len();
    if n < 2 {
        return;
    }

    // Identify large items by convex hull area percentile (Algorithm 12 in Sparrow).
    let total_ch: f64 = layout
        .items
        .iter()
        .map(|g| protos[g.type_idx].convex_hull_area)
        .sum();
    let cutoff_area = total_ch * cfg.large_item_ch_percentile;

    let mut ch_areas: Vec<f64> = protos.iter().map(|p| p.convex_hull_area).collect();
    ch_areas.sort_by(|a, b| b.total_cmp(a));
    let mut accum = 0.0;
    let mut cutoff = 0.0;
    for p_ch in ch_areas {
        for g in &layout.items {
            if (protos[g.type_idx].convex_hull_area - p_ch).abs() < 1e-9 {
                accum += p_ch;
            }
        }
        cutoff = p_ch;
        if accum > cutoff_area {
            break;
        }
    }

    let large_idxs: Vec<usize> = (0..n)
        .filter(|&i| protos[layout.items[i].type_idx].convex_hull_area >= cutoff - 1e-9)
        .collect();
    let idx1 = large_idxs[rng.range_usize(large_idxs.len())];
    let p1 = &protos[layout.items[idx1].type_idx];

    let diff_large: Vec<usize> = large_idxs
        .iter()
        .copied()
        .filter(|&j| {
            if j == idx1 {
                return false;
            }
            let p2 = &protos[layout.items[j].type_idx];
            (p1.convex_hull_area - p2.convex_hull_area).abs() > p1.convex_hull_area * 0.01
                || (p1.diameter - p2.diameter).abs() > p1.diameter * 0.01
        })
        .collect();
    let idx2 = if !diff_large.is_empty() {
        diff_large[rng.range_usize(diff_large.len())]
    } else {
        let mut j = rng.range_usize(n - 1);
        if j >= idx1 {
            j += 1;
        }
        j
    };

    let dt1_old = layout.items[idx1].dt;
    let dt2_old = layout.items[idx2].dt;
    let t1_idx = layout.items[idx1].type_idx;
    let t2_idx = layout.items[idx2].type_idx;

    layout.move_item(idx1, &protos[t1_idx], dt2_old);
    layout.move_item(idx2, &protos[t2_idx], dt1_old);

    // Move items whose POI (first pole) is contained by either swapped item into the freed space.
    for &(swapped_idx, old_dt, new_dt, other_idx) in
        &[(idx1, dt1_old, dt2_old, idx2), (idx2, dt2_old, dt1_old, idx1)]
    {
        let mut contained = Vec::new();
        let sw_bbox = layout.items[swapped_idx].bbox;
        let sw_pts = &layout.items[swapped_idx].pts;
        let sw_r = protos[layout.items[swapped_idx].type_idx].radius;
        layout.index.any_overlapping(sw_bbox, |k| {
            if k == swapped_idx || k == other_idx {
                return false;
            }
            let poi = layout.items[k].poles[0];
            let inside = if let Some(r) = sw_r {
                let sw_c = layout.items[swapped_idx].poles[0];
                let dx = poi.x - sw_c.x;
                let dy = poi.y - sw_c.y;
                dx * dx + dy * dy <= r * r
            } else {
                point_in_polygon(poi.x, poi.y, sw_pts)
            };
            if inside {
                contained.push(k);
            }
            false
        });

        let d_rot = new_dt.rot_rad - old_dt.rot_rad;
        let (c, s) = ((-d_rot).cos(), (-d_rot).sin());
        for k in contained {
            let k_dt = layout.items[k].dt;
            let dx = k_dt.tx - new_dt.tx;
            let dy = k_dt.ty - new_dt.ty;
            let rx = dx * c - dy * s + old_dt.tx;
            let ry = dx * s + dy * c + old_dt.ty;
            let k_type = layout.items[k].type_idx;
            let clamped_x = rx.clamp(0.0, layout.l);
            let clamped_y = ry.clamp(0.0, layout.w);
            layout.move_item(
                k,
                &protos[k_type],
                Transform2D {
                    rot_rad: k_dt.rot_rad - d_rot,
                    tx: clamped_x,
                    ty: clamped_y,
                },
            );
        }
    }
}

/// Build an `n_sets` initial layout by warm-starting from an existing `base_sets` layout
/// and placing the remaining `(n_sets - base_sets)` sets at minimum-overlap spots.
fn build_warm_start(
    l: f64,
    w: f64,
    gap: f64,
    protos: &[SepItemProto],
    base_placements: &[(usize, Transform2D)],
    add_sets: usize,
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
    deadline: f64,
    t_start: Instant,
) -> Option<SepLayout> {
    let mut layout = SepLayout::new(l, w, gap, protos, base_placements);
    let mut order = Vec::new();
    for _ in 0..add_sets {
        for p in protos {
            for _ in 0..p.quantity {
                order.push(p.type_idx);
            }
        }
    }
    // Place largest items first (convex_hull_area * diameter).
    order.sort_by(|&a, &b| {
        let ka = protos[a].convex_hull_area * protos[a].diameter;
        let kb = protos[b].convex_hull_area * protos[b].diameter;
        kb.total_cmp(&ka)
    });

    for type_idx in order {
        if timed_out(t_start, deadline) {
            return None;
        }
        let Some((dt, _)) = search_placement(&layout, protos, type_idx, None, None, cfg, rng) else {
            return None;
        };
        layout.push_item(&protos[type_idx], dt);
    }
    Some(layout)
}

/// Build a fresh `n_sets` layout using greedy LBF-style placement allowing overlap if needed
/// (or on an extended strip compressed into `[0, L]`).
fn build_fresh_compressed_start(
    l: f64,
    w: f64,
    gap: f64,
    protos: &[SepItemProto],
    n_sets: usize,
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
    deadline: f64,
    t_start: Instant,
) -> Option<SepLayout> {
    let mut order = Vec::new();
    for _ in 0..n_sets {
        for p in protos {
            for _ in 0..p.quantity {
                order.push(p.type_idx);
            }
        }
    }
    // Slightly perturbed largest-first ordering for diversity.
    let mut keyed: Vec<(f64, usize)> = order
        .into_iter()
        .map(|ti| {
            let base = protos[ti].convex_hull_area * protos[ti].diameter;
            let mult = 0.85 + 0.30 * rng.next_f64();
            (base * mult, ti)
        })
        .collect();
    keyed.sort_by(|a, b| b.0.total_cmp(&a.0));

    // Place items in [0, L] using minimum-overlap SearchPlacement (fast sampler budget).
    let fast_cfg = SparrowSepConfig {
        n_container_samples: (cfg.n_container_samples / 2).max(20),
        n_focussed_samples: 0,
        n_coord_descents: 1,
        ..cfg.clone()
    };
    let mut layout = SepLayout::new(l, w, gap, protos, &[]);
    for (_, type_idx) in keyed {
        if timed_out(t_start, deadline) {
            return None;
        }
        let Some((dt, _)) = search_placement(&layout, protos, type_idx, None, None, &fast_cfg, rng)
        else {
            return None;
        };
        layout.push_item(&protos[type_idx], dt);
    }
    Some(layout)
}

/// Large-item mask: types whose convex hull area is in the top share `pct` of the total hull area.
fn large_type_mask(protos: &[SepItemProto], pct: f64) -> Vec<bool> {
    let mut idx: Vec<usize> = (0..protos.len()).collect();
    idx.sort_by(|&a, &b| protos[b].convex_hull_area.total_cmp(&protos[a].convex_hull_area));
    let total: f64 = protos.iter().map(|p| p.convex_hull_area * p.quantity as f64).sum();
    let mut acc = 0.0;
    let mut mask = vec![false; protos.len()];
    for i in idx {
        mask[i] = true;
        acc += protos[i].convex_hull_area * protos[i].quantity as f64;
        if acc >= pct * total {
            break;
        }
    }
    mask
}

fn insert_items(
    layout: &mut SepLayout,
    protos: &[SepItemProto],
    mut types: Vec<usize>,
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
    deadline: f64,
    t_start: Instant,
) -> bool {
    types.sort_by(|&a, &b| {
        (protos[b].convex_hull_area * protos[b].diameter).total_cmp(&(protos[a].convex_hull_area * protos[a].diameter))
    });
    for ti in types {
        if timed_out(t_start, deadline) {
            return false;
        }
        let Some((dt, _)) = search_placement(layout, protos, ti, None, None, cfg, rng) else {
            return false;
        };
        layout.push_item(&protos[ti], dt);
    }
    true
}

/// Two-tier start: separate the large items of all `target_sets` sets alone, then add every small item.
#[allow(clippy::too_many_arguments)]
fn build_two_tier_start(
    l: f64,
    w: f64,
    protos: &[SepItemProto],
    base: &[(usize, Transform2D)],
    add_sets: usize,
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
    deadline: f64,
    t_start: Instant,
) -> Option<SepLayout> {
    let large = large_type_mask(protos, cfg.large_item_ch_percentile);
    let base_large: Vec<(usize, Transform2D)> = base.iter().copied().filter(|(t, _)| large[*t]).collect();
    let mut layout = SepLayout::new(l, w, cfg.sep_gap, protos, &base_large);
    let mut new_large = Vec::new();
    for _ in 0..add_sets {
        for p in protos {
            if large[p.type_idx] {
                for _ in 0..p.quantity {
                    new_large.push(p.type_idx);
                }
            }
        }
    }
    if !insert_items(&mut layout, protos, new_large, cfg, rng, deadline, t_start) {
        return None;
    }
    // Stage A: separate the large skeleton with at most half of the remaining time.
    let now = t_start.elapsed().as_secs_f64();
    let stage_dl = now + 0.5 * (deadline - now).max(0.0);
    let mut ct = CollisionTracker::new(&layout, protos);
    let (snap, _) = separate_until_feasible_or_stuck(&mut layout, &mut ct, protos, cfg, rng, stage_dl, t_start);
    layout.restore(protos, &snap);
    // Stage B: add all small items (those of the base sets too, since they were removed).
    let mut small = Vec::new();
    for (t, _) in base.iter() {
        if !large[*t] {
            small.push(*t);
        }
    }
    for _ in 0..add_sets {
        for p in protos {
            if !large[p.type_idx] {
                for _ in 0..p.quantity {
                    small.push(p.type_idx);
                }
            }
        }
    }
    if !insert_items(&mut layout, protos, small, cfg, rng, deadline, t_start) {
        return None;
    }
    Some(layout)
}

/// Ruin-and-recreate: remove every item whose bbox centre lies in a random window covering `frac` of the
/// sheet (centred on a high-loss item when the tracker is given), then reinsert them largest-first.
fn build_ruin_recreate(
    l: f64,
    w: f64,
    protos: &[SepItemProto],
    snap: &[(usize, Transform2D)],
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
    deadline: f64,
    t_start: Instant,
) -> Option<SepLayout> {
    let full = SepLayout::new(l, w, cfg.sep_gap, protos, snap);
    let n = full.items.len();
    if n == 0 {
        return None;
    }
    let frac = cfg.rr_frac.clamp(0.02, 0.9);
    // window with the sheet's aspect ratio
    let ww = l * frac.sqrt();
    let hh = w * frac.sqrt();
    let pick = &full.items[rng.range_usize(n)];
    let cx = 0.5 * (pick.bbox[0] + pick.bbox[2]);
    let cy = 0.5 * (pick.bbox[1] + pick.bbox[3]);
    let x0 = (cx - 0.5 * ww).clamp(0.0, (l - ww).max(0.0));
    let y0 = (cy - 0.5 * hh).clamp(0.0, (w - hh).max(0.0));
    let mut keep = Vec::with_capacity(n);
    let mut removed = Vec::new();
    for (i, it) in full.items.iter().enumerate() {
        let mx = 0.5 * (it.bbox[0] + it.bbox[2]);
        let my = 0.5 * (it.bbox[1] + it.bbox[3]);
        if mx >= x0 && mx <= x0 + ww && my >= y0 && my <= y0 + hh {
            removed.push(it.type_idx);
        } else {
            keep.push(snap[i]);
        }
    }
    if removed.is_empty() {
        return None;
    }
    let mut layout = SepLayout::new(l, w, cfg.sep_gap, protos, &keep);
    if !insert_items(&mut layout, protos, removed, cfg, rng, deadline, t_start) {
        return None;
    }
    Some(layout)
}

fn separate_until_feasible_or_stuck(
    layout: &mut SepLayout,
    ct: &mut CollisionTracker,
    protos: &[SepItemProto],
    cfg: &SparrowSepConfig,
    rng: &mut SepRng,
    deadline: f64,
    t_start: Instant,
) -> (Vec<(usize, Transform2D)>, f64) {
    let mut min_snap = layout.snapshot();
    let mut min_loss = ct.total_loss();
    if min_loss == 0.0 {
        return (min_snap, 0.0);
    }
    let mut min_ct = ct.clone();
    let n = layout.items.len();
    let mut order: Vec<usize> = (0..n).collect();
    let mut n_strikes = 0usize;

    let dbg = std::env::var_os("XEP_DEBUG_SEP").is_some();
    let swap_enabled = std::env::var("XEP_SWAP").map(|v| v == "1").unwrap_or(false);
    let mut n_iter_total = 0usize;
    let t_round = t_start.elapsed().as_secs_f64();
    let mut loss_hist: Vec<(f64, f64)> = vec![(t_round, min_loss)];
    let stalled = |hist: &Vec<(f64, f64)>, now_loss: f64| -> bool {
        let win = cfg.round_stall_seconds;
        if win <= 0.0 {
            return false;
        }
        let now = t_start.elapsed().as_secs_f64();
        if now - t_round < win {
            return false;
        }
        // best loss as it stood `win` seconds ago
        let then = hist.iter().rev().find(|(t, _)| *t <= now - win).map(|(_, l)| *l).unwrap_or(now_loss);
        now_loss > then * (1.0 - cfg.round_stall_gain)
    };

    while n_strikes < cfg.strike_limit && !timed_out(t_start, deadline) && !stalled(&loss_hist, min_loss) {
        let mut n_no_imprv = 0usize;
        let initial_strike_loss = ct.total_loss();

        while n_no_imprv < cfg.iter_no_imprv_limit && !timed_out(t_start, deadline) && !stalled(&loss_hist, min_loss) {
            n_iter_total += 1;
            rng.shuffle(&mut order);
            let mut moved_any = false;

            for &idx in &order {
                if timed_out(t_start, deadline) {
                    break;
                }
                if ct.get_loss(idx) <= 0.0 {
                    continue;
                }
                let type_idx = layout.items[idx].type_idx;
                if let Some((new_dt, _)) =
                    search_placement(layout, protos, type_idx, Some(idx), Some(ct), cfg, rng)
                {
                    layout.move_item(idx, &protos[type_idx], new_dt);
                    ct.recompute_item(idx, layout, protos);
                    moved_any = true;
                }
            }

            let loss = ct.total_loss();
            if loss == 0.0 {
                if dbg {
                    eprintln!("[SEP] solved at iter={n_iter_total} strike={n_strikes} t={:.2}s", t_start.elapsed().as_secs_f64());
                }
                return (layout.snapshot(), 0.0);
            } else if loss < min_loss {
                if loss < min_loss * 0.98 {
                    n_no_imprv = 0;
                }
                min_snap = layout.snapshot();
                min_ct = ct.clone();
                min_loss = loss;
                loss_hist.push((t_start.elapsed().as_secs_f64(), min_loss));
            } else {
                n_no_imprv += 1;
            }
            if !moved_any {
                break;
            }
            if cfg.gls_additive {
                ct.update_weights_additive(cfg.gls_eta, cfg.gls_rmax);
            } else {
                ct.update_weights();
            }
        }
        if dbg {
            eprintln!(
                "[SEP] strike_end strike={n_strikes} iters={n_iter_total} min_loss={min_loss:.2} t={:.2}s",
                t_start.elapsed().as_secs_f64()
            );
        }

        if initial_strike_loss * 0.98 <= min_loss {
            n_strikes += 1;
        } else {
            n_strikes = 0;
        }
        layout.restore(protos, &min_snap);
        ct.restore_losses_keep_weights(&min_ct);

        // Swap move (Imamichi, Yagiura, Nagamochi 2009): when a strike makes no progress,
        // exchange the worst colliding item with another item of a different type, then
        // re-place each of the two at its best spot.
        if swap_enabled && initial_strike_loss * 0.98 <= min_loss && n >= 2 {
            let mut worst = 0usize;
            let mut worst_loss = -1.0f64;
            for i in 0..n {
                let l = ct.get_loss(i);
                if l > worst_loss {
                    worst_loss = l;
                    worst = i;
                }
            }
            let t1 = layout.items[worst].type_idx;
            let cands: Vec<usize> = (0..n)
                .filter(|&j| j != worst && layout.items[j].type_idx != t1)
                .collect();
            if worst_loss > 0.0 && !cands.is_empty() {
                let other = cands[rng.range_usize(cands.len())];
                let t2 = layout.items[other].type_idx;
                let dt1 = layout.items[worst].dt;
                let dt2 = layout.items[other].dt;
                layout.move_item(worst, &protos[t1], dt2);
                layout.move_item(other, &protos[t2], dt1);
                ct.recompute_item(worst, layout, protos);
                ct.recompute_item(other, layout, protos);
                for &(idx, t) in &[(worst, t1), (other, t2)] {
                    if let Some((new_dt, _)) =
                        search_placement(layout, protos, t, Some(idx), Some(ct), cfg, rng)
                    {
                        layout.move_item(idx, &protos[t], new_dt);
                        ct.recompute_item(idx, layout, protos);
                    }
                }
                let loss = ct.total_loss();
                if loss == 0.0 {
                    return (layout.snapshot(), 0.0);
                }
                if loss < min_loss {
                    min_snap = layout.snapshot();
                    min_ct = ct.clone();
                    min_loss = loss;
                }
            }
        }
    }

    if dbg && min_loss > 0.0 && !timed_out(t_start, deadline) && stalled(&loss_hist, min_loss) {
        eprintln!("[STALL] round restart min_loss={min_loss:.2} t={:.2}s", t_start.elapsed().as_secs_f64());
    }
    (min_snap, min_loss)
}

fn verify_exact_feasible(layout: &SepLayout, protos: &[SepItemProto]) -> bool {
    let n = layout.items.len();
    for i in 0..n {
        let a = &layout.items[i];
        let a_proto = &protos[a.type_idx];
        if outside_container(&a.bbox, layout.l, layout.w) {
            return false;
        }
        for j in (i + 1)..n {
            let b = &layout.items[j];
            let b_proto = &protos[b.type_idx];
            if items_collide_exact(
                &a.pts,
                &a.poles,
                &a.bbox,
                a_proto,
                b,
                b_proto,
                layout.gap,
                layout.gap_sq,
            ) {
                return false;
            }
        }
    }
    true
}

pub fn snap_to_output(
    protos: &[SepItemProto],
    snap: &[(usize, Transform2D)],
    n_sets: usize,
    l: f64,
    w: f64,
) -> (OutputData, f64) {
    let mut by_type: Vec<Vec<usize>> = vec![Vec::new(); protos.len()];
    for (idx, &(ti, _)) in snap.iter().enumerate() {
        by_type[ti].push(idx);
    }

    let mut placements = Vec::with_capacity(snap.len());
    let mut used_len = 0.0_f64;

    for set_id in 1..=n_sets {
        for p in protos {
            for _ in 0..p.quantity {
                let idx = by_type[p.type_idx].pop().expect("exact set item count");
                let (_, dt) = snap[idx];
                if let Some(r) = p.radius {
                    let cx = dt.tx.clamp(r, l - r);
                    let cy = dt.ty.clamp(r, w - r);
                    used_len = used_len.max(cx + r);
                    placements.push(PlacementOutput {
                        set_id,
                        piece_id: p.id.clone(),
                        vertices: None,
                        center: Some([cx, cy]),
                    });
                } else {
                    let (c, s) = (dt.rot_rad.cos(), dt.rot_rad.sin());
                    let verts: Vec<[f64; 2]> = p
                        .local_verts
                        .iter()
                        .map(|&[lx, ly]| [lx * c - ly * s + dt.tx, lx * s + ly * c + dt.ty])
                        .collect();
                    for &[vx, _] in &verts {
                        used_len = used_len.max(vx);
                    }
                    placements.push(PlacementOutput {
                        set_id,
                        piece_id: p.id.clone(),
                        vertices: Some(verts),
                        center: None,
                    });
                }
            }
        }
    }

    (OutputData { placements }, used_len)
}

pub struct SepSqueezeOutcome {
    pub sets: usize,
    pub used_len: f64,
    pub output: OutputData,
    pub sep_rounds: usize,
}


#[inline]
fn timed_out(t_start: Instant, deadline: f64) -> bool {
    SEP_CANCEL.load(AtOrd::Relaxed) || t_start.elapsed().as_secs_f64() >= deadline
}

static SEP_CANCEL: AtomicBool = AtomicBool::new(false);

#[allow(clippy::too_many_arguments)]
fn solve_target<F>(
    l: f64,
    w: f64,
    protos: &[SepItemProto],
    cfg: &SparrowSepConfig,
    cur_snap: &[(usize, Transform2D)],
    target_sets: usize,
    add_sets: usize,
    target_deadline: f64,
    t_start: Instant,
    seed: u64,
    lbf_seed_fn: &F,
) -> (Option<Vec<(usize, Transform2D)>>, usize)
where
    F: Fn(usize, u64) -> Option<Vec<(usize, Transform2D)>>,
{
    let mut rng = SepRng::new(seed);
    let mut total_rounds = 0usize;
    let mut pool: Vec<(Vec<(usize, Transform2D)>, f64)> = Vec::new();
    let mut round = 0usize;
    let mut solved_snap: Option<Vec<(usize, Transform2D)>> = None;
    while !timed_out(t_start, target_deadline) {
        total_rounds += 1;
        let mut layout_opt = if round == 0 {
            build_warm_start(
                l,
                w,
                cfg.sep_gap,
                protos,
                &cur_snap,
                add_sets,
                cfg,
                &mut rng,
                target_deadline,
                t_start,
            )
        } else if cfg.two_tier_every > 0 && round % cfg.two_tier_every == 0 {
            build_two_tier_start(l, w, protos, cur_snap, add_sets, cfg, &mut rng, target_deadline, t_start)
        } else if cfg.rr_every > 0 && !pool.is_empty() && round % cfg.rr_every == 0 {
            let sel = rng.range_usize(pool.len().min(3));
            build_ruin_recreate(l, w, protos, &pool[sel].0, cfg, &mut rng, target_deadline, t_start)
        } else if cfg.lbf_restart_every > 0 && round % cfg.lbf_restart_every == 1 {
            if let Some(seed_snap) = (lbf_seed_fn)(target_sets, rng.next_u64()) {
                Some(SepLayout::new(l, w, cfg.sep_gap, protos, &seed_snap))
            } else {
                build_fresh_compressed_start(
                    l,
                    w,
                    cfg.sep_gap,
                    protos,
                    target_sets,
                    cfg,
                    &mut rng,
                    target_deadline,
                    t_start,
                )
            }
        } else if !pool.is_empty() {
            let sample = (rng.next_normal() * cfg.solution_pool_stddev).abs().min(0.999);
            let sel = (sample * (pool.len() as f64)) as usize;
            let mut lay = SepLayout::new(l, w, cfg.sep_gap, protos, &pool[sel].0);
            disrupt_solution(&mut lay, protos, cfg, &mut rng);
            Some(lay)
        } else if let Some(seed_snap) = (lbf_seed_fn)(target_sets, rng.next_u64()) {
            Some(SepLayout::new(l, w, cfg.sep_gap, protos, &seed_snap))
        } else {
            build_fresh_compressed_start(
                l,
                w,
                cfg.sep_gap,
                protos,
                target_sets,
                cfg,
                &mut rng,
                target_deadline,
                t_start,
            )
        };

        let Some(mut layout) = layout_opt.take() else {
            break;
        };
        let mut ct = CollisionTracker::new(&layout, protos);
        let (cand_snap, min_loss) = separate_until_feasible_or_stuck(
            &mut layout,
            &mut ct,
            protos,
            cfg,
            &mut rng,
            target_deadline,
            t_start,
        );

        if min_loss == 0.0 {
            layout.restore(protos, &cand_snap);
            if verify_exact_feasible(&layout, protos) {
                solved_snap = Some(cand_snap);
                break;
            }
        }
        if std::env::var_os("XEP_DEBUG_SEP").is_some() {
            eprintln!(
                "[EXPL] target_k={target_sets} round={round} min_loss={min_loss:.2} pool={} t={:.2}s",
                pool.len() + 1,
                t_start.elapsed().as_secs_f64()
            );
        }

        let pos = pool.partition_point(|(_, l)| *l <= min_loss);
        pool.insert(pos, (cand_snap, min_loss));
        if pool.len() > 16 {
            pool.truncate(16);
        }
        round += 1;
    }


    if solved_snap.is_some() {
        SEP_CANCEL.store(true, AtOrd::Relaxed);
    }
    (solved_snap, total_rounds)
}

/// Try to squeeze `target_sets` (n+1, then n+2, ...) using Sparrow-style overlap-then-push-out
/// separation until `deadline`. Returns `Some` if at least one extra complete set was packed
/// with zero overlap and clearance >= `cfg.sep_gap`.
pub fn squeeze_extra_sets<F>(
    l: f64,
    w: f64,
    protos: &[SepItemProto],
    base_sets: usize,
    base_transforms: &[(usize, Transform2D)],
    set_area: f64,
    cfg: &SparrowSepConfig,
    seed: u64,
    deadline: f64,
    t_start: Instant,
    lbf_seed_fn: F,
) -> Option<SepSqueezeOutcome>
where
    F: Fn(usize, u64) -> Option<Vec<(usize, Transform2D)>> + Sync,
{
    let mut rng = SepRng::new(seed ^ 0xA5A5_5A5A_1234_5678);
    let mut cur_sets = base_sets;
    let mut cur_snap = base_transforms.to_vec();
    let mut best_outcome: Option<SepSqueezeOutcome> = None;
    let mut total_rounds = 0usize;

    let mut jumped = cfg.jump_seconds <= 0.0 || cfg.max_density <= 0.0 || cfg.set_area_infl <= 0.0;
    loop {
        let mut target_sets = cur_sets + 1;
        let mut add = 1usize;
        let mut is_jump = false;
        if !jumped {
            jumped = true;
            let pred = (cfg.max_density * l * w / cfg.set_area_infl).floor() as usize;
            if pred > target_sets && (pred as f64) * set_area <= l * w + 1e-6 {
                target_sets = pred;
                add = pred - cur_sets;
                is_jump = true;
            }
        }
        if (target_sets as f64) * set_area > l * w + 1e-6 {
            break;
        }
        if cfg.max_sets > 0 && target_sets > cfg.max_sets {
            break;
        }
        let over_cap = cfg.max_density > 0.0 && (target_sets as f64) * cfg.set_area_infl > cfg.max_density * l * w;
        if over_cap && cfg.over_cap_seconds <= 0.0 {
            break;
        }
        if t_start.elapsed().as_secs_f64() >= deadline - 0.1 {
            break;
        }

        // Early stop: each target gets at most `stall_seconds` from its start. A target that is solved
        // restarts the clock for the next one. 0 = no limit (old behaviour).
        let target_deadline = if over_cap {
            (t_start.elapsed().as_secs_f64() + cfg.over_cap_seconds).min(deadline)
        } else if is_jump {
            (t_start.elapsed().as_secs_f64() + cfg.jump_seconds).min(deadline)
        } else if cfg.stall_seconds > 0.0 {
            (t_start.elapsed().as_secs_f64() + cfg.stall_seconds).min(deadline)
        } else {
            deadline
        };

        SEP_CANCEL.store(false, AtOrd::Relaxed);
        let n_thr = cfg.sep_threads.max(1);
        let mut seeds: Vec<u64> = Vec::new();
        for _ in 0..n_thr {
            seeds.push(rng.next_u64());
        }
        let results: Vec<(Option<Vec<(usize, Transform2D)>>, usize)> = if n_thr == 1 {
            vec![solve_target(l, w, protos, cfg, &cur_snap, target_sets, add, target_deadline, t_start, seeds[0], &lbf_seed_fn)]
        } else {
            std::thread::scope(|sc| {
                let hs: Vec<_> = seeds
                    .iter()
                    .map(|&sd| {
                        let cs = &cur_snap;
                        let f = &lbf_seed_fn;
                        sc.spawn(move || solve_target(l, w, protos, cfg, cs, target_sets, add, target_deadline, t_start, sd, f))
                    })
                    .collect();
                hs.into_iter().map(|h| h.join().unwrap()).collect()
            })
        };
        let mut solved_snap: Option<Vec<(usize, Transform2D)>> = None;
        for (snap, rounds) in results {
            total_rounds += rounds;
            if solved_snap.is_none() {
                solved_snap = snap;
            }
        }
        SEP_CANCEL.store(false, AtOrd::Relaxed);

        if let Some(win_snap) = solved_snap {
            let (output, used_len) = snap_to_output(protos, &win_snap, target_sets, l, w);
            cur_sets = target_sets;
            cur_snap = win_snap;
            best_outcome = Some(SepSqueezeOutcome {
                sets: target_sets,
                used_len,
                output,
                sep_rounds: total_rounds,
            });
        } else if is_jump {
            continue;
        } else {
            break;
        }
    }

    best_outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::polygon_area;

    #[test]
    fn test_sep_push_apart_rectangles() {
        let rect = vec![[0.0, 0.0], [40.0, 0.0], [40.0, 20.0], [0.0, 20.0]];
        let area = polygon_area(&rect);
        let surr = Surrogate::from_polygon(&rect, area);
        let proto = SepItemProto::new_poly(
            0,
            PieceId::Int(0),
            2,
            &rect,
            &surr,
            0.0,
            0.0,
            8,
            100.0,
            60.0,
        );
        let protos = vec![proto];
        // Place two identical rectangles completely overlapping at the center.
        let init = vec![
            (0usize, Transform2D { rot_rad: 0.0, tx: 30.0, ty: 30.0 }),
            (0usize, Transform2D { rot_rad: 0.0, tx: 30.0, ty: 30.0 }),
        ];
        let cfg = SparrowSepConfig::default();
        let mut rng = SepRng::new(123);
        let mut layout = SepLayout::new(100.0, 60.0, 1.003, &protos, &init);
        let mut ct = CollisionTracker::new(&layout, &protos);
        assert!(ct.total_loss() > 0.0);
        let (snap, loss) = separate_until_feasible_or_stuck(
            &mut layout,
            &mut ct,
            &protos,
            &cfg,
            &mut rng,
            5.0,
            Instant::now(),
        );
        assert_eq!(loss, 0.0);
        layout.restore(&protos, &snap);
        assert!(verify_exact_feasible(&layout, &protos));
    }
}
