// Ownership map: holders on the left, companies on the right, one line per
// holding. Picking a name colours its lines and prints the share on each.
import { esc, fmtPct } from "../format.js";

const crossings = (links, posO, posC) => {
  let n = 0;
  for (let i = 0; i < links.length; i += 1) {
    for (let j = i + 1; j < links.length; j += 1) {
      const a = links[i], b = links[j];
      if ((posO.get(a.owner) - posO.get(b.owner)) * (posC.get(a.company) - posC.get(b.company)) < 0) n += 1;
    }
  }
  return n;
};

// Order both columns so few lines cross: each name moves to the average
// position of the names it is linked to, a few times over, best result kept.
export function orderColumns(owners, companies, links) {
  let o = [...owners], c = [...companies];
  const index = (list) => new Map(list.map((id, i) => [id, i]));
  const settle = (list, mine, theirs, pos) => {
    const at = new Map(list.map((id) => {
      const ps = links.filter((l) => l[mine] === id).map((l) => pos.get(l[theirs]));
      return [id, ps.length ? ps.reduce((s, x) => s + x, 0) / ps.length : 0];
    }));
    return [...list].sort((a, b) => at.get(a) - at.get(b));
  };
  let best = null;
  for (let i = 0; i < 12; i += 1) {
    c = settle(c, "company", "owner", index(o));
    const score = crossings(links, index(o), index(c));
    if (!best || score < best.score) best = { score, owners: o, companies: c };
    o = settle(o, "owner", "company", index(c));
  }
  return best;
}

// Centre of each row, given the height of the rows and where each would like to
// sit: in order, never overlapping, inside the drawing.
function place(heights, wish, H) {
  const y = [];
  let top = 0;
  heights.forEach((h, i) => {
    y[i] = Math.max(top + h / 2, wish[i]);
    top = y[i] + h / 2;
  });
  let bottom = H;
  for (let i = heights.length - 1; i >= 0; i -= 1) {
    y[i] = Math.min(y[i], bottom - heights[i] / 2);
    bottom = y[i] - heights[i] / 2;
  }
  return y;
}

// owners: [{ id, name, note }], companies: [{ id, name, note }]
// links: [{ owner, company, pct }]; ids are unique across both columns.
// onSelect(id) runs when a name is picked. heads: [left, right] column titles.
export function ownerMap(el, { owners, companies, links, selected, heads, onSelect }) {
  const best = orderColumns(owners.map((x) => x.id), companies.map((x) => x.id), links);
  const byId = new Map([...owners, ...companies].map((x) => [x.id, x]));
  const row = (id, side) => {
    const x = byId.get(id);
    return `<button type="button" class="om-node om-${side}" data-id="${esc(id)}"><span class="om-name">${esc(x.name)}</span>
      ${x.note ? `<span class="om-note">${esc(x.note)}</span>` : ""}<span class="om-pct num" hidden></span></button>`;
  };
  el.innerHTML = `<div class="om-heads"><span>${esc(heads[0])}</span><span>${esc(heads[1])}</span></div>
    <div class="om"><svg class="om-lines" aria-hidden="true"></svg>
      <div class="om-col" data-col="owner">${best.owners.map((id) => row(id, "owner")).join("")}</div>
      <div class="om-col" data-col="company">${best.companies.map((id) => row(id, "company")).join("")}</div></div>`;
  const box = el.querySelector(".om");
  const svg = el.querySelector("svg");
  const nodes = new Map([...el.querySelectorAll(".om-node")].map((n) => [n.dataset.id, n]));

  let current = nodes.has(selected) ? selected : null;
  const layout = () => {
    const W = box.clientWidth;
    if (!W) return;
    paint(); // the shares take up room, so set them before measuring
    const height = (ids) => ids.map((id) => nodes.get(id).offsetHeight + 6);
    const hO = height(best.owners), hC = height(best.companies);
    const sum = (a) => a.reduce((s, x) => s + x, 0);
    const H = Math.max(sum(hO), sum(hC));
    const y = new Map();
    // The fuller column is spread evenly; the other sits level with its links.
    const even = (ids, hs) => {
      const gap = (H - sum(hs)) / ids.length;
      let top = 0;
      ids.forEach((id, i) => { y.set(id, top + (hs[i] + gap) / 2); top += hs[i] + gap; });
    };
    const follow = (ids, hs, mine, theirs) => {
      const wish = ids.map((id) => {
        const ys = links.filter((l) => l[mine] === id).map((l) => y.get(l[theirs]));
        return ys.length ? sum(ys) / ys.length : H / 2;
      });
      place(hs, wish, H).forEach((v, i) => y.set(ids[i], v));
    };
    if (sum(hC) >= sum(hO)) {
      even(best.companies, hC);
      follow(best.owners, hO, "owner", "company");
    } else {
      even(best.owners, hO);
      follow(best.companies, hC, "company", "owner");
    }
    box.style.height = `${Math.ceil(H)}px`;
    for (const [id, n] of nodes) n.style.top = `${(y.get(id) - n.offsetHeight / 2).toFixed(1)}px`;
    const [colO, colC] = el.querySelectorAll(".om-col");
    const x1 = colO.offsetLeft + colO.offsetWidth, x2 = colC.offsetLeft, mid = (x1 + x2) / 2;
    svg.setAttribute("viewBox", `0 0 ${W} ${Math.ceil(H)}`);
    svg.innerHTML = links.map((l, i) => `<path data-l="${i}" d="M${x1},${y.get(l.owner).toFixed(1)} C${mid},${y.get(l.owner).toFixed(1)} ${mid},${y.get(l.company).toFixed(1)} ${x2},${y.get(l.company).toFixed(1)}"
      style="stroke-width:${(1 + Math.min(100, l.pct) * 0.09).toFixed(1)}"/>`).join("");
    paintLines();
  };

  const paint = () => {
    const near = new Map();
    links.forEach((l) => {
      if (l.owner === current) near.set(l.company, l.pct);
      if (l.company === current) near.set(l.owner, l.pct);
    });
    for (const [id, n] of nodes) {
      n.classList.toggle("on", id === current);
      n.classList.toggle("near", near.has(id));
      n.setAttribute("aria-pressed", String(id === current));
      const pct = n.querySelector(".om-pct");
      pct.hidden = !near.has(id);
      pct.textContent = near.has(id) ? fmtPct(near.get(id)) : "";
    }
  };
  const paintLines = () => {
    svg.querySelectorAll("path").forEach((p) => {
      const l = links[Number(p.dataset.l)];
      const on = l.owner === current || l.company === current;
      p.classList.toggle("on", on);
      if (on) svg.appendChild(p); // draw picked lines over the grey ones
    });
  };
  for (const [id, n] of nodes) {
    n.addEventListener("click", () => {
      current = id;
      layout();
      onSelect(id);
    });
  }
  layout();
  // Boxes change size when the web font arrives, the page is resized or a share
  // appears; lay out again so they never overlap.
  const watch = new ResizeObserver(layout);
  nodes.forEach((n) => watch.observe(n));
}
