use std::f64::consts::PI;

/// Axis-aligned bounding box stored as [min_x, min_y, max_x, max_y].
pub type BBox = [f64; 4];

/// Reusable scratch buffers to avoid heap allocations in the hot collision-check loop.
#[derive(Default)]
pub struct GeomScratch {
    pub b_edges: Vec<usize>,
}

/// Compute unsigned area of a simple polygon using the shoelace formula.
pub fn polygon_area(pts: &[[f64; 2]]) -> f64 {
    let n = pts.len();
    if n < 3 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut j = n - 1;
    for i in 0..n {
        sum += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
        j = i;
    }
    0.5 * sum.abs()
}

/// Rotate polygon CCW by `deg` degrees and shift so its bounding box starts at (0, 0).
/// Preserves vertex count and vertex order (no flipping).
/// Returns `(shifted_vertices, width, height)`.
pub fn rotate_and_normalize(pts: &[[f64; 2]], deg: f64) -> (Vec<[f64; 2]>, f64, f64) {
    let rad = deg.to_radians();
    let c = rad.cos();
    let s = rad.sin();
    let mut out = Vec::with_capacity(pts.len());
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    for &[x, y] in pts {
        let rx = x * c - y * s;
        let ry = x * s + y * c;
        if rx < min_x {
            min_x = rx;
        }
        if ry < min_y {
            min_y = ry;
        }
        if rx > max_x {
            max_x = rx;
        }
        if ry > max_y {
            max_y = ry;
        }
        out.push([rx, ry]);
    }

    for p in &mut out {
        p[0] -= min_x;
        p[1] -= min_y;
    }
    (out, max_x - min_x, max_y - min_y)
}

/// Build a circumscribed `n`-sided regular polygon for a circle of radius `r`,
/// positioned with bounding box `[0, 2r] x [0, 2r]`.
pub fn circumscribed_circle_poly(r: f64, n: usize) -> Vec<[f64; 2]> {
    let step = 2.0 * PI / (n as f64);
    let half_step = PI / (n as f64);
    let big_r = r / half_step.cos();
    let mut pts = Vec::with_capacity(n);
    for i in 0..n {
        let th = half_step + step * (i as f64);
        pts.push([r + big_r * th.cos(), r + big_r * th.sin()]);
    }
    pts
}

/// Compute per-edge bounding boxes `[min_x, min_y, max_x, max_y]` for a closed polygon.
pub fn compute_edge_bboxes(pts: &[[f64; 2]]) -> Vec<BBox> {
    let n = pts.len();
    let mut bboxes = Vec::with_capacity(n);
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        bboxes.push([
            a[0].min(b[0]),
            a[1].min(b[1]),
            a[0].max(b[0]),
            a[1].max(b[1]),
        ]);
    }
    bboxes
}

/// Compute overall bounding box `[min_x, min_y, max_x, max_y]` for a slice of points.
pub fn compute_bbox(pts: &[[f64; 2]]) -> BBox {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for &[x, y] in pts {
        if x < min_x {
            min_x = x;
        }
        if y < min_y {
            min_y = y;
        }
        if x > max_x {
            max_x = x;
        }
        if y > max_y {
            max_y = y;
        }
    }
    [min_x, min_y, max_x, max_y]
}

#[inline]
fn point_in_polygon(px: f64, py: f64, pts: &[[f64; 2]]) -> bool {
    let n = pts.len();
    let mut inside = false;
    let mut j = n - 1;
    for i in 0..n {
        let (xi, yi) = (pts[i][0], pts[i][1]);
        let (xj, yj) = (pts[j][0], pts[j][1]);
        if ((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi) {
            inside = !inside;
        }
        j = i;
    }
    inside
}

#[inline]
fn point_in_polygon_translated(
    px: f64,
    py: f64,
    pts: &[[f64; 2]],
    tx: f64,
    ty: f64,
) -> bool {
    let n = pts.len();
    let mut inside = false;
    let mut j = n - 1;
    for i in 0..n {
        let (xi, yi) = (pts[i][0] + tx, pts[i][1] + ty);
        let (xj, yj) = (pts[j][0] + tx, pts[j][1] + ty);
        if ((yi > py) != (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi) {
            inside = !inside;
        }
        j = i;
    }
    inside
}

#[inline]
fn cross(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    ax * by - ay * bx
}

#[inline]
fn segs_properly_intersect(
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    cx: f64,
    cy: f64,
    dx: f64,
    dy: f64,
) -> bool {
    let cdx = dx - cx;
    let cdy = dy - cy;
    let d1 = cross(cdx, cdy, ax - cx, ay - cy);
    let d2 = cross(cdx, cdy, bx - cx, by - cy);
    if !((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) {
        return false;
    }
    let abx = bx - ax;
    let aby = by - ay;
    let d3 = cross(abx, aby, cx - ax, cy - ay);
    let d4 = cross(abx, aby, dx - ax, dy - ay);
    (d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0)
}

#[inline]
fn point_seg_dist_sq(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let dx = bx - ax;
    let dy = by - ay;
    let len_sq = dx * dx + dy * dy;
    if len_sq == 0.0 {
        let ex = px - ax;
        let ey = py - ay;
        return ex * ex + ey * ey;
    }
    let t = (((px - ax) * dx + (py - ay) * dy) / len_sq).clamp(0.0, 1.0);
    let cx = ax + t * dx - px;
    let cy = ay + t * dy - py;
    cx * cx + cy * cy
}

#[inline]
fn seg_seg_dist_sq(
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    cx: f64,
    cy: f64,
    dx: f64,
    dy: f64,
) -> f64 {
    if segs_properly_intersect(ax, ay, bx, by, cx, cy, dx, dy) {
        return 0.0;
    }
    let d1 = point_seg_dist_sq(ax, ay, cx, cy, dx, dy);
    let d2 = point_seg_dist_sq(bx, by, cx, cy, dx, dy);
    let d3 = point_seg_dist_sq(cx, cy, ax, ay, bx, by);
    let d4 = point_seg_dist_sq(dx, dy, ax, ay, bx, by);
    d1.min(d2).min(d3).min(d4)
}

#[inline]
fn bboxes_within_gap(a: &BBox, b: &BBox, gap: f64) -> bool {
    !(a[2] + gap < b[0] || b[2] + gap < a[0] || a[3] + gap < b[1] || b[3] + gap < a[1])
}

/// Return true if polygon `a_local` translated by `(nx, ny)` has distance `<= gap`
/// to placed polygon `b_pts` (including intersection and containment).
pub fn poly_within_dist(
    a_local: &[[f64; 2]],
    nx: f64,
    ny: f64,
    a_w: f64,
    a_h: f64,
    b_pts: &[[f64; 2]],
    b_bbox: &BBox,
    b_edge_bboxes: &[BBox],
    gap: f64,
    gap_sq: f64,
    scratch: &mut GeomScratch,
) -> bool {
    let a_bbox = [nx, ny, nx + a_w, ny + a_h];
    if !bboxes_within_gap(&a_bbox, b_bbox, gap) {
        return false;
    }

    // Containment check when bounding boxes actually overlap.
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

    // Prefilter B's edges against A's expanded bbox.
    scratch.b_edges.clear();
    for (j, eb) in b_edge_bboxes.iter().enumerate() {
        if bboxes_within_gap(&a_bbox, eb, gap) {
            scratch.b_edges.push(j);
        }
    }
    if scratch.b_edges.is_empty() {
        return false;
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
        let ea_bbox = [ax.min(bx), ay.min(by), ax.max(bx), ay.max(by)];
        if !bboxes_within_gap(&ea_bbox, b_bbox, gap) {
            continue;
        }
        for &j in &scratch.b_edges {
            if !bboxes_within_gap(&ea_bbox, &b_edge_bboxes[j], gap) {
                continue;
            }
            let q0 = b_pts[j];
            let q1 = b_pts[(j + 1) % nb];
            if seg_seg_dist_sq(ax, ay, bx, by, q0[0], q0[1], q1[0], q1[1]) <= gap_sq {
                return true;
            }
        }
    }

    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_circle_128_bbox() {
        let r = 749.0;
        let pts = circumscribed_circle_poly(r, 128);
        assert_eq!(pts.len(), 128);
        let bb = compute_bbox(&pts);
        assert!((bb[0] - 0.0).abs() < 1e-9);
        assert!((bb[1] - 0.0).abs() < 1e-9);
        assert!((bb[2] - 2.0 * r).abs() < 1e-9);
        assert!((bb[3] - 2.0 * r).abs() < 1e-9);
    }

    #[test]
    fn test_poly_within_dist_gap_and_containment() {
        let sq = vec![[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
        let b_pts = sq.clone();
        let b_bbox = compute_bbox(&b_pts);
        let b_eb = compute_edge_bboxes(&b_pts);
        let mut scratch = GeomScratch::default();

        // Separated by 1.003 (> 1.001)
        assert!(!poly_within_dist(
            &sq, 11.003, 0.0, 10.0, 10.0, &b_pts, &b_bbox, &b_eb, 1.001, 1.001 * 1.001, &mut scratch
        ));
        // Separated by 1.0 (<= 1.001)
        assert!(poly_within_dist(
            &sq, 11.0, 0.0, 10.0, 10.0, &b_pts, &b_bbox, &b_eb, 1.001, 1.001 * 1.001, &mut scratch
        ));
        // Contained inside a larger square
        let big = vec![[0.0, 0.0], [100.0, 0.0], [100.0, 100.0], [0.0, 100.0]];
        let big_bb = compute_bbox(&big);
        let big_eb = compute_edge_bboxes(&big);
        assert!(poly_within_dist(
            &sq, 40.0, 40.0, 10.0, 10.0, &big, &big_bb, &big_eb, 1.001, 1.001 * 1.001, &mut scratch
        ));
    }
}
