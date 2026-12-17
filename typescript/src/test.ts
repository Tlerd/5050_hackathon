import assert from "node:assert";
import test from "node:test";
import {
  SpatialGrid,
  circumscribedCirclePoly,
  makePlacedPoly,
  polyWithinDist,
  rotateAndNormalize,
} from "./geom";
import { packData } from "./packer";

test("circumscribed 128-gon circle bbox matches [0, 2r] x [0, 2r]", () => {
  const r = 749.0;
  const poly = circumscribedCirclePoly(r, 128);
  assert.strictEqual(poly.n, 128);
  assert.ok(Math.abs(poly.w - 2 * r) < 1e-9);
  assert.ok(Math.abs(poly.h - 2 * r) < 1e-9);
  for (let i = 0; i < poly.n; i++) {
    assert.ok(poly.xs[i] >= -1e-9 && poly.xs[i] <= 2 * r + 1e-9);
    assert.ok(poly.ys[i] >= -1e-9 && poly.ys[i] <= 2 * r + 1e-9);
  }
});

test("polyWithinDist checks gap, intersection, and containment", () => {
  const sq = rotateAndNormalize(
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ],
    0
  );
  const placedSq = makePlacedPoly(sq, 0, 0);
  const scratch: number[] = [];
  const gap = 1.001;
  const gapSq = gap * gap;

  assert.strictEqual(polyWithinDist(sq, 11.003, 0, placedSq, gap, gapSq, scratch), false);
  assert.strictEqual(polyWithinDist(sq, 11.0, 0, placedSq, gap, gapSq, scratch), true);

  const big = rotateAndNormalize(
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ],
    0
  );
  const placedBig = makePlacedPoly(big, 0, 0);
  assert.strictEqual(polyWithinDist(sq, 40, 40, placedBig, gap, gapSq, scratch), true);
});

test("SpatialGrid rollback removes truncated placements", () => {
  const sq = rotateAndNormalize(
    [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ],
    0
  );
  const grid = new SpatialGrid(6000, 1500, 150);
  const placed = [makePlacedPoly(sq, 0, 0), makePlacedPoly(sq, 50, 50)];
  grid.insert(0, placed[0]);
  grid.insert(1, placed[1]);
  const scratch: number[] = [];
  assert.strictEqual(grid.hasConflict(sq, 50, 50, placed, 1.001, 1.002001, scratch), true);
  placed.length = 1;
  grid.truncate(1);
  assert.strictEqual(grid.hasConflict(sq, 50, 50, placed, 1.001, 1.002001, scratch), false);
});

test("packData packs tiny pieces via grid and larger pieces via bottom-left", () => {
  const tiny = packData({
    L: 500,
    W: 500,
    pieces: [{ id: 1, quantity: 2, radius: 10 }],
  });
  assert.ok(tiny.layout.placements.length > 0);
  assert.strictEqual(tiny.layout.placements.length % 2, 0);

  const polyRes = packData({
    L: 300,
    W: 300,
    pieces: [
      {
        id: "p1",
        quantity: 1,
        vertices: [
          [0, 0],
          [80, 0],
          [80, 80],
          [0, 80],
        ],
      },
    ],
  });
  assert.strictEqual(polyRes.layout.placements.length, 9);
});
