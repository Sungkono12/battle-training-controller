// slotscout-21 controller for battle.training (Armor, s2/s3 tolerant)
// Strategy: 2xMBT + 2xscout move together to the heaviest objective
// (local tests: this draft beat APC/engineer variants by ~18 points). Movement follows BFS distance fields precomputed in
// hello() over passable tiles (terrainSpeed>0), so buildings/water/ruins
// are routed around instead of driven into.
const FP = 65536;
let H = null, fields = [], W = 0, Ht = 0, pass = null, mined = {}, smoked = {};

function bfs(tx, ty) {
  const d = new Int32Array(W * Ht).fill(-1);
  const q = [ty * W + tx]; d[ty * W + tx] = 0;
  for (let i = 0; i < q.length; i++) {
    const c = q[i], x = c % W, y = (c / W) | 0;
    const nb = [x > 0 ? c - 1 : -1, x < W - 1 ? c + 1 : -1, y > 0 ? c - W : -1, y < Ht - 1 ? c + W : -1];
    for (const n of nb) if (n >= 0 && d[n] < 0 && pass[n]) { d[n] = d[c] + 1; q.push(n); }
  }
  return d;
}
function nearestPassable(tx, ty) {
  if (pass[ty * W + tx]) return [tx, ty];
  for (let r = 1; r < 12; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const x = tx + dx, y = ty + dy;
    if (x >= 0 && y >= 0 && x < W && y < Ht && pass[y * W + x]) return [x, y];
  }
  return [tx, ty];
}
function angDiff(a, b) { let d = (a - b) % 4096; if (d > 2048) d -= 4096; if (d < -2048) d += 4096; return d; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// waypoint: descend the distance field from unit tile, look 3 tiles ahead
function waypoint(u, field) {
  let x = clamp(Math.floor(u.x / FP), 0, W - 1), y = clamp(Math.floor(u.y / FP), 0, Ht - 1);
  for (let step = 0; step < 3; step++) {
    const cur = field[y * W + x]; if (cur <= 0) break;
    let best = cur, bx = x, by = y;
    const cand = [[x-1,y],[x+1,y],[x,y-1],[x,y+1]];
    for (const [cx, cy] of cand) {
      if (cx < 0 || cy < 0 || cx >= W || cy >= Ht) continue;
      const v = field[cy * W + cx];
      if (v >= 0 && v < best) { best = v; bx = cx; by = cy; }
    }
    if (bx === x && by === y) break;
    x = bx; y = by;
  }
  return [(x + 0.5) * FP, (y + 0.5) * FP];
}
function drive(u, tx, ty, stopDist) {
  const dx = tx - u.x, dy = ty - u.y, dist = Math.hypot(dx, dy) / FP;
  if (dist < (stopDist || 0.6)) return { id: u.id, throttle: 0, steer: 0 };
  const want = Math.round(Math.atan2(dy, dx) / (2 * Math.PI) * 4096);
  const diff = angDiff(want, u.heading);
  const steer = clamp(Math.round(diff * 90), -FP, FP);
  const throttle = Math.abs(diff) > 700 ? 12000 : Math.abs(diff) > 300 ? 38000 : FP;
  return { id: u.id, throttle, steer };
}

globalThis.controller = {
  draft(h) {
    const costs = (h.draft && h.draft.costs) || {};
    const squad = ["mbt", "mbt", "scout", "scout"];
    const total = squad.reduce((s, k) => s + (costs[k] || 0), 0);
    return total <= ((h.draft && h.draft.budget) || 12) ? squad : undefined;
  },
  hello(h) {
    H = h; W = h.map.width; Ht = h.map.height;
    const ts = (h.rules && h.rules.terrainSpeed) || null;
    pass = new Uint8Array(W * Ht);
    for (let i = 0; i < W * Ht; i++) {
      const c = h.map.terrain[i];
      pass[i] = ts ? (ts[c] > 0 ? 1 : 0) : ([2, 4, 6, 8].includes(c) ? 0 : 1);
    }
    fields = h.objectives.map(o => {
      const [tx, ty] = nearestPassable(clamp(Math.floor(o.x / FP), 0, W - 1), clamp(Math.floor(o.y / FP), 0, Ht - 1));
      return bfs(tx, ty);
    });
    mined = {}; smoked = {};
  },
  tick(o) {
    if (!H || o.canMove === false) return { units: [] };
    const units = o.units.filter(u => u.alive);
    const objs = o.objectives;
    // rank objectives: heaviest first, centre (weight>=3) opens late in s3
    const order = objs.map((ob, i) => i).sort((a, b) => objs[b].weight - objs[a].weight);
    const heavy = order[0], flank = order.length > 1 ? order[order.length - 1] : order[0];
    const byKind = k => units.filter(u => u.kind === k);
    const mbt = byKind("mbt")[0], apc = byKind("apc")[0], scout = byKind("scout")[0], eng = byKind("engineer")[0];
    const orders = [];
    const centreOpen = o.tick >= 500;

    function combat(order, u, rangeTiles) {
      let best = null, bd = 1e9;
      for (const c of o.contacts) {
        const d = Math.hypot(c.x - u.x, c.y - u.y) / FP;
        // focus fire: prefer low hp, then close
        const score = d + (c.hpFrac / FP) * 6;
        if (d <= rangeTiles && score < bd) { bd = score; best = c; }
      }
      if (best) {
        // lead the target a little by its heading/speed
        const lead = 0.35;
        const px = Math.round(best.x + Math.cos(best.heading / 4096 * 2 * Math.PI) * best.speed * 20 * lead);
        const py = Math.round(best.y + Math.sin(best.heading / 4096 * 2 * Math.PI) * best.speed * 20 * lead);
        order.aimAt = [px, py];
        const wantA = Math.round(Math.atan2(py-u.y, px-u.x)/(2*Math.PI)*4096);
        if (u.reload === 0 && Math.abs(angDiff(wantA, u.turret)) < 90 && (u.ammo === undefined || u.ammo !== 0)) order.fire = [px, py];
        // halt to shoot straight in s3 (move dispersion), unless point-blank brawl
        if (bd > 6 && u.kind === "mbt") order.throttle = 0;
      }
      return best;
    }
    function dodge(order, u) {
      for (const inc of (o.incoming || [])) {
        if (Math.hypot(inc.x - u.x, inc.y - u.y) / FP < 3.5 && inc.ticks < 20) {
          const a = u.heading + 1024;
          const d = drive(u, u.x + Math.cos(a / 4096 * 2 * Math.PI) * 6 * FP, u.y + Math.sin(a / 4096 * 2 * Math.PI) * 6 * FP, 0);
          order.throttle = d.throttle; order.steer = d.steer;
        }
      }
    }

    for (const u of units) {
      let order;
      const targetObj = heavy;
      const ob = objs[targetObj];
      const distObj = Math.hypot(ob.x - u.x, ob.y - u.y) / FP;
      const holdRadius = (ob.radius || 4 * FP) / FP;

      if (u === eng && mbt) {
        // trail the MBT; mine the heavy point once inside, smoke when hurt
        const wp = waypoint(u, fields[heavy]);
        order = drive(u, wp[0], wp[1], 1.2);
        if (distObj < holdRadius && !mined[u.id] && u.charges && u.charges.mine > 0) { order.ability = "mine"; mined[u.id] = 1; }
        if (u.hp < u.maxHp * 0.45 && !smoked[u.id] && u.charges && u.charges.smoke > 0 && o.contacts.length) { order.ability = "smoke"; smoked[u.id] = 1; }
      } else if (u === mbt && distObj < holdRadius + 5 && o.contacts.length) {
        order = { id: u.id, throttle: 0, steer: 0 }; // set up and shoot
      } else {
        const wp = waypoint(u, fields[targetObj]);
        // APC/scout sit inside radius; MBT stops at edge as escort
        const stop = u === mbt ? Math.max(1, holdRadius - 1) : 0.8;
        order = (distObj < stop && centreOpen !== false) ? { id: u.id, throttle: 0, steer: 0 } : drive(u, wp[0], wp[1], 0.4);
        if (!centreOpen && targetObj === heavy && objs[heavy].weight >= 3 && distObj < holdRadius + 2) {
          order = { id: u.id, throttle: 0, steer: 0 }; // wait at the gate, don't waste position
        }
      }
      const range = u.kind === "mbt" ? 29 : u.kind === "scout" ? 17 : u.kind === "apc" ? 13 : 7;
      if (u.kind !== "engineer") combat(order, u, range);
      else if (o.contacts.length) { const c = o.contacts[0]; order.aimAt = [c.x, c.y]; if (u.reload2 === 0) order.fire = true; }
      dodge(order, u);
      orders.push(order);
    }
    return { units: orders };
  },
};
