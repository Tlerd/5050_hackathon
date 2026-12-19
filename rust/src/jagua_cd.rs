// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
//
// Derived from jagua-rs (https://github.com/JeroenGar/jagua-rs, commit 783a1f27171c3ee64c0ac7282d961ff210bb97ee)
// Specifically adapted from:
// - src/collision_detection/hazard_index.rs
// - src/collision_detection/narrow_phase.rs (EdgeBoxes)
// - src/geometry/fail_fast/pole.rs
// - src/geometry/fail_fast/sp_surrogate.rs

#![allow(clippy::inline_always)]

use std::collections::VecDeque;
use std::f64::consts::PI;

use crate::geom::{
    bboxes_within_gap, convex_hull, point_in_polygon, point_in_polygon_translated,
    point_seg_dist_sq, polygon_area, seg_seg_dist_sq, BBox,
};

#[derive(Clone, Copy, Debug)]
pub struct Pole {
    pub x: f64,
    pub y: f64,
    pub r: f64,
}

impl Pole {
    #[inline]
    pub fn area(&self) -> f64 {
        PI * self.r * self.r
    }
}

#[derive(Clone, Debug)]
pub struct Surrogate {
    pub poles: Vec<Pole>,
    pub n_ff_poles: usize,
    pub convex_hull_area: f64,
    pub diameter: f64,
}

impl Surrogate {
    pub fn from_polygon(pts: &[[f64; 2]], poly_area: f64) -> Self {
        let hull = convex_hull(pts);
        let convex_hull_area = polygon_area(&hull).max(poly_area);
        let mut max_diam_sq = 0.0_f64;
        for i in 0..hull.len() {
            for j in (i + 1)..hull.len() {
                let dx = hull[i][0] - hull[j][0];
                let dy = hull[i][1] - hull[j][1];
                let d2 = dx * dx + dy * dy;
                if d2 > max_diam_sq {
                    max_diam_sq = d2;
                }
            }
        }
        let diameter = max_diam_sq.sqrt();

        // Same coverage-tiered pole limits as jagua-rs DEFAULT_SPARROW_CONFIG:
        // [(64, 0.0), (16, 0.8), (8, 0.9)], ff_pole_area_ratio = 0.5.
        let n_pole_limits = [(64usize, 0.0_f64), (16, 0.8), (8, 0.9)];
        let poles = generate_surrogate_poles(pts, poly_area, &n_pole_limits);

        let target_area = poly_area * 0.5;
        let mut covered = 0.0;
        let n_ff_poles = poles
            .iter()
            .position(|p| {
                covered += p.area();
                covered >= target_area
            })
            .map_or(poles.len(), |i| i + 1);

        Self {
            poles,
            n_ff_poles,
            convex_hull_area,
            diameter,
        }
    }

    pub fn from_circle(cx: f64, cy: f64, r: f64) -> Self {
        let area = PI * r * r;
        Self {
            poles: vec![Pole { x: cx, y: cy, r }],
            n_ff_poles: 1,
            convex_hull_area: area,
            diameter: 2.0 * r,
        }
    }

    #[inline]
    pub fn ff_poles(&self) -> &[Pole] {
        &self.poles[..self.n_ff_poles]
    }

    pub fn transformed(&self, cos_a: f64, sin_a: f64, tx: f64, ty: f64) -> Self {
        let poles = self
            .poles
            .iter()
            .map(|p| Pole {
                x: p.x * cos_a - p.y * sin_a + tx,
                y: p.x * sin_a + p.y * cos_a + ty,
                r: p.r,
            })
            .collect();
        Self {
            poles,
            n_ff_poles: self.n_ff_poles,
            convex_hull_area: self.convex_hull_area,
            diameter: self.diameter,
        }
    }
}

const POI_TREE_DEPTHS: [usize; 4] = [10, 14, 18, 22];

fn generate_surrogate_poles(
    pts: &[[f64; 2]],
    poly_area: f64,
    n_pole_limits: &[(usize, f64)],
) -> Vec<Pole> {
    if pts.len() < 3 || poly_area <= 0.0 {
        return Vec::new();
    }
    let bbox = crate::geom::compute_bbox(pts);
    let poi = POI_TREE_DEPTHS
        .iter()
        .find_map(|&depth| search_pole(pts, bbox, &[], depth))
        .unwrap_or_else(|| {
            // Fallback to centroid-like point if polygon is extremely thin.
            let cx = pts.iter().map(|p| p[0]).sum::<f64>() / (pts.len() as f64);
            let cy = pts.iter().map(|p| p[1]).sum::<f64>() / (pts.len() as f64);
            Pole { x: cx, y: cy, r: 1e-4 }
        });

    let mut all_poles = vec![poi];
    let mut total_pole_area = poi.area();

    loop {
        let current_coverage = total_pole_area / poly_area;
        let active_limit = n_pole_limits
            .iter()
            .filter(|(_, thresh)| current_coverage > *thresh)
            .map(|(n, _)| *n)
            .min();

        if let Some(limit) = active_limit {
            if all_poles.len() >= limit {
                break;
            }
        }

        let Some(next) = search_pole(pts, bbox, &all_poles, POI_TREE_DEPTHS[0]) else {
            break;
        };
        if next.r <= 1e-6 {
            break;
        }
        total_pole_area += next.area();
        all_poles.push(next);
        if all_poles.len() >= 128 {
            break;
        }
    }

    all_poles
}

struct PoiNode {
    level: usize,
    bbox: BBox,
    radius: f64,
    distance: f64,
}

impl PoiNode {
    fn new(bbox: BBox, level: usize, pts: &[[f64; 2]], poles: &[Pole]) -> Self {
        let w = bbox[2] - bbox[0];
        let h = bbox[3] - bbox[1];
        let radius = 0.5 * (w * w + h * h).sqrt();
        let cx = 0.5 * (bbox[0] + bbox[2]);
        let cy = 0.5 * (bbox[1] + bbox[3]);

        let inside_poly = point_in_polygon(cx, cy, pts);
        let outside_poles = poles.iter().all(|p| {
            let dx = cx - p.x;
            let dy = cy - p.y;
            dx * dx + dy * dy >= p.r * p.r
        });

        let mut min_dist = f64::INFINITY;
        let n = pts.len();
        for i in 0..n {
            let a = pts[i];
            let b = pts[(i + 1) % n];
            let d = point_seg_dist_sq(cx, cy, a[0], a[1], b[0], b[1]).sqrt();
            if d < min_dist {
                min_dist = d;
            }
        }
        for p in poles {
            let dx = cx - p.x;
            let dy = cy - p.y;
            let d = ((dx * dx + dy * dy).sqrt() - p.r).abs();
            if d < min_dist {
                min_dist = d;
            }
        }

        let distance = if inside_poly && outside_poles {
            min_dist
        } else {
            -min_dist
        };

        Self {
            level,
            bbox,
            radius,
            distance,
        }
    }

    #[inline]
    fn upper_bound(&self) -> f64 {
        self.radius + self.distance
    }

    fn split(&self, pts: &[[f64; 2]], poles: &[Pole]) -> Option<[PoiNode; 4]> {
        if self.level == 0 {
            return None;
        }
        let [x0, y0, x1, y1] = self.bbox;
        let mx = 0.5 * (x0 + x1);
        let my = 0.5 * (y0 + y1);
        if !(x0 < mx && mx < x1 && y0 < my && my < y1) {
            return None;
        }
        let nl = self.level - 1;
        Some([
            PoiNode::new([x0, y0, mx, my], nl, pts, poles),
            PoiNode::new([mx, y0, x1, my], nl, pts, poles),
            PoiNode::new([x0, my, mx, y1], nl, pts, poles),
            PoiNode::new([mx, my, x1, y1], nl, pts, poles),
        ])
    }
}

fn search_pole(pts: &[[f64; 2]], bbox: BBox, poles: &[Pole], depth: usize) -> Option<Pole> {
    let w = bbox[2] - bbox[0];
    let h = bbox[3] - bbox[1];
    let side = w.max(h);
    let cx = 0.5 * (bbox[0] + bbox[2]);
    let cy = 0.5 * (bbox[1] + bbox[3]);
    let sq = [cx - 0.5 * side, cy - 0.5 * side, cx + 0.5 * side, cy + 0.5 * side];

    let root = PoiNode::new(sq, depth, pts, poles);
    let mut queue = VecDeque::from([root]);
    let mut best: Option<Pole> = None;

    while let Some(node) = queue.pop_front() {
        let best_r = best.map_or(0.0, |p| p.r);
        if node.distance > best_r {
            best = Some(Pole {
                x: 0.5 * (node.bbox[0] + node.bbox[2]),
                y: 0.5 * (node.bbox[1] + node.bbox[3]),
                r: node.distance,
            });
        }
        let best_r = best.map_or(0.0, |p| p.r);
        if node.upper_bound() > best_r {
            if let Some(children) = node.split(pts, poles) {
                queue.extend(children);
            }
        }
    }
    best
}

/// Bit `j` is set if box `j` overlaps `r` (borders included), for up to 64 boxes.
#[inline(always)]
pub fn rect_mask(
    x_min: &[f64],
    y_min: &[f64],
    x_max: &[f64],
    y_max: &[f64],
    r: BBox,
) -> u64 {
    debug_assert!(x_min.len() <= 64);
    let mut mask = 0u64;
    for (j, (((&x0, &y0), &x1), &y1)) in x_min
        .iter()
        .zip(y_min)
        .zip(x_max)
        .zip(y_max)
        .enumerate()
    {
        let overlaps = (x0 <= r[2]) & (x1 >= r[0]) & (y0 <= r[3]) & (y1 >= r[1]);
        mask |= u64::from(overlaps) << j;
    }
    mask
}

/// SoA bounding boxes of hazards sorted by `x_min` in chunks of 64.
#[derive(Clone, Debug, Default)]
pub struct HazardIndex {
    keys: Vec<usize>,
    x_min: Vec<f64>,
    y_min: Vec<f64>,
    x_max: Vec<f64>,
    y_max: Vec<f64>,
    chunk_x_max: Vec<f64>,
}

impl HazardIndex {
    pub fn insert(&mut self, key: usize, bbox: BBox) {
        let i = self.x_min.partition_point(|&x| x <= bbox[0]);
        self.keys.insert(i, key);
        self.x_min.insert(i, bbox[0]);
        self.y_min.insert(i, bbox[1]);
        self.x_max.insert(i, bbox[2]);
        self.y_max.insert(i, bbox[3]);
        self.update_chunks(i / 64);
    }

    pub fn remove(&mut self, key: usize, bbox: BBox) {
        let start = self.x_min.partition_point(|&x| x < bbox[0]);
        let rel = self.keys[start..]
            .iter()
            .position(|&k| k == key)
            .expect("hazard not in index");
        let i = start + rel;
        self.keys.remove(i);
        self.x_min.remove(i);
        self.y_min.remove(i);
        self.x_max.remove(i);
        self.y_max.remove(i);
        self.update_chunks(i / 64);
    }

    pub fn truncate_keys_above(&mut self, keep_len: usize) {
        let mut w = 0usize;
        for r in 0..self.keys.len() {
            if self.keys[r] < keep_len {
                if w != r {
                    self.keys[w] = self.keys[r];
                    self.x_min[w] = self.x_min[r];
                    self.y_min[w] = self.y_min[r];
                    self.x_max[w] = self.x_max[r];
                    self.y_max[w] = self.y_max[r];
                }
                w += 1;
            }
        }
        self.keys.truncate(w);
        self.x_min.truncate(w);
        self.y_min.truncate(w);
        self.x_max.truncate(w);
        self.y_max.truncate(w);
        self.update_chunks(0);
    }

    fn update_chunks(&mut self, first: usize) {
        self.chunk_x_max.truncate(first);
        let maxima = self.x_max[first * 64..]
            .chunks(64)
            .map(|c| c.iter().copied().fold(f64::NEG_INFINITY, f64::max));
        self.chunk_x_max.extend(maxima);
    }

    #[inline(always)]
    pub fn any_overlapping(&self, r: BBox, mut f: impl FnMut(usize) -> bool) -> bool {
        let hi = if self.x_min.len() <= 64 {
            self.x_min.len()
        } else {
            self.x_min.partition_point(|&x| x <= r[2])
        };
        for (c, &cxmax) in self.chunk_x_max.iter().enumerate() {
            let start = c * 64;
            if start >= hi {
                break;
            }
            if cxmax < r[0] {
                continue;
            }
            let end = (start + 64).min(hi);
            let mut mask = rect_mask(
                &self.x_min[start..end],
                &self.y_min[start..end],
                &self.x_max[start..end],
                &self.y_max[start..end],
                r,
            );
            while mask != 0 {
                let i = start + mask.trailing_zeros() as usize;
                mask &= mask - 1;
                if f(self.keys[i]) {
                    return true;
                }
            }
        }
        false
    }
}

/// Flat SoA bounding boxes for a polygon's edges, tested 64 at a time.
#[derive(Clone, Debug)]
pub struct EdgeBoxes {
    x_min: Vec<f64>,
    y_min: Vec<f64>,
    x_max: Vec<f64>,
    y_max: Vec<f64>,
}

impl EdgeBoxes {
    pub fn new(pts: &[[f64; 2]]) -> Self {
        let n = pts.len();
        let mut x_min = Vec::with_capacity(n);
        let mut y_min = Vec::with_capacity(n);
        let mut x_max = Vec::with_capacity(n);
        let mut y_max = Vec::with_capacity(n);
        for i in 0..n {
            let a = pts[i];
            let b = pts[(i + 1) % n];
            x_min.push(a[0].min(b[0]));
            y_min.push(a[1].min(b[1]));
            x_max.push(a[0].max(b[0]));
            y_max.push(a[1].max(b[1]));
        }
        Self {
            x_min,
            y_min,
            x_max,
            y_max,
        }
    }

    #[inline(always)]
    pub fn any_edge_overlapping(&self, r: BBox, mut f: impl FnMut(usize) -> bool) -> bool {
        let n = self.x_min.len();
        for start in (0..n).step_by(64) {
            let end = (start + 64).min(n);
            let mut mask = rect_mask(
                &self.x_min[start..end],
                &self.y_min[start..end],
                &self.x_max[start..end],
                &self.y_max[start..end],
                r,
            );
            while mask != 0 {
                let i = start + mask.trailing_zeros() as usize;
                mask &= mask - 1;
                if f(i) {
                    return true;
                }
            }
        }
        false
    }
}

/// Exact distance-clearance check derived from jagua-rs (fail-fast poles + SoA EdgeBoxes).
#[inline]
pub fn poly_within_dist_jagua(
    a_local: &[[f64; 2]],
    a_ff_poles: &[Pole],
    nx: f64,
    ny: f64,
    a_w: f64,
    a_h: f64,
    b_pts: &[[f64; 2]],
    b_ff_poles: &[Pole],
    b_bbox: &BBox,
    b_edge_boxes: &EdgeBoxes,
    gap: f64,
    gap_sq: f64,
) -> bool {
    let a_bbox = [nx, ny, nx + a_w, ny + a_h];
    if !bboxes_within_gap(&a_bbox, b_bbox, gap) {
        return false;
    }

    // Fail-fast surrogate poles check: two interior circles closer than `r_a + r_b + gap`
    // immediately prove `dist(A, B) <= gap`.
    for pa in a_ff_poles {
        let pax = pa.x + nx;
        let pay = pa.y + ny;
        for pb in b_ff_poles {
            let thresh = pa.r + pb.r + gap;
            let dx = pax - pb.x;
            let dy = pay - pb.y;
            if dx * dx + dy * dy <= thresh * thresh {
                return true;
            }
        }
    }

    // Containment check when bounding boxes overlap.
    if a_bbox[2] >= b_bbox[0]
        && b_bbox[2] >= a_bbox[0]
        && a_bbox[3] >= b_bbox[1]
        && b_bbox[3] >= a_bbox[1]
    {
        let ax0 = a_local[0][0] + nx;
        let ay0 = a_local[0][1] + ny;
        if ax0 >= b_bbox[0]
            && ax0 <= b_bbox[2]
            && ay0 >= b_bbox[1]
            && ay0 <= b_bbox[3]
            && point_in_polygon(ax0, ay0, b_pts)
        {
            return true;
        }
        let bx0 = b_pts[0][0];
        let by0 = b_pts[0][1];
        if bx0 >= a_bbox[0]
            && bx0 <= a_bbox[2]
            && by0 >= a_bbox[1]
            && by0 <= a_bbox[3]
            && point_in_polygon_translated(bx0, by0, a_local, nx, ny)
        {
            return true;
        }
    }

    let na = a_local.len();
    let nb = b_pts.len();
    for i in 0..na {
        let p0 = a_local[i];
        let p1 = a_local[(i + 1) % na];
        let ax = p0[0] + nx;
        let ay = p0[1] + ny;
        let bx = p1[0] + nx;
        let by = p1[1] + ny;
        let ea_exp = [
            ax.min(bx) - gap,
            ay.min(by) - gap,
            ax.max(bx) + gap,
            ay.max(by) + gap,
        ];
        if ea_exp[2] < b_bbox[0]
            || ea_exp[0] > b_bbox[2]
            || ea_exp[3] < b_bbox[1]
            || ea_exp[1] > b_bbox[3]
        {
            continue;
        }
        if b_edge_boxes.any_edge_overlapping(ea_exp, |j| {
            let q0 = b_pts[j];
            let q1 = b_pts[(j + 1) % nb];
            seg_seg_dist_sq(ax, ay, bx, by, q0[0], q0[1], q1[0], q1[1]) <= gap_sq
        }) {
            return true;
        }
    }
    false
}

/// Fail-fast surrogate poles check for world-coordinate polygons.
#[inline]
pub fn poles_within_dist(a_poles: &[Pole], b_poles: &[Pole], gap: f64) -> bool {
    for pa in a_poles {
        for pb in b_poles {
            let thresh = pa.r + pb.r + gap;
            let dx = pa.x - pb.x;
            let dy = pa.y - pb.y;
            if dx * dx + dy * dy <= thresh * thresh {
                return true;
            }
        }
    }
    false
}

/// Exact distance-clearance check for two world-coordinate polygons (edges + containment, no poles).
#[inline]
pub fn world_poly_narrow_within_dist(
    a_pts: &[[f64; 2]],
    a_bbox: &BBox,
    b_pts: &[[f64; 2]],
    b_bbox: &BBox,
    b_edge_boxes: &EdgeBoxes,
    gap: f64,
    gap_sq: f64,
) -> bool {
    if !bboxes_within_gap(a_bbox, b_bbox, gap) {
        return false;
    }
    if a_bbox[2] >= b_bbox[0]
        && b_bbox[2] >= a_bbox[0]
        && a_bbox[3] >= b_bbox[1]
        && b_bbox[3] >= a_bbox[1]
    {
        let ax0 = a_pts[0][0];
        let ay0 = a_pts[0][1];
        if ax0 >= b_bbox[0]
            && ax0 <= b_bbox[2]
            && ay0 >= b_bbox[1]
            && ay0 <= b_bbox[3]
            && point_in_polygon(ax0, ay0, b_pts)
        {
            return true;
        }
        let bx0 = b_pts[0][0];
        let by0 = b_pts[0][1];
        if bx0 >= a_bbox[0]
            && bx0 <= a_bbox[2]
            && by0 >= a_bbox[1]
            && by0 <= a_bbox[3]
            && point_in_polygon(bx0, by0, a_pts)
        {
            return true;
        }
    }

    let na = a_pts.len();
    let nb = b_pts.len();
    for i in 0..na {
        let p0 = a_pts[i];
        let p1 = a_pts[(i + 1) % na];
        let ea_exp = [
            p0[0].min(p1[0]) - gap,
            p0[1].min(p1[1]) - gap,
            p0[0].max(p1[0]) + gap,
            p0[1].max(p1[1]) + gap,
        ];
        if ea_exp[2] < b_bbox[0]
            || ea_exp[0] > b_bbox[2]
            || ea_exp[3] < b_bbox[1]
            || ea_exp[1] > b_bbox[3]
        {
            continue;
        }
        if b_edge_boxes.any_edge_overlapping(ea_exp, |j| {
            let q0 = b_pts[j];
            let q1 = b_pts[(j + 1) % nb];
            seg_seg_dist_sq(p0[0], p0[1], p1[0], p1[1], q0[0], q0[1], q1[0], q1[1]) <= gap_sq
        }) {
            return true;
        }
    }
    false
}

/// Exact distance-clearance check between circle `(cx, cy, r)` and world polygon `b`.
#[inline]
pub fn circle_poly_within_dist(
    cx: f64,
    cy: f64,
    r: f64,
    b_pts: &[[f64; 2]],
    b_bbox: &BBox,
    b_edge_boxes: &EdgeBoxes,
    gap: f64,
) -> bool {
    let thresh = r + gap;
    let c_exp = [cx - thresh, cy - thresh, cx + thresh, cy + thresh];
    if c_exp[2] < b_bbox[0]
        || c_exp[0] > b_bbox[2]
        || c_exp[3] < b_bbox[1]
        || c_exp[1] > b_bbox[3]
    {
        return false;
    }
    if cx >= b_bbox[0]
        && cx <= b_bbox[2]
        && cy >= b_bbox[1]
        && cy <= b_bbox[3]
        && point_in_polygon(cx, cy, b_pts)
    {
        return true;
    }
    let thresh_sq = thresh * thresh;
    let nb = b_pts.len();
    b_edge_boxes.any_edge_overlapping(c_exp, |j| {
        let q0 = b_pts[j];
        let q1 = b_pts[(j + 1) % nb];
        point_seg_dist_sq(cx, cy, q0[0], q0[1], q1[0], q1[1]) <= thresh_sq
    })
}
