// 一组机会，能不能同时成立。worlds.mjs 把他手里可能的结果全部摆出来（每一种结果是一组选项同时成立），这里看：给每种结果配上几成，加起来能不能正好得出页面上那一组数。
//   nearest(结果, 数)    离这组数最近、又能同时成立的一组，和它是怎么合成的。本来就能成立的，回来的就是它自己
// 做法：非负最小二乘，一次只请一种结果进来（Lawson 和 Hanson 的办法）；“几成加起来是十成”当成一行很重的要求放进去
const HEAVY = 64;
export function nearest(sets, p) {
  const m = p.length, on = [], weight = new Map(), size = sets.length, z = new Float64Array(m); let gap = 1; /* gap：十成还差多少 */
  const inner = (a, b) => { let n = HEAVY * HEAVY; for (const i of a) if (b.includes(i)) n += 1; return n; }, aim = (s) => HEAVY * HEAVY + s.reduce((sum, i) => sum + p[i], 0);
  const solve = (list) => { // 正规方程，乔列斯基分解
    const n = list.length, L = Array.from({ length: n }, () => new Float64Array(n)), y = new Float64Array(n);
    for (let i = 0; i < n; i += 1) { for (let j = 0; j <= i; j += 1) { let x = inner(sets[list[i]], sets[list[j]]) + (i === j ? 1e-9 : 0); for (let k = 0; k < j; k += 1) x -= L[i][k] * L[j][k]; if (i === j) { if (x < 1e-11) return null; L[i][i] = Math.sqrt(x); } else L[i][j] = x / L[j][j]; } let b = aim(sets[list[i]]); for (let k = 0; k < i; k += 1) b -= L[i][k] * y[k]; y[i] = b / L[i][i]; }
    for (let i = n - 1; i >= 0; i -= 1) { let b = y[i]; for (let k = i + 1; k < n; k += 1) b -= L[k][i] * y[k]; y[i] = b / L[i][i]; }
    return y;
  };
  const shut = new Set();
  for (let turn = 0; turn < 400; turn += 1) {
    let top = -1, best = 1e-9; const r = Float64Array.from(p, (x, i) => x - z[i]);
    for (let j = 0; j < size; j += 1) { if (weight.has(j) || shut.has(j)) continue; let g = HEAVY * HEAVY * gap; for (const i of sets[j]) g += r[i]; if (g > best) { best = g; top = j; } }
    if (top < 0) break;
    on.push(top); weight.set(top, 0);
    for (;;) {
      const y = solve(on); if (!y) { on.pop(); weight.delete(top); shut.add(top); break; }
      if (y.every((x) => x > 1e-12)) { on.forEach((j, i) => weight.set(j, y[i])); break; }
      let step = 1; on.forEach((j, i) => { if (y[i] <= 1e-12) { const w = weight.get(j), a = w / (w - y[i]); if (a < step) step = a; } });
      on.forEach((j, i) => weight.set(j, weight.get(j) + step * (y[i] - weight.get(j))));
      for (let i = on.length - 1; i >= 0; i -= 1) if (weight.get(on[i]) <= 1e-12) { weight.delete(on[i]); on.splice(i, 1); }
      if (!on.length) break;
    }
    z.fill(0); let all = 0; for (const j of on) { const w = weight.get(j); all += w; for (const i of sets[j]) z[i] += w; } gap = 1 - all;
  }
  const all = on.reduce((sum, j) => sum + weight.get(j), 0) || 1, mix = on.map((j) => [j, weight.get(j) / all]), q = Array(m).fill(0); mix.forEach(([j, w]) => sets[j].forEach((i) => { q[i] += w; }));
  return { p: q, mix, off: q.reduce((sum, x, i) => sum + Math.abs(x - p[i]), 0) };
}
