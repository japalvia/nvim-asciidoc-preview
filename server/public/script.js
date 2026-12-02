// Returns the document y position of a source line, interpolated between the
// blocks tagged with `srcline-<n>` by the server. Returns -1 if there are none.
function getLinePosition(line) {
  const anchors = [];
  document.querySelectorAll('[class*="srcline-"]').forEach((el) => {
    const m = el.className.match(/(?:^|\s)srcline-(\d+)(?:\s|$)/);
    if (m) {
      const top = el.getBoundingClientRect().top + window.scrollY;
      anchors.push({ line: parseInt(m[1]), top: top });
    }
  });
  anchors.sort((a, b) => a.line - b.line || a.top - b.top);
  let prev = null;
  let next = null;
  for (const a of anchors) {
    if (a.line <= line) prev = a;
    else {
      next = a;
      break;
    }
  }
  if (prev == null) return anchors.length ? 0 : -1;
  if (next == null) return prev.top;
  const ratio = (line - prev.line) / (next.line - prev.line);
  return prev.top + Math.max(0, ratio * (next.top - prev.top));
}

// scroll so that the source line is at about a third of the window height
function scrollToLine(line, behavior) {
  const pos = getLinePosition(line);
  if (pos < 0) return false;
  window.scrollTo({
    top: Math.max(0, Math.round(pos - window.innerHeight / 3)),
    behavior: behavior,
  });
  return true;
}

// Returns the numbers of a role `<prefix>-<n>_<n>...` of an element.
function roleNumbers(el, prefix) {
  const m = el.className.match(new RegExp(`(?:^|\\s)${prefix}-(\\d+(?:_\\d+)*)(?:\\s|$)`));
  return m ? m[1].split("_").map(Number) : null;
}

// Returns the targets to highlight: `{ el, hl, first, last }`, with the
// element `el` of a source line range `first`-`last` and the part `hl` of it
// to highlight. A block covers its own line up to the line before the next
// block. Table rows and description list terms are targets of their own.
function getTargets() {
  const blocks = [];
  document.querySelectorAll('[class*="srcline-"]').forEach((el) => {
    const line = (roleNumbers(el, "srcline") || [])[0];
    if (line !== undefined) blocks.push({ el, line });
  });
  const lines = [...new Set(blocks.map((b) => b.line))].sort((a, b) => a - b);
  const blockEnd = (line) => {
    const next = lines.find((l) => l > line);
    return next === undefined ? Infinity : next - 1;
  };

  const targets = [];
  const addGroup = (items, end) => {
    // items: `{ el, line }` in source order, the last one ends at `end`
    items.forEach((item, i) => {
      const last = i + 1 < items.length ? items[i + 1].line - 1 : end;
      targets.push({ el: item.el, hl: item.hl || item.el, first: item.line, last });
    });
  };

  for (const b of blocks) {
    const end = blockEnd(b.line);
    const hasChildren = b.el.querySelector('[class*="srcline-"]') != null;
    let hl = b.el;
    if (hasChildren || b.el.tagName == "LI") {
      // only the own part, not the nested blocks
      hl = b.el.querySelector(":scope > :is(h1,h2,h3,h4,h5,h6,.title,p)") ||
        (b.el.tagName == "LI" || b.el.classList.contains("sect1") ? null : b.el);
    }
    if (hl) targets.push({ el: b.el, hl, first: b.line, last: end });

    // table rows (in output order: head, foot, body)
    const rows = roleNumbers(b.el, "srcrows");
    if (rows) {
      const trs = ["thead", "tfoot", "tbody"].flatMap((s) => [
        ...b.el.querySelectorAll(`:scope > ${s} > tr`),
      ]);
      if (trs.length == rows.length)
        addGroup(rows.map((line, i) => ({ el: trs[i], line })), end);
    }
    // description list terms (highlights the term)
    const items = roleNumbers(b.el, "srcitems");
    if (items) {
      const dts = [...b.el.querySelectorAll(":scope > dl > dt")];
      const firsts = dts.filter((dt) => !dt.previousElementSibling ||
        dt.previousElementSibling.tagName != "DT");
      if (firsts.length == items.length)
        addGroup(items.map((line, i) => ({ el: firsts[i], line })), end);
    }
  }
  return targets;
}

// Highlights the blocks, rows and items of the selected source lines
// (`{ first, last, bg, fg }`) like the cursor line or visual selection in
// Neovim. Without a selection the highlight is removed.
//
// A target that contains another selected target (a table and its row, a list
// item and its nested items, ...) is skipped, so only the innermost is shown.
function highlightSelection(sel) {
  document
    .querySelectorAll(".nvim-selected")
    .forEach((el) => el.classList.remove("nvim-selected"));
  if (!sel) return;

  let style = document.getElementById("nvim-selection-style");
  if (!style) {
    style = document.createElement("style");
    style.id = "nvim-selection-style";
    document.head.appendChild(style);
  }
  const bg = sel.bg || "rgba(255, 215, 0, 0.35)";
  style.textContent =
    `.nvim-selected { background-color: ${bg} !important;` +
    (sel.fg ? ` color: ${sel.fg} !important;` : "") +
    ` outline: 2px solid ${bg}; outline-offset: 2px; }` +
    ` tr.nvim-selected > td, tr.nvim-selected > th { background-color: ${bg} !important; }`;

  const hit = getTargets().filter((t) => t.first <= sel.last && t.last >= sel.first);
  for (const t of hit) {
    if (hit.some((o) => o !== t && t.el.contains(o.el) && t.el !== o.el)) continue;
    t.hl.classList.add("nvim-selected");
  }
}

// subscribe on server
const es = new EventSource(
  `/api/actions/subscribe?v=${window.previewVersion ?? ""}`,
);

// receive server event for page reload
es.onmessage = (e) => {
  // check if is server close message
  if (e.data == "close") window.location.reload();
  // highlight the selected source lines (`sel:<json>`), `sel:` clears
  if (e.data.startsWith("sel:")) {
    const json = e.data.slice(4);
    highlightSelection(json ? JSON.parse(json) : null);
    return;
  }
  // scroll only to a source line
  if (e.data.startsWith("line:")) {
    scrollToLine(parseInt(e.data.slice(5)), "smooth");
    return;
  }
  // split `<position>` or `<position>;<line>`
  const [posData, lineData] = e.data.split(";");
  // get url parameters
  const params = new URL(window.location).searchParams;
  // get scroll position
  let pos = parseInt(posData);
  // check scroll type
  if (pos == -1) {
    // dont scroll, keep current preview page position
    pos = `${parseInt(window.scrollY)}px`;
  } else {
    // check and set scroll position in percent
    pos = isNaN(pos) || pos < 0 ? 0 : pos > 100 ? 100 : pos;
  }
  // set parameter 'scroll' for reload
  params.set("scroll", pos);
  if (lineData) params.set("line", lineData);
  else params.delete("line");
  // set url parameter and reload (if new params change url)
  window.location.search = params.toString();
};

// run script after page is loaded
addEventListener("load", (e) => {
  // highlight the selection again after a reload
  fetch("/api/preview")
    .then((r) => r.json())
    .then((d) => highlightSelection(d.file.selection))
    .catch(() => {});
  // get url parameters
  const params = new URL(window.location).searchParams;
  // scroll to the source line if given
  const lineParam = parseInt(params.get("line"));
  if (!isNaN(lineParam) && scrollToLine(lineParam, "instant")) return;
  // get 'scroll' parameter
  const scrollParam = params.get("scroll");
  // check 'scroll' parameter for pixel (234px) or percent (50) value
  const isPixel = /^[0-9]+px$/.test(scrollParam) ? true : false;
  const isPercent = !isPixel;
  // parse to int value
  let pos = parseInt(scrollParam);
  // check NaN or less 0
  pos = isNaN(pos) || pos < 0 ? 0 : pos;
  // if percent value
  if (isPercent) {
    // limit to max 100 %
    pos = pos > 100 ? 100 : pos;
    const documentHeight = document.documentElement.scrollHeight;
    const windowHeight = window.innerHeight;
    // calc relative scroll position to document height
    pos = Math.round((documentHeight * pos) / 100.0 - windowHeight / 2);
  }
  // scroll
  window.scrollTo(0, pos);
});
