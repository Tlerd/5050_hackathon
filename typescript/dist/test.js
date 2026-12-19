"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_assert_1 = __importDefault(require("node:assert"));
const node_test_1 = __importDefault(require("node:test"));
const geom_1 = require("./geom");
const packer_1 = require("./packer");
(0, node_test_1.default)("circumscribed 128-gon circle bbox matches [0, 2r] x [0, 2r]", () => {
    const r = 749.0;
    const poly = (0, geom_1.circumscribedCirclePoly)(r, 128);
    node_assert_1.default.strictEqual(poly.n, 128);
    node_assert_1.default.ok(Math.abs(poly.w - 2 * r) < 1e-9);
    node_assert_1.default.ok(Math.abs(poly.h - 2 * r) < 1e-9);
    for (let i = 0; i < poly.n; i++) {
        node_assert_1.default.ok(poly.xs[i] >= -1e-9 && poly.xs[i] <= 2 * r + 1e-9);
        node_assert_1.default.ok(poly.ys[i] >= -1e-9 && poly.ys[i] <= 2 * r + 1e-9);
    }
});
(0, node_test_1.default)("polyWithinDist checks gap, intersection, and containment", () => {
    const sq = (0, geom_1.rotateAndNormalize)([
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
    ], 0);
    const placedSq = (0, geom_1.makePlacedPoly)(sq, 0, 0);
    const scratch = [];
    const gap = 1.001;
    const gapSq = gap * gap;
    node_assert_1.default.strictEqual((0, geom_1.polyWithinDist)(sq, 11.003, 0, placedSq, gap, gapSq, scratch), false);
    node_assert_1.default.strictEqual((0, geom_1.polyWithinDist)(sq, 11.0, 0, placedSq, gap, gapSq, scratch), true);
    const big = (0, geom_1.rotateAndNormalize)([
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
    ], 0);
    const placedBig = (0, geom_1.makePlacedPoly)(big, 0, 0);
    node_assert_1.default.strictEqual((0, geom_1.polyWithinDist)(sq, 40, 40, placedBig, gap, gapSq, scratch), true);
});
(0, node_test_1.default)("SpatialGrid rollback removes truncated placements", () => {
    const sq = (0, geom_1.rotateAndNormalize)([
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
    ], 0);
    const grid = new geom_1.SpatialGrid(6000, 1500, 150);
    const placed = [(0, geom_1.makePlacedPoly)(sq, 0, 0), (0, geom_1.makePlacedPoly)(sq, 50, 50)];
    grid.insert(0, placed[0]);
    grid.insert(1, placed[1]);
    const scratch = [];
    node_assert_1.default.strictEqual(grid.hasConflict(sq, 50, 50, placed, 1.001, 1.002001, scratch), true);
    placed.length = 1;
    grid.truncate(1);
    node_assert_1.default.strictEqual(grid.hasConflict(sq, 50, 50, placed, 1.001, 1.002001, scratch), false);
});
(0, node_test_1.default)("packData packs tiny pieces via grid and larger pieces via bottom-left", () => {
    const tiny = (0, packer_1.packData)({
        L: 500,
        W: 500,
        pieces: [{ id: 1, quantity: 2, radius: 10 }],
    });
    node_assert_1.default.ok(tiny.layout.placements.length > 0);
    node_assert_1.default.strictEqual(tiny.layout.placements.length % 2, 0);
    const polyRes = (0, packer_1.packData)({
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
    node_assert_1.default.strictEqual(polyRes.layout.placements.length, 9);
});
