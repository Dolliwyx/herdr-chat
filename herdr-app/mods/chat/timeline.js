// The timeline's own scroller. Only the rows on screen (plus some margin)
// are built, as ordinary elements, so cards can have their own click and
// hover handlers (rows of the app's virtual lists can't). Each row's height
// is measured with on_size_change once drawn; unmeasured rows use an
// estimate. While sticky, the last row's bottom is pinned to the viewport's
// bottom (absolute bottom 0), so a growing streamed answer needs no second
// layout pass. Scrolling up unsticks; reaching the bottom sticks again.
// A new row is drawn in the frame that makes room for it, with no fade: the
// rows above move at once, so a fade would show a blank hole first (#16).
//
// Every height and offset here is in layout px, the unit top() and bottom()
// take. What the window reports (on_size_change, a wheel's delta) is in window
// pt, layout px × the UI zoom: `scale()` (the mod's, util.js uiScale) converts
// each one where it's read (#28). A row's height in layout px doesn't change
// with the zoom (its text sizes are layout px), so a stored height stays right
// across a zoom change; the viewport's doesn't, so viewH is derived from its
// reported height at the current scale.

import { div } from "gpui-kit";
import { v_flex } from "gpui-base";

const OVERSCAN = 400;
const CACHE_AHEAD = 240; // warm retained blocks just beyond the rows we draw
const EST = { user: 80, assistant: 120, thinking: 34, tool: 44, notice: 32, custom: 56, group: 40, footer: 32, activity: 38 };

export class Timeline {
  // scale(): window pt per layout px, read when a size or a wheel event comes in.
  constructor(id, scale) {
    this.id = id;
    this.scale = scale;
    this.heights = new Map();
    this.widths = new Map(); // row id → the width (layout px) its height was measured at
    this.offsets = new Map();
    this.sticky = true;
    this.top = 0;
    this.total = 0;
    this.shown = [];
    this.viewPt = 0; // the viewport's height as reported (window pt)
    this.anchor = null; // history went in front: {rows: [{id, dy}] on screen then, laid: `laid` then}
    this.laid = null; // the last view()'s layout: {items, offs (layout px)}
    this.heightsSeen = null; // debug only (trace()): row id → [[ms, height]…], the heights it was measured at
  }

  get viewH() {
    return this.viewPt / this.scale();
  }

  h(r) {
    return this.heights.get(r.id) ?? r.estimate ?? EST[r.kind === "item" ? r.item.kind : r.kind] ?? 60;
  }

  scrollBy(dy) {
    if (this.sticky && dy > 0) {
      this.sticky = false;
      this.top = Math.max(0, this.total - this.viewH);
    }
    if (this.sticky) return;
    this.top -= dy;
    if (this.top < 0) this.top = 0;
    if (this.top >= this.total - this.viewH - 2) this.sticky = true;
  }

  // Debug: the rows built, in order, each with its y in the viewport (layout px).
  rowsAt() {
    return [...this.offsets].map(([id, o]) => ({ id, y: Math.round(o - this.top) }));
  }

  trace(debug) {
    this.heightsSeen = debug.trace();
  }

  toBottom() {
    this.sticky = true;
  }

  // Items were put in front (history): keep what's on screen where it is. The
  // next view() finds one of the rows shown now and puts it back at the same
  // y. (The items themselves don't say how much room they take: tools and
  // thinking fold into groups, and some items draw nothing.) When none of them
  // is left (all regrouped), top moves by as much as the first row that was
  // there before did: the estimated height of the new rows in front of it.
  prepended() {
    if (this.sticky) return;
    this.anchor = { rows: this.shown.map((id) => ({ id, dy: (this.offsets.get(id) ?? 0) - this.top })), laid: this.laid };
  }

  // The view's top after a prepend, laid out at `offs` now (null: leave it).
  anchored(items, offs) {
    const index = new Map(items.map((it, i) => [it.id, i]));
    const kept = this.anchor.rows.find((x) => index.has(x.id));
    if (kept) return offs[index.get(kept.id)] - kept.dy;
    const was = this.anchor.laid;
    if (!was) return null;
    const before = new Map(was.items.map((it, i) => [it.id, i]));
    const i = items.findIndex((it) => before.has(it.id));
    return i < 0 ? null : this.top + offs[i] - was.offs[before.get(items[i].id)];
  }

  // Also used before render to prepare retained views. Only view() commits the
  // scroll position and prepend anchor, which describe the last drawn rows.
  layout(items) {
    if (this.layoutCache?.items !== items || this.heightsChanged) {
      const offs = new Array(items.length);
      let total = 0;
      for (let i = 0; i < items.length; i++) {
        offs[i] = total;
        total += this.h(items[i]);
      }
      this.layoutCache = { items, offs, total };
      this.heightsChanged = false;
    }
    const { offs, total } = this.layoutCache;
    const viewH = this.viewH;
    const bottom = this.sticky || total <= viewH;
    const anchor = !bottom && this.anchor ? this.anchored(items, offs) : null;
    const top = bottom ? Math.max(0, total - viewH) : Math.max(0, Math.min(anchor ?? this.top, total - viewH));
    let start = 0, end = items.length;
    if (bottom) {
      start = end;
      while (start > 0 && total - (offs[start] ?? total) < viewH + OVERSCAN) start--;
    } else {
      // First row whose bottom reaches the overscan, even deep in history.
      let hi = end;
      while (start < hi) {
        const mid = Math.floor((start + hi) / 2);
        if ((offs[mid + 1] ?? total) < top - OVERSCAN) start = mid + 1;
        else hi = mid;
      }
      end = start;
      while (end < items.length && offs[end] < top + viewH + OVERSCAN) end++;
    }
    let from = start, to = end;
    while (from > 0 && offs[from] >= top - OVERSCAN - CACHE_AHEAD) from--;
    while (to < items.length && offs[to] < top + viewH + OVERSCAN + CACHE_AHEAD) to++;
    return { offs, total, viewH, top, start, end, from, to };
  }

  // items: the rows (rows.js); row(r): its element; onNearTop(): page older
  // items; thumb: the scrollbar's color (drawn at the pane's edge while scrolled up).
  view(items, row, { onNearTop, onRange, onScroll, onStickyChange, thumb } = {}) {
    const range = this.layout(items);
    const { offs, total, viewH, top, start, end } = range;
    this.laid = this.layoutCache;
    this.total = total;
    this.top = top;
    this.anchor = null;
    const place = (e) => total <= viewH ? e.top(0) : this.sticky ? e.bottom(0) : e.top((offs[start] ?? 0) - top);
    const rows = items.slice(start, end);
    this.offsets = new Map(rows.map((r, i) => [r.id, offs[start + i]]));
    this.shown = rows.map((r) => r.id);
    onRange?.(range);
    if (this.sticky ? total < viewH : top < Math.max(300, viewH)) onNearTop?.();
    const measured = (it) => div().id(`row-${it.id}`).w_full()
      .child(row(it)).on_size_change((s, cx) => {
      const h = s.height / this.scale();
      const w = s.width / this.scale();
      const old = this.heights.get(it.id);
      const rewrapped = Math.abs((this.widths.get(it.id) ?? w) - w) >= 0.5; // the pane's width or the zoom changed
      this.widths.set(it.id, w);
      if (old !== undefined && Math.abs(old - h) < 0.01) return;
      const was = this.h(it); // the height it was laid out with: its last measure, else the estimate
      this.heights.set(it.id, h);
      this.heightsChanged = true;
      this.heightsSeen?.add(it.id, Math.round(h));
      // The rows after it move by as much, so their offsets (a prepend's anchor) do too.
      const off = this.offsets.get(it.id);
      if (off !== undefined) {
        for (const [id, o] of this.offsets) if (o > off) this.offsets.set(id, o + h - was);
        // A row whose top is above the view changed size: keep what's on screen still.
        const entirelyAbove = off + was <= this.top;
        const straddles = off < this.top && !entirelyAbove;
        // A straddling row keeps its bottom (the view moves) when it shrank (a "Show less" stays
        // under the pointer), rewrapped to a new width (zoom, resize) or was first measured (its
        // estimate corrected). Only one whose content grew keeps its top: it grows downward, and
        // the text being read stays put (#91).
        const keepsBottom = straddles && (h < was || rewrapped || old === undefined);
        if (!this.sticky && (entirelyAbove || keepsBottom)) this.top += h - was;
      }
      // Sticky, a known row growing needs no redraw: it's pinned to the bottom.
      if (!this.sticky || old === undefined) cx.notify();
    });
    return div().id(this.id).relative().flex_1().min_h(0).w_full().overflow_hidden()
      .on_size_change((s, cx) => {
        if (s.height === this.viewPt) return;
        this.viewPt = s.height;
        cx.notify();
      })
      .on_scroll_wheel((e, cx) => {
        const before = [this.top, this.sticky];
        this.scrollBy(e.delta.y / this.scale()); // window pt: the content follows the finger
        if (before[1] !== this.sticky) onStickyChange();
        if (before[0] !== this.top || before[1] !== this.sticky) {
          onScroll?.(cx);
          cx.notify();
        }
      })
      .child(place(v_flex().absolute().left(0).right(0)).children(rows.map(measured)))
      .when(!this.sticky && total > viewH && Boolean(thumb), (e) => {
        const h = Math.max(28, (viewH * viewH) / total);
        const y = ((viewH - h) * this.top) / Math.max(1, total - viewH);
        return e.child(div().absolute().right(3).top(y).w(5).h(h).rounded(3).bg(thumb));
      });
  }
}
