"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Rng = void 0;
// Small deterministic PRNG (xoshiro128**, 32-bit) used for search. Not bit-identical to the Rust PRNGs.
class Rng {
    a;
    b;
    c;
    d;
    constructor(seed) {
        let s = (seed >>> 0) ^ 0x9e3779b9;
        const sm = () => {
            s = (s + 0x9e3779b9) | 0;
            let z = s;
            z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
            z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
            return (z ^ (z >>> 16)) >>> 0;
        };
        this.a = sm();
        this.b = sm();
        this.c = sm();
        this.d = sm();
        if ((this.a | this.b | this.c | this.d) === 0)
            this.a = 1;
    }
    nextU32() {
        const r = Math.imul(rotl(Math.imul(this.b, 5), 7), 9) >>> 0;
        const t = this.b << 9;
        this.c ^= this.a;
        this.d ^= this.b;
        this.b ^= this.c;
        this.a ^= this.d;
        this.c ^= t;
        this.d = rotl(this.d, 11);
        return r;
    }
    /** Uniform in [0, 1) with 53 random bits. */
    nextF64() {
        const hi = this.nextU32() >>> 5;
        const lo = this.nextU32() >>> 6;
        return (hi * 67108864 + lo) / 9007199254740992;
    }
    rangeF64(lo, hi) {
        return hi <= lo ? lo : lo + (hi - lo) * this.nextF64();
    }
    rangeUsize(hi) {
        return Math.floor(this.nextF64() * hi);
    }
    shuffle(arr) {
        for (let i = arr.length - 1; i >= 1; i--) {
            const j = this.rangeUsize(i + 1);
            const t = arr[i];
            arr[i] = arr[j];
            arr[j] = t;
        }
    }
    nextNormal() {
        const u1 = Math.max(this.nextF64(), 1e-12);
        const u2 = this.nextF64();
        return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    }
    /** Derive a 32-bit seed for a child generator. */
    nextSeed() {
        return this.nextU32();
    }
}
exports.Rng = Rng;
function rotl(x, k) {
    return (x << k) | (x >>> (32 - k));
}
