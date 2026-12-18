# Câu trả lời vòng 2 của 3 model agy (cùng câu hỏi ở results/agy_cau_hoi_v5.txt)

## Gemini (mặc định của agy)
Ranked by expected gain per effort (highest first):

---

### 1. Lower Lattice Gate + Hexagonal/1-Set Lattice (Area d)
* **Formula:** Lower the lattice gate from $LW/\sum A'_i \ge 150$ to:
  $$\frac{LW}{\sum A'_i} \ge 6 \quad (\text{or } \ge 4 \text{ when } |S|=1)$$
  For $|S|=1$ or near-circular pieces ($A/\text{Hull}(P) > 0.95$, diameter $D$), add an explicit oblique/hexagonal lattice:
  $$dx = D + g, \quad s_x \in \{0,\; 0.25,\; 0.5,\; 0.75\}, \quad dy = \sqrt{(D+g)^2 - (s_x\,dx)^2}$$
  Evaluate $N_{\text{lat}} = \lfloor (L-D)/dx + 1\rfloor \lfloor (W-D)/dy + 1\rfloor$ (adjusting odd-row $x$-margin by $s_x\,dx$) across $16$ angles for $|S|=1$ before Rust.
* **Why it helps:** Large equal circles ($r=300..500$) have $LW/\sum A' \in [11, 31] < 150$, so the lattice solver never runs on them. A staggered lattice immediately lifts circles from $0.52\text{–}0.69$ toward $\sim 0.75\text{–}0.82$ in milliseconds, and helps 8–30 set files too.
* **Cheap test:** Run on circle files and 8–30 set files; check set-count delta and runtime ($< 0.2\text{ s}$).
* **Risk:** Rigid lattices leave unusable edge strips on $W=1500$; mitigated by keeping your existing Rust strip-fill.

---

### 2. Shape- & Width-Aware Density Cap (Area a & b)
* **Formula:** Replace the fixed $0.8478$ threshold with a per-file cap using convex-hull efficiency and sheet-width quantization ($W=1500$):
  $$d_{\max} = \min\!\left(0.85,\; 0.9069 \cdot \left(\frac{\sum A'_i}{\sum \text{Hull}(P'_i)}\right)^{0.35} \cdot \left(1 - 0.18\,\frac{\max_i w_{\min}(P_i)}{W}\right)\right)$$
  where $w_{\min}$ is minimum-width Feret diameter. Give $n+1$ at most $10\text{ s}$ if $d(n+1) > d_{\max}$, and **skip** $n+1$ immediately if $d(n+1) > 1.03\,d_{\max}$. Pre-search achievable estimate: $N_{\text{est}} = \lfloor L W\, d_{\max} / \sum A'_i \rfloor$.
* **Why it helps:** Concave L/T shapes ($0.64\text{–}0.78$) and large pieces never approach $0.8478$, so v4 burns up to $82\text{ s}$ on impossible $n+1$ targets.
* **Cheap test:** Compute $d_{\max}$ vs. achieved $d(n_{\text{best}})$ on the 200 held-out files; tune the exponent/coefficient so false-skip rate is $< 1\%$.
* **Risk:** Interlocking identical L-shapes can beat a convex-hull penalty; hence the $1.03$ buffer before hard-skipping.

---

### 3. Overlap-Decay Early Stop for GLS (Area a)
* **Formula:** Track best total normalized overlap $O_{\min}(t) = \min_{\tau \le t} \sum \text{loss}_{ij}(\tau)$ in Phase 3. After $t_0 = 200$ iterations, abort the attempt early if progress falls below an exponential envelope:
  $$O_{\min}(t) > O_{\min}(t_0)\exp\!\left(-2.5\,\frac{t - t_0}{t_{\text{cap}}}\right) \quad \text{or} \quad \frac{O_{\min}(t-80) - O_{\min}(t)}{O_{\min}(t-80)} < 0.015$$
  Cap per-target time at $t_{\text{cap}} = \min\!\big(T_{\text{rem}},\; \max(8,\; 0.45\,T_{\text{rem}} \min(1,\, 0.05\,\sum A'_i / O_{\min}(0)))\big)$.
* **Why it helps:** Cuts hopeless $n+1$ GLS runs in $8\text{–}20\text{ s}$ instead of letting 8–30 set files stall for the full $82\text{ s}$, freeing restarts for achievable $n$.
* **Cheap test:** Replay logged $O(t)$ curves from past runs to verify failed $n+1$ attempts are cut early with $< 2\%$ false aborts on successful ones.
* **Risk:** May cut off a late basin escape; keep one parallel worker without the envelope if $T_{\text{rem}} > 30\text{ s}$.

---

### 4. Concavity- & Contact-Aware Greedy Score (Area c)
* **Formula:** Add a portfolio variant scoring placement $p$ (lower is better) by:
  $$S(p) = x + w + 0.12\,y + 0.35\,\Delta\text{Void}(p) - 0.25\,L_{\text{contact}}(p)$$
  where $L_{\text{contact}}(p)$ is perimeter length within $g + 2\text{ mm}$ of placed pieces/sheet walls, and $\Delta\text{Void}(p)$ is the extra bounding-box-union area of $p$ with its $k=4$ nearest neighbors minus $A'_p$.
* **Why it helps:** Pure bounding-box scores (`RightX`, `LeftX`) ignore trapped concavities on L/T shapes; rewarding edge contact and small local union area packs pieces tighter before Phase 3.
* **Cheap test:** Add as one variant in the Phase 1/2 portfolio and compare Phase 1/2 $n$ on concave L/T files.
* **Risk:** Slightly slower per-candidate evaluation; limit to the 8-angle pass or top-3 anchor points per piece.

---

### 5. Complementary 2-Piece Macro-Pairing (Area d & e)
* **Formula:** For concave pieces ($A_i/\text{Hull}_i < 0.85$), test $16$ relative rotations $\Delta\theta$ between the two largest pieces $(P_a, P_b)$ slid to contact, minimizing:
  $$J_{\text{pair}}(\Delta\theta) = \frac{\text{Hull}(P_a \cup P_b(\Delta\theta))}{A'_a + A'_b}$$
  If $\min J_{\text{pair}} < 0.82\,\frac{\text{Hull}(P_a)+\text{Hull}(P_b)}{A'_a+A'_b}$, register $(P_a, P_b)$ as a rigid macro-piece in one greedy variant and in the lattice solver.
* **Why it helps:** L/T pieces interlock naturally in pairs; greedy single-piece placement rarely discovers the complementary rotation.
* **Cheap test:** Run preprocessing ($< 0.1\text{ s}$) on concave L/T files and check if density rises from $0.64\text{–}0.78$ toward $0.80+$.
* **Risk:** Rigid pairs fit poorly near sheet borders; running it as one portfolio variant avoids regressions.

---

### 6. $W=1500$ Strip-Modulo Angle & Score Bias (Area c & e)
* **Formula:** For piece height $h(\theta)$ at angle $\theta$, define strip efficiency:
  $$\eta_W(\theta) = \frac{\lfloor W / (h(\theta)+g)\rfloor \cdot h(\theta)}{W}$$
  Inject the top-4 $\eta_W(\theta)$ angles of the largest piece into Phase 1/2, and add $-0.15\,W\,\eta_W(\theta)$ to one greedy variant's score.
* **Why it helps:** Avoids $300\text{–}500\text{ mm}$ dead top margins across the $6000\text{ mm}$ sheet when $h(\theta)$ poorly divides $1500\text{ mm}$.
* **Cheap test:** Benchmark on 8–30 set files with large pieces.
* **Risk:** Over-biasing $\eta_W$ can hurt irregular interlocking; keep it isolated to one portfolio variant.

## Gemini 4 Hydrogen (High)
Ranked by expected gain per effort:

### 1. (d) Expanded Lattice: Lower Trigger, Antiparallel Pairs, Exact Circle Hex
- **Formula:** Run the lattice solver whenever $LW / \sum A'_i \ge 6$ (replacing $150$). Add a **2-set pair tile**: test rotations $\theta \in \{k\pi/4\}$ of one set $S$ placed at min-bbox offset $(dx,dy)$ against $S$ ($\theta=\pi$ turns L/T shapes into near-rectangles). For single-circle sets (radius $r$, $d=2r+g$), evaluate $k \in \big\{1,\dots,1+\big\lfloor \frac{W-2r}{(\sqrt{3}/2)d}\big\rfloor\big\}$ staggered rows with:
  $$\Delta y = \frac{W-2r}{\max(1, k-1)}, \quad \Delta x = \begin{cases} d & k=1 \\ \max\!\Big(d,\; 2\sqrt{\max(0, d^2-\Delta y^2)}\Big) & k\ge 2 \end{cases}$$
  Total count $= \sum_{j=0}^{k-1}\!\left(1 + \left\lfloor \frac{L - 2r - (j \bmod 2)\Delta x/2}{\Delta x} \right\rfloor\right)$; pick maximizing $k$.
- **Why:** Currently lattice never runs on equal circles ($r=300..500$, where $LW/\sum A' \approx 11..32$) or mid-size L/T sets. This directly fixes the two worst measured density gaps.
- **Cheap test:** Run on circle and L/T subsets (<1 s/file).
- **Risk:** A paired tile may exceed $W/2$ and block multi-row tiling; keep best of 1-set, paired-tile, and Rust.

### 2. (a) Exponential Overlap-Decay Early Stop
- **Formula:** In Phase 3 for $n+1$, track best unscaled overlap ratio $\rho(t) = \min_{\text{workers}} \frac{\sum \text{loss}_{\text{raw}}(t)}{\sum_{\text{set}} A'_i}$. At $t_2 \ge 6\text{ s}$ (baseline $t_1 = 1\text{ s}$), compute decay rate and projected time to reach $\rho_{\text{clear}}=10^{-3}$:
  $$\lambda = \frac{\ln\!\big(\max(\rho(t_1)/\rho(t_2),\, 1+10^{-6})\big)}{t_2 - t_1}, \qquad T_{\text{need}} = \frac{\ln(\rho(t_2)/10^{-3})}{\lambda}$$
  Abort $n+1$ if $\rho(t_2) > 0.02$ and $T_{\text{need}} > 1.5\,T_{\text{rem}}$, or if $t > \max(12\text{ s},\, 0.5\,T_{\text{rem}})$ when $n+1 > N_{\text{est}}$ (Rule 4).
- **Why:** Prevents 60–75 s stalls on infeasible $n+1$ targets in 8–30 set files, finishing faster or freeing time for a fresh seed restart.
- **Cheap test:** Replay logged GLS overlap traces from stalled files offline.
- **Risk:** Early abort before a late basin jump; buffered by the $1.5\,T_{\text{rem}}$ factor and 12 s floor.

### 3. (c) Strip-Envelope Waste Score for Phase 1/2
- **Formula:** Maintain an $x$-frontier $E[0..K-1]$ ($K=64$ horizontal bins, $\Delta y = W/K$, initially $0$). For candidate $p$ spanning bins $[k_0, k_1]$ with rightmost $x$-coordinate $x_p(k)$ in bin $k$, let $\Delta E(p) = \sum_{k=k_0}^{k_1} \max(0,\, x_p(k) - E[k])\Delta y$. Score placements by:
  $$\text{Score}(p) = \frac{\Delta E(p) - A'_p}{W} + 0.15\,(x+w) + 0.02\,y$$
- **Why:** Placing a piece inside an existing concave notch gives $\Delta E(p)=0$ (negative first term), rewarding interlock and penalizing bridging over voids in $O(K)$ time.
- **Cheap test:** Add as one portfolio variant in Rust Phase 1/2 and compare $n$ and density on L/T files.
- **Risk:** Ignores small closed pockets behind $E$; keep existing `RightX` variants in the portfolio.

### 4. (b) Shape-Adjusted Achievable Count $N_{\text{est}}$
- **Formula:** Using convexity $s = \frac{\sum A'_i}{\sum A_{\text{Hull},i}}$ and circularity $c_i = \frac{4\pi A_i}{P_i^2}$, define effective area per piece:
  $$A^{\text{eff}}_i = \begin{cases} \frac{2\sqrt{3}}{\pi}A'_i & \text{if } c_i > 0.95 \\ (0.65 + 0.35/s)A'_i & \text{otherwise} \end{cases}$$
  Estimate $N_{\text{est}} = \left\lfloor \frac{0.8478\,L\,W}{\sum A^{\text{eff}}_i} \right\rfloor$, applying Rule 2's tightened soft cap whenever $n+1 > N_{\text{est}}$.
- **Why:** Accounts for empirical ceilings (~0.66 for L/T shapes with $s\approx 0.55$, <0.77 for circles) instead of applying 0.8478 uniformly.
- **Cheap test:** Compute $N_{\text{est}}$ statically on the 200 held-out files and measure under-prediction rate vs achieved $n$.
- **Risk:** Strongly interlocking shapes can beat $0.65+0.35/s$; use only to trigger soft time caps, never a hard stop.

### 5. (e) Localized Ruin-and-Damp Kick on Phase 3 Strikes
- **Formula:** On GLS strikes 1 and 2 (after 120 stagnant iterations), compute per-piece weighted pain $S_i = \sum_j w_{ij}\,\text{loss}_{ij}$, remove the top $m = \min(6, \lceil 0.15\,N_{\text{pieces}}\rceil)$ pieces, damp all weights $w_{ij} \leftarrow w_{ij}^{0.5}$, and greedily re-insert the $m$ pieces at min-overlap spots across 8 rotations.
- **Why:** GLS weights up to $10^{10}$ lock jammed clusters; removing bottleneck pieces and damping weights breaks deadlocks in 8–30 set layouts.
- **Cheap test:** A/B test on 20 stalled mid-size files measuring final $n$ and solve time.
- **Risk:** Poor re-insertion can spike overlap; snapshot the best layout before kicking and revert if unimproved after 60 iterations.

### 6. (e) Hex-Offset Anchors in Phase 1/2
- **Formula:** For placed piece $j$ (center $(x_{c,j},y_{c,j})$, bbox size $(w_j,h_j)$) and candidate $i$ (size $(w_i,h_i)$), add two anchors before left/down bisection:
  $$\Big(x_{c,j} + \tfrac{w_j+w_i+2g}{4} - \tfrac{w_i}{2},\;\; y_{c,j} + \tfrac{\sqrt{3}(h_j+h_i+2g)}{4} - \tfrac{h_i}{2}\Big)$$
  plus the transposed pair swapping the $\tfrac{1}{4}$ and $\tfrac{\sqrt{3}}{4}$ multipliers.
- **Why:** The existing 7 bbox anchors align pieces on $0^\circ/90^\circ$ axes, trapping circles and rounded shapes in square grids.
- **Cheap test:** Enable on 8-angle Rust variants and measure density on circle/rounded files.
- **Risk:** Adds ~28% candidate evaluations per piece; restrict to coarse-angle variants to stay within the 10% budget.

## Gemini 4 Neon (High)
Ranked by expected gain per effort:

**1. Expanded-Sheet Homotopy Warm Start (Area e)**
- **Formula:** For 2 of 4 parallel Phase 3 attempts, pack n+1 sets greedily with unbounded length to get `L0 = max_i(x_i+w_i)`. If `L0 > L`, scale x-origins via `x'_i = x_i*(L-w_i)/(L0-w_i)`. If `L0/L > 1.08`, separate at `L1 = (L+L0)/2` first, then scale to `L`.
- **Why:** Appending one set to the best n-layout traps all overlap in one basin. Horizontal scaling spreads the 3-12% deficit globally, helping GLS solve mid-size (8-30) sets.
- **Cheap test:** Run on 20 mid-size files hitting 82 s. Compare final n and runtime.
- **Risk:** Half the slots start worse than `best n + 1` on tight irregular sets.

**2. Strip-Fitted k-Row Lattice and Antiparallel Pair Tiles (Area d)**
- **Formula:** Lower the lattice trigger from `L*W/sum(A') >= 150` to `>= 6`. For `k in {2,3,4,5}`, fix row spacing `dy = (W-h_tile)/(k-1)` instead of minimizing `dy`, then bisect `dx` across shifts. Add two tile options: 2-set antiparallel pairs (`theta2 = theta1+pi`) for polygons, and exact k-row circle pitch `p(k) = max(d, 2*sqrt(max(0, d^2-dy^2)))` with `d = 2*r+g`, `dy = (W-2*r)/(k-1)` (valid for `k=2`, or `k>=3` if `2*dy >= d`).
- **Why:** Stretching `dy` to both walls shrinks `dx` through row interlocking. This fixes large circles (`r=300..500`) and pairs concave L/T shapes into dense strips.
- **Cheap test:** Benchmark alone on circle and concave subsets (< 1 s per file).
- **Risk:** Minor extra time before Phase 3 when periodic tilings lose to irregular layouts.

**3. Overlap-Floor Early Abort (Area a)**
- **Formula:** After failed parallel batch `b`, compute `R_b = min_k(O_min,k)/sum(A_i)`, where `O_min,k` is attempt `k`'s lowest sum of pair overlap proxies (mm^2). Abort `n+1` if `R_1 > 0.10`, or if `b >= 2`, `R_b > 0.03`, and `(R_{b-1}-R_b)/R_{b-1} < 0.15`.
- **Why:** Infeasible `n+1` targets stall at a nonzero overlap floor. Aborting early cuts wasted mid-size runs from 82 s to 15-25 s.
- **Cheap test:** Log `R_b` on existing 200-file traces. Measure time saved versus false aborts offline.
- **Risk:** May stop a rare feasible `n+1` that breaks free on batch 3+.

**4. Concavity- and Strip-Adjusted Density Ceiling (Areas b, a)**
- **Formula:** Using existing `HullA_i` and min-area-rectangle width `w_MAR,i`, set `gamma = sum(A_i)/sum(HullA_i)` and `w_max = max_i(w_MAR,i)`. Define `d_cap = min(0.86, (0.88 - 0.35*(1-gamma))*(1 - 0.25*w_max/W))` and pre-search estimate `N_est = floor(d_cap*L*W/sum(A'_i))`. Trigger the 15 s soft cap when `d(n+1) > d_cap`.
- **Why:** Replaces fixed 0.8478 with a ceiling reflecting concavity and strip-width quantization, cutting wasted Phase 3 time on L/T shapes and large circles.
- **Cheap test:** Fit the two slopes by 95th-percentile quantile regression with 5-fold cross-validation on 200 held-out files.
- **Risk:** Tightly interlocking L-pairs can exceed `d_cap` and receive only 15 s.

**5. Right-Frontier Trapped-Void Score (Area c)**
- **Formula:** Split `y in [0, W]` into `M = 150` bins (`dy = 10 mm`) storing right frontier `F[j]`. For candidate placement `p` of piece `P` (area `A_P`, height `h_P`), set `F'[j] = max(F[j], x_max(P,j))` and `dV(p) = dy*sum_{j in bins(P)}(F'[j]-F[j]) - A_P`. Add score `S_void(p) = (x+w) + kappa*dV(p)/h_P` with `kappa in {0.5, 1.5}`.
- **Why:** Filling a concave pocket behind `F[j]` gives negative `dV(p)`, rewarding L/T interlocking and circle valleys in `O(M)` time.
- **Cheap test:** Add to Phase 1/2 and compare greedy `n` and strip length on all 200 files.
- **Risk:** Can favor local void filling over global length on convex rectangular sets.

**6. Tangent and Reflex-Vertex Anchors (Area e)**
- **Formula:** For circles, add tangents from placed `(c1,r1), (c2,r2)` with `R_k = r_k+r+g`, `d = ||c2-c1|| < R1+R2`, `a = (R1^2-R2^2+d^2)/(2*d)`, `h = sqrt(R1^2-a^2)`, `p_pm = c1 + (a/d)*(c2-c1) +- (h/d)*(c2-c1)^perp`, plus wall tangents `x = c1_x + sqrt(R1^2-(y-c1_y)^2)` for `y in {r, W-r}`. For polygons, add reflex-vertex anchors `v + (g+1)*n_v` along outward bisector `n_v`.
- **Why:** Axis-aligned bbox sliding misses diagonal circle contacts and concave inner notches.
- **Cheap test:** Enable on circle and concave subsets. Compare greedy `n` versus runtime.
- **Risk:** Extra anchors slow Phase 1/2 unless circle pairs are filtered by `d < R1+R2`.
