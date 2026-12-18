# Câu trả lời của Gemini Helium (High) qua agy -p

Câu hỏi: results/agy_cau_hoi_helium.txt

Ranked by expected gain per effort:

### 1. Additive, ratio-capped GLS weights *(Area e)*
- **Formula:** Let $L_{\max} = \max_{a,b} \ell_{ab}$. If $L_{\max} > 0$, update each pair weight:
  $$w_{ij} \leftarrow \begin{cases} 1 + \gamma (w_{ij} - 1) & \text{if } \ell_{ij} = 0 \\ w_{ij} + \eta\,\dfrac{\ell_{ij}}{L_{\max}} & \text{if } \ell_{ij} > 0 \end{cases}, \qquad w_{ij} \leftarrow \min(w_{ij},\; R_{\max}\,\bar{w})$$
  Start with $\gamma = 0.95$, $\eta = 1.0$, $R_{\max} = 50$, where $\bar{w}$ is the mean weight of pairs with $w_{ij} > 1$.
- **Why it helps:** Multiplicative updates ($1.2$–$2.0\times$) hit `1e10` within ~40–100 iterations, making non-dominant overlaps effectively invisible and causing 8–30-set layouts to cycle between the same deadlocked pairs. Additive updates with a ratio cap preserve escape pressure without blinding the optimizer.
- **Cheap test:** Five-line swap in Phase 3; benchmark on the mid-size 8–30-set files for both solved $n$ and median time-to-feasibility.
- **Risk:** Slower escape from stubborn local traps if $R_{\max}$ is too small; sweep $R_{\max} \in \{25, 50, 200\}$.

### 2. Coarse-to-fine smoothing $\varepsilon$ *(Area e)*
- **Formula:** Recompute $\varepsilon$ once per GLS outer step from the largest positive pole penetration $pd_{\max} = \max_{i<j} pd_{ij}$:
  $$\varepsilon = \text{clamp}\!\big(0.5\,pd_{\max},\; \max(0.25\,g,\, 0.001\,D),\; 0.03\,D\big)$$
  Keep $\varepsilon$ fixed inside each inner descent loop so the objective stays stationary.
- **Why it helps:** For a 1000 mm piece, fixed $\varepsilon = 0.01D = 10\text{ mm}$ is $10\times$ larger than the $1\text{ mm}$ gap. It blurs final feasibility and creates phantom cushions. Raising $\varepsilon$ early smooths deep overlaps; shrinking it late resolves exact $1\text{ mm}$ clearances.
- **Cheap test:** Run Phase 3 on 20 stalled mid-size and concave files; compare feasible-count rate and final-iteration residual overlap.
- **Risk:** Updating $\varepsilon$ too frequently can destabilize strike counting; freeze it per strike or smooth with an exponential moving average.

### 3. Rigorous pigeonhole inscribed-disk upper bound *(Area b)*
- **Formula:** Let $\rho_i$ be the exact largest inscribed circle radius inside piece $i$ (e.g., max interior pole radius). For each distinct $r_0 \in \{\rho_i\}$, let $m(r_0)$ be the piece count per set with $\rho_i \ge r_0$, $d = 2r_0 + g$, and $H = W - 2r_0$. If $H < 0$, set $n_{\text{ub}} = 0$. Otherwise:
  $$N_{\max}(r_0) = \min_{\substack{k \ge 1 \\ H < kd}}\; k\!\left(1 + \left\lfloor \frac{L - 2r_0}{\sqrt{d^2 - (H/k)^2}} \right\rfloor\right), \qquad n_{\text{ub}} = \min_{r_0} \left\lfloor \frac{N_{\max}(r_0)}{m(r_0)} \right\rfloor$$
  Abort immediately if $n + 1 > n_{\text{ub}}$. (Proof: among any $k+1$ centers in $[0, H]$, two satisfy $|\Delta y| \le H/k$, so $|\Delta x| \ge \sqrt{d^2 - (H/k)^2}$.)
- **Why it helps:** Zero false negatives, exact for strip-constrained circles ($r=500 \Rightarrow 6$, $r=450 \Rightarrow 8$, $r=400 \Rightarrow 14$), and cuts full 82 s wastes on bulky polygons too.
- **Cheap test:** Evaluate formula offline on the 200 held-out files; check zero violations against best known $n$ and measure saved seconds.
- **Risk:** None if $\rho_i$ is strictly inscribed. Loose when $r_0 \ll W/2$.

### 4. Greedy-lift soft time cap *(Area a)*
- **Formula:** Let $d_g$ be the best Steiner density reached in Phase 1/2, and $\Delta d = d(n+1) - d_g$. Keep the `0.8478` cap and otherwise set:
  $$T_{\text{cap}}(n+1) = \min\!\Big(T_{\text{rem}},\; \text{clamp}\!\big(T_0\,e^{-\alpha\max(0,\;\Delta d - \delta_0)},\; T_{\min},\; T_{\text{rem}}\big)\Big)$$
  Initial defaults: $T_0 = 60\text{ s}$, $\delta_0 = 0.03$, $\alpha = 20$, $T_{\min} = 10\text{ s}$.
- **Why it helps:** Unlike convexity or min-width caps, $d_g$ reflects actual interlockability on the $6000 \times 1500$ sheet. Files stuck around $d_g = 0.68$ no longer burn 74 s chasing an unreachable $d = 0.80$.
- **Cheap test:** Replay Phase 3 logs from the 200 held-out files to tune $(T_0, \delta_0, \alpha)$ with zero lost sets.
- **Risk:** Could cut short a valid jump when Phase 1/2 hits a bad trap; keep $T_{\min}$ high enough for one solid attempt.

### 5. Contact-length greedy score *(Area c)*
- **Formula:** Add one portfolio variant using lexicographic score $(S, y, x)$ with:
  $$S = (x + w) - \lambda_w C_{\text{wall}} - \lambda_p C_{\text{pair}}$$
  where $C_{\text{wall}}$ and $C_{\text{pair}}$ are the candidate's boundary lengths within $g + 0.5\text{ mm}$ of sheet walls and placed pieces, respectively (e.g., $\lambda_w = 0.25$, $\lambda_p = 0.15$).
- **Why it helps:** Unlike `RightX`, this rewards flush alignment of L/T legs and flat edges against walls and neighbors directly, reducing thin unfillable slivers without computing void polygons.
- **Cheap test:** Run Phase 1/2 alone on concave L/T files; compare best $n$ and $d_g$ against the existing portfolio.
- **Risk:** Over-weighting contact can build wide vertical walls; keep it as one portfolio member, not a replacement.

### 6. Oblique Bravais lattice with phase-shift clipping *(Area d)*
- **Formula:** Keeping the existing gate and tile $T$, sample 18 angles $\alpha \in [0, \pi)$ and bisect $\mathbf{v}_1 = d(\alpha)(\cos\alpha, \sin\alpha)$ on true copy clearance $\ge g$. For angles $\beta$ with $\sin(\beta - \alpha) > 0.2$, bisect $\mathbf{v}_2 = d(\beta)(\cos\beta, \sin\beta)$ against row $\{k\mathbf{v}_1\}$. Pick $(\mathbf{v}_1, \mathbf{v}_2)$ minimizing $|\mathbf{v}_1 \times \mathbf{v}_2|$, then maximize:
  $$N_{\text{lat}} = \max_{(\delta_x,\delta_y)\in G} \left|\{(i,j) \in \mathbb{Z}^2 : T + (i+\delta_x)\mathbf{v}_1 + (j+\delta_y)\mathbf{v}_2 \subset [0,L]\times[0,W]\}\right|$$
  over a $10\times 10$ grid $G \subset [0,1)^2$, then fill leftover boundaries with Rust.
- **Why it helps:** Replaces axis-aligned rows and six discrete `sx` fractions with the minimum-area periodic lattice in any direction and optimal sheet alignment.
- **Cheap test:** Prototype on high-count concave and asymmetric files; compare tile count against the current lattice solver.
- **Risk:** Higher CPU cost and jagged leftover margins that reduce Rust fill efficiency; cap $\alpha, \beta$ search to 1–2 s.
