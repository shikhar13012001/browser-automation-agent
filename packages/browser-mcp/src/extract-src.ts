// In-page extraction script, kept as a plain-JS string on purpose: tsx/esbuild can inject helpers
// (e.g. __name) into compiled functions, which then fail with "not defined" when puppeteer
// serialises them into the page. A string is evaluated verbatim.
//
// It builds the compact "semantic tree": the elements a user can act on, each with a resolved human
// label, current value, flags and the section it sits under, with the page's visible text in place
// between them (a price is only useful next to its Select button), plus blocking dialogs and visible
// error messages. Ids are stable for an element's lifetime (kept in a per-window
// registry), and `gen` changes on every new document so stale ids from a previous page are
// rejected instead of silently hitting a different element.
export const EXTRACT_SRC = String.raw`
(function extract(opts) {
  var W = window;
  if (!W.__ib || W.__ib.doc !== document) {
    W.__ib = { doc: document, byId: new Map(), byEl: new WeakMap(), next: opts.first || 1, gen: Math.random().toString(36).slice(2, 10) };
  }
  var reg = W.__ib;
  var INTERACTIVE_ROLES = { button:1, link:1, checkbox:1, radio:1, combobox:1, option:1, menuitem:1, menuitemcheckbox:1,
    menuitemradio:1, tab:1, "switch":1, textbox:1, searchbox:1, listbox:1, slider:1, spinbutton:1, treeitem:1 };
  var DIALOG_SEL = "[role=dialog],[role=alertdialog],dialog[open],[aria-modal=true]";
  var POPUP_SEL = DIALOG_SEL + ",[role=menu],[role=listbox],[data-radix-popper-content-wrapper]";
  var POINTER_TAGS = { div:1, span:1, li:1, img:1, p:1, td:1, label:1, i:1, figure:1 };
  var cursorCache = new WeakMap();
  function cursorOf(el) {
    if (!el || el.nodeType !== 1) return "";
    var c = cursorCache.get(el);
    if (c === undefined) { c = getComputedStyle(el).cursor; cursorCache.set(el, c); }
    return c;
  }
  // Code editors (Monaco, CodeMirror 5, Ace) type through a hidden, 1px-tall textarea.
  function editorOf(el) {
    return el.closest(".monaco-editor,.CodeMirror,.cm-editor,.ace_editor");
  }
  // The editor's real text via its API; the rendered lines include soft wraps, so they're a fallback.
  function editorCode(ed) {
    try {
      if (W.monaco && W.monaco.editor && W.monaco.editor.getEditors) {
        var eds = W.monaco.editor.getEditors();
        for (var mi = 0; mi < eds.length; mi++) if (eds[mi].getContainerDomNode().contains(ed) || ed.contains(eds[mi].getContainerDomNode())) return eds[mi].getModel().getValue();
      }
      if (ed.CodeMirror) return ed.CodeMirror.getValue();
      var cm6 = ed.querySelector(".cm-content");
      if (cm6 && cm6.cmView && cm6.cmView.view) return cm6.cmView.view.state.doc.toString();
      if (W.ace && ed.classList.contains("ace_editor")) return W.ace.edit(ed).getValue();
    } catch (e) {}
    var lines = ed.querySelector(".view-lines,.CodeMirror-code,.ace_text-layer");
    return lines ? (lines.innerText || "").replace(/\u00a0/g, " ") : "";
  }

  function clean(s, max) {
    s = (s || "").replace(/\s+/g, " ").trim();
    if (max && s.length > max) s = s.slice(0, max - 1) + "…";
    return s;
  }
  function textOf(el) { return clean(el.innerText || el.textContent || ""); }
  // Label text without the text of controls nested inside it -- otherwise a <label> wrapping a
  // <select> reads "Time 09:00 09:15 09:30 …" and a phone field reads "Phone Afghanistan Albania …".
  var CONTROL_SEL = "select,option,input,textarea,button,[role=listbox],[role=option],[role=combobox],[role=menu]";
  function labelText(label) {
    var out = [];
    (function walk(n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) out.push(c.nodeValue);
        else if (c.nodeType === 1 && !c.matches(CONTROL_SEL)) walk(c);
      }
    })(label);
    return clean(out.join(" "), 120);
  }
  // A dialog only blocks the page when it is modal or covers a large part of the viewport; small
  // role=dialog widgets (chat bubbles, toasts) must not hide the page behind them.
  function isBlocking(d) {
    if (d.getAttribute("aria-modal") === "true") return true;
    try { if (d.matches("dialog:modal")) return true; } catch (e) {}
    var r = d.getBoundingClientRect();
    return r.width * r.height >= 0.25 * innerWidth * innerHeight;
  }
  function byIds(root, ids) {
    return clean(ids.split(/\s+/).map(function (id) {
      var n = root.getElementById ? root.getElementById(id) : document.getElementById(id);
      return n ? textOf(n) : "";
    }).join(" "));
  }
  function rootOf(el) { var r = el.getRootNode(); return r && r.getElementById ? r : document; }
  function visible(el) {
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  // The parent a person would name: from a shadow root it is the host. closest() and contains() stop at
  // that border, which used to put a web component's fields outside the dialog they are in.
  function up(n) { var p = n.parentNode; return p && p.nodeType === 11 ? p.host || null : p && p.nodeType === 1 ? p : null; }
  // The site's own header, menu and footer: rarely what the task is about. A dialog's or article's
  // <header>/<footer> is not that (it holds Close and Save), and neither is a pager.
  function isChrome(el, ctx) {
    if (ctx.dialog) return false;
    var r = roleOf(el), t = el.tagName.toLowerCase();
    if (r === "banner" || r === "contentinfo") return true;
    if ((t === "header" || t === "footer") && !r) return !ctx.sectioned;
    if (t === "nav" || r === "navigation") {
      return !/pag(er|inat|ing)|tab|step|wizard/i.test((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("class") || "") + " " + el.id) && !el.querySelector("[rel~=next],[rel~=prev]");
    }
    return false;
  }
  // React and Vue keep handlers off the DOM; the rest are found from outside (see CLICK_LISTENERS_SRC).
  var reactKey;
  function listens(el) {
    if (typeof el.onclick === "function" || (el._vei && el._vei.onClick) || (W.__ibClicks && W.__ibClicks.has(el))) return true;
    if (reactKey === undefined) { var ks = Object.keys(el); for (var i = 0; i < ks.length; i++) if (ks[i].indexOf("__reactProps$") === 0) { reactKey = ks[i]; break; } }
    return !!(reactKey && el[reactKey] && typeof el[reactKey].onClick === "function");
  }
  var shownCache = new WeakMap(), blockCache = new WeakMap();
  function shown(el) {
    var v = shownCache.get(el);
    if (v === undefined) {
      // display:contents has no box of its own; its text shows through the nearest ancestor that has one.
      var b = el; while (b && getComputedStyle(b).display === "contents") b = up(b);
      v = !!b && visible(b); shownCache.set(el, v);
    }
    return v;
  }
  function blockOf(el) {
    var b = blockCache.get(el);
    if (!b) { b = el; while (up(b) && /^(inline|contents)/.test(getComputedStyle(b).display)) b = up(b); blockCache.set(el, b); }
    return b;
  }
  function roleOf(el) { return (el.getAttribute("role") || "").toLowerCase(); }

  function kindOf(el) {
    var tag = el.tagName.toLowerCase(), role = roleOf(el);
    if (tag === "input") {
      var t = (el.getAttribute("type") || "text").toLowerCase();
      if (t === "hidden") return null;
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "file") return "file";
      if (t === "submit" || t === "button" || t === "reset" || t === "image") return "button";
      if (role === "combobox" || el.getAttribute("list") || el.getAttribute("aria-autocomplete")) return "combobox";
      return "textbox";
    }
    if (tag === "textarea") return "textarea";
    if (tag === "select") return "select";
    if (tag === "button") return role === "combobox" ? "combobox" : role === "tab" ? "tab" : role === "switch" ? "switch" : "button";
    if (tag === "a" && el.hasAttribute("href")) return role === "button" ? "button" : role === "tab" ? "tab" : "link";
    if (tag === "summary") return "button";
    if (role && INTERACTIVE_ROLES[role]) return role === "searchbox" ? "textbox" : role;
    if (el.isContentEditable && el.getAttribute("contenteditable") !== null) return "textbox";
    if (el.hasAttribute("onclick") || /\bclick:/.test(el.getAttribute("jsaction") || "")) return "button";
    return null;
  }

  function labelOf(el, kind) {
    var root = rootOf(el), a = el.getAttribute("aria-labelledby");
    if (a) { var t = byIds(root, a); if (t) return t; }
    var al = el.getAttribute("aria-label"); if (al && al.trim()) return clean(al, 120);
    var isField = kind === "textbox" || kind === "textarea" || kind === "select" || kind === "combobox" ||
      kind === "checkbox" || kind === "radio" || kind === "file" || kind === "switch" || kind === "slider" || kind === "spinbutton";
    // A div/span with role=radio|checkbox|option carries its own label as text (radio cards,
    // custom checkboxes); looking at preceding text would label it with its neighbour's words.
    var native = /^(input|select|textarea)$/.test(el.tagName.toLowerCase());
    if (isField && !native && (kind === "radio" || kind === "checkbox" || kind === "option")) {
      var own = textOf(el); if (own) return clean(own, 120);
    }
    if (isField) {
      if (el.id) {
        try { var l = root.querySelector('label[for="' + CSS.escape(el.id) + '"]'); if (l) { var lt = labelText(l); if (lt) return lt; } } catch (e) {}
      }
      var wrap = el.closest("label"); if (wrap) { var wt = labelText(wrap); if (wt) return wt; }
      if (el.getAttribute("placeholder")) return clean(el.getAttribute("placeholder"), 120);
      if (el.title) return clean(el.title, 120);
      // Nearest preceding text in the same row/container (common in un-labelled forms).
      var p = el.parentElement;
      for (var i = 0; p && i < 3; i++, p = p.parentElement) {
        var prev = el.previousElementSibling || null, cur = el;
        while (!prev && cur.parentElement && cur.parentElement !== p) { cur = cur.parentElement; prev = cur.previousElementSibling; }
        // The dropdown next to this one is no name for it: its text is its own choice.
        if (prev && !prev.matches("[role=combobox],select,input,textarea")) { var pt = textOf(prev); if (pt && pt.length < 120) return pt; }
      }
      if (el.getAttribute("name")) return el.getAttribute("name");
      return "";
    }
    var txt = textOf(el);
    if (txt) return clean(txt, 100);
    if (el.title) return clean(el.title, 100);
    var img = el.querySelector && el.querySelector("img[alt]"); if (img && img.alt) return clean(img.alt, 100);
    if (el.value && typeof el.value === "string") return clean(el.value, 100);
    return "";
  }

  // What the picture on a control without a name shows, as the usual icon sets write it down: "trash-2".
  function iconOf(el) {
    var pics = el.querySelectorAll("svg,i,span[class*=icon]");
    for (var i = 0; i < pics.length && i < 3; i++) {
      var own = pics[i].getAttribute("data-icon") || (/^(\w+)Icon$/.exec(pics[i].getAttribute("data-testid") || "") || [])[1];
      if (own) return clean(own, 40);
      var names = (pics[i].getAttribute("class") || "").split(/\s+/);
      for (var j = 0; j < names.length; j++) {
        var m = /^(?:lucide|fa|bi|ti|mdi|ri|feather|icon|tabler-icon)-([a-z][a-z0-9-]*)$/.exec(names[j]);
        if (m && !/^(solid|regular|light|brands|fw|lg|sm|xs|xl|spin|icon)$/.test(m[1])) return m[1];
      }
    }
    return "";
  }

  function groupOf(el) {
    var fs = el.closest("fieldset");
    if (fs) { var lg = fs.querySelector("legend"); if (lg && textOf(lg)) return clean(textOf(lg), 120); }
    var g = el.closest("[role=radiogroup],[role=group]");
    if (g) {
      var lb = g.getAttribute("aria-labelledby"); if (lb) { var t = byIds(rootOf(g), lb); if (t) return clean(t, 120); }
      if (g.getAttribute("aria-label")) return clean(g.getAttribute("aria-label"), 120);
    }
    return el.getAttribute("name") || "";
  }

  function hintOf(el) {
    var ids = (el.getAttribute("aria-errormessage") || "") + " " + (el.getAttribute("aria-describedby") || "");
    ids = ids.trim();
    return ids ? clean(byIds(rootOf(el), ids), 140) : "";
  }

  var REAL_SEL = "a[href],button,input,select,textarea,[role=button],[role=link]";
  var items = [], headings = [], errors = [], messages = [], dialogs = [], popupNames = [], chromeCount = 0, chromeNames = [], scrolls = [], dropped = 0, canvas = 0;
  // Items and pieces of text in the order they appear. What is known about an element comes from its
  // parent (ctxOf): the walk reaches parents first, also across shadow roots.
  var stream = [], ctxOf = new WeakMap();
  var section = "";
  var stack = [document.documentElement];
  var MAX_ITEMS = opts.all ? 1500 : 400;

  while (stack.length) {
    var el = stack.pop();
    if (!el) continue;
    if (el.nodeType === 3) { takeText(el); continue; }
    if (el.nodeType !== 1) continue;
    var tag = el.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template" || tag === "svg") continue;

    var par = ctxOf.get(up(el)) || {};
    // inc: inside a listed control ("real", or "guess" when only a cursor or listener marks it). quiet: its text is printed elsewhere.
    var ctx = { chrome: par.chrome, dialog: par.dialog, popup: par.popup, sectioned: par.sectioned, hidden: par.hidden, inc: par.inc, quiet: par.quiet };
    ctxOf.set(el, ctx);
    if (el.getAttribute("aria-hidden") === "true") ctx.hidden = true;

    // Children first-in-last-out so traversal stays in document order.
    var kids = el.shadowRoot ? Array.prototype.slice.call(el.shadowRoot.childNodes).concat(Array.prototype.slice.call(el.childNodes)) : el.childNodes;
    for (var k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);

    if (/^h[1-4]$/.test(tag) || roleOf(el) === "heading" || tag === "legend") {
      if (visible(el)) { var ht = clean(textOf(el), 100); if (ht) { section = ht; ctx.quiet = true; if (headings.length < 40) headings.push(ht); } }
      continue;
    }
    var r = roleOf(el);
    if (r === "alert" || el.getAttribute("aria-live") === "assertive") {
      if (visible(el)) { var et = clean(textOf(el), 160); if (et && errors.indexOf(et) < 0 && errors.length < 10) errors.push(et); if (et && et.length < 160) ctx.quiet = true; }
    } else if (r === "status" || el.getAttribute("aria-live") === "polite" || el.matches("[class*=toast i],[class*=snackbar i]")) {
      // Toasts/snackbars ("Saved", "Invitation sent") are often the only sign an action worked.
      if (visible(el)) { var st = clean(textOf(el), 160); if (st && messages.indexOf(st) < 0 && messages.length < 6) messages.push(st); if (messages.indexOf(st) >= 0 && st.length < 160) ctx.quiet = true; }
    }
    if (el.matches(POPUP_SEL) && visible(el)) {
      var dl = clean(el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") ? byIds(rootOf(el), el.getAttribute("aria-labelledby")) : "") || textOf(el), 80);
      if (el.matches(DIALOG_SEL) && isBlocking(el)) {
        if (dialogs.indexOf(dl) < 0) dialogs.push(dl);
        ctx.dialog = true;
      } else if (!ctx.dialog) {
        ctx.popup = true;
        if (popupNames.indexOf(dl) < 0) popupNames.push(dl);
      }
    }

    if (isChrome(el, ctx)) ctx.chrome = true;
    if (/^(main|article|section|aside)$/.test(tag) || r === "main") ctx.sectioned = true;
    // A label's text is printed as its field's label, a dropdown's as its options.
    if ((tag === "label" && el.control) || tag === "select" || tag === "textarea") ctx.quiet = true;
    if (tag === "canvas" && visible(el)) { var cr = el.getBoundingClientRect(); canvas = Math.max(canvas, Math.round(100 * cr.width * cr.height / (innerWidth * innerHeight))); }
    // Everything in the DOM is listed wherever it is scrolled to, but long lists often only render what is in view.
    if (scrolls.length < 3 && el.clientHeight > 80 && el.scrollHeight > el.clientHeight * 1.5 && el !== document.documentElement && el !== document.body && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      var below = Math.round(10 * (el.scrollHeight - el.clientHeight - el.scrollTop) / el.clientHeight) / 10;
      if (below >= 0.5) scrolls.push({ name: clean(el.getAttribute("aria-label") || section, 60), below: below });
    }

    var kind = kindOf(el), guess = false;
    var ed = null;
    if (kind === "textarea" || kind === "textbox") { ed = editorOf(el); if (ed) kind = "code"; }
    // React/Vue click handlers leave no trace in the DOM; a pointer cursor is the only signal.
    // Take the outermost element with it -- its children inherit the cursor.
    var clicks = !kind && POINTER_TAGS[tag] && !par.inc && listens(el) && !el.querySelector(REAL_SEL);
    if (clicks || (!kind && POINTER_TAGS[tag] && cursorOf(el) === "pointer" && cursorOf(el.parentElement) !== "pointer")) {
      var pr = el.getBoundingClientRect();
      var pt = textOf(el);
      if (pr.width > 1 && pr.height > 1 && pr.width * pr.height < 0.3 * innerWidth * innerHeight && (pt.length > 0 && pt.length < 150 || el.querySelector("img,svg"))) {
        // A clickable card is listed next to the controls in it, unless it only wraps one of them.
        var inner = el.querySelectorAll(REAL_SEL);
        if (!(inner.length === 1 && textOf(inner[0]) === pt && !/^(input|select|textarea)$/i.test(inner[0].tagName))) { kind = "button"; guess = true; }
      }
    }
    // CSS :hover menus ("Account ▾" over a display:none list of links) have no role and no pointer
    // cursor, so nothing marks the trigger. Hovering is what opens them; a click moves the mouse there.
    var hoverMenu = false;
    if (!kind && el.children.length && el.children.length <= 6 && POINTER_TAGS[tag]) {
      for (var hc = 0; hc < el.children.length; hc++) {
        var sub = el.children[hc];
        if (!visible(sub) && sub.querySelectorAll("a[href],[role=menuitem],button").length >= 2) { hoverMenu = true; break; }
      }
      if (hoverMenu && visible(el) && textOf(el)) { kind = "button"; guess = true; } else hoverMenu = false;
    }
    if (!kind) continue;
    if (ctx.hidden) continue;
    // Skip what is nested inside an already-listed control (icon spans, inner divs). A real button in a
    // clickable card is a control of its own ("Add to cart" on a product that opens when clicked).
    if (par.inc && (kind === "button" || kind === "link") && (guess || par.inc === "real")) continue;

    var isVis = kind === "code" ? visible(ed) : visible(el);
    var hiddenOk = kind === "file" || kind === "checkbox" || kind === "radio";
    if (!isVis && !hiddenOk) continue;
    if (!isVis && hiddenOk && kind !== "file") {
      // Custom-styled checkbox/radio: only keep it if a visible label points at it.
      var lab = el.closest("label") || (el.id ? rootOf(el).querySelector('label[for="' + CSS.escape(el.id) + '"]') : null);
      if (!lab || !visible(lab)) continue;
    }
    var inChrome = !!ctx.chrome;
    if (inChrome && !opts.all && !opts.nav && (kind === "link" || kind === "button")) {
      chromeCount++; ctx.quiet = true;
      var cn = chromeNames.length < 15 ? clean(labelOf(el, kind), 25) : "";
      if (cn && chromeNames.indexOf(cn) < 0) chromeNames.push(cn);
      continue;
    }
    // Past the limit only dialogs and popups still count: they come last in the document and block the rest.
    if (items.length >= MAX_ITEMS && !ctx.dialog && !ctx.popup) { dropped++; ctx.quiet = true; continue; }

    var id = reg.byEl.get(el);
    if (!id) { id = reg.next++; reg.byEl.set(el, id); }
    reg.byId.set(id, el);
    ctx.inc = guess ? "guess" : "real";

    var item = { id: id, kind: kind, label: labelOf(el, kind), section: section };
    if (!item.label && (kind === "button" || kind === "link")) { var ic = iconOf(el); if (ic) item.icon = ic; }
    if (!isVis) item.hidden = true;
    if (ctx.dialog) item.inDialog = true; else if (ctx.popup) item.inPopup = true;
    if (kind === "code") {
      item.label = labelOf(el, "textbox") || "Code editor";
      var code = editorCode(ed);
      item.value = code.length > 400 ? code.slice(0, 399) + "…" : code;
      item.lines = code ? code.split("\n").length : 0;
    }
    if (inChrome) item.chrome = true;
    if (el.required || el.getAttribute("aria-required") === "true") item.required = true;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") item.disabled = true;
    if (el.getAttribute("aria-invalid") === "true") { item.invalid = true; var h = hintOf(el); if (h) item.hint = h; }
    if (el.getAttribute("aria-expanded") === "true") item.expanded = true;
    if (hoverMenu) item.hoverMenu = true;
    // Date pickers and some autocompletes are read-only inputs that only change through their popup.
    if (el.readOnly === true || el.getAttribute("aria-readonly") === "true") item.readonly = true;
    // Toggle/segmented buttons (doctor pickers, In-clinic/Video, tabs) show their choice this way.
    if (el.getAttribute("aria-pressed") === "true" || el.getAttribute("aria-selected") === "true" ||
        el.getAttribute("aria-current") === "true" || /^(on|active|checked)$/.test(el.getAttribute("data-state") || "")) item.selected = true;
    // Home-made cards and toggles say it with a class only. It means something when a sibling lacks it.
    else if (kind === "button") {
      var CHOSEN = /^(?:is-?)?(?:on|active|selected|checked|chosen|current)$|(?:-|__|--)(?:active|selected|checked)$/i, has = function (n) { return Array.prototype.some.call(n.classList, function (c) { return CHOSEN.test(c); }); };
      if (has(el) && el.parentElement && Array.prototype.some.call(el.parentElement.children, function (n) { return n !== el && n.tagName === el.tagName && !has(n); })) item.selected = true;
    }

    if (kind === "button" && el.hasAttribute("aria-pressed")) {
      var bg = el.closest("[role=group],[role=radiogroup],[role=toolbar]");
      if (bg) { var bgl = groupOf(el); if (bgl && bgl !== item.label) item.group = bgl; }
    }
    if (kind === "checkbox" || kind === "radio" || kind === "switch") {
      item.checked = el.checked === true || el.getAttribute("aria-checked") === "true";
      var grp = groupOf(el); if (grp && grp !== item.label) item.group = grp;
    } else if (kind === "select") {
      var o = el.options, list = [];
      for (var j = 0; j < o.length && j < 25; j++) list.push(clean(o[j].text, 60));
      item.options = list;
      if (o.length > 25) item.optionsMore = o.length - 25;
      item.value = el.selectedIndex >= 0 ? clean(o[el.selectedIndex].text, 80) : "";
    } else if (kind === "file") {
      item.value = el.files && el.files.length ? Array.prototype.map.call(el.files, function (f) { return f.name; }).join(", ") : "";
    } else if (kind === "textbox" || kind === "textarea" || kind === "combobox" || kind === "spinbutton" || kind === "slider") {
      // A button/div combobox (Radix, MUI, Headless UI) shows its current choice as its own text;
      // <button> has a .value property too, but it's always "" there.
      var fieldTag = /^(input|textarea)$/.test(tag);
      var v = !fieldTag && kind === "combobox" ? textOf(el).replace(/\s*[▾▼⌄⏷]\s*$/, "") :
        el.isContentEditable && !("value" in el) ? textOf(el) : (el.value != null ? String(el.value) : textOf(el));
      // React-Select, Select2, Downshift etc. show the chosen value in a sibling element and leave
      // the <input> empty; without this the model saw "" after a successful pick and kept retrying.
      if (fieldTag && kind === "combobox" && !v) {
        for (var ca = el.parentElement, cd = 0; ca && cd < 3; ca = ca.parentElement, cd++) {
          var picked = textOf(ca);
          if (!picked) continue;
          // Stop at a container that holds other fields too -- its text is not this field's value.
          if (picked.length > 80 || ca.querySelectorAll("input,select,textarea").length > 1) break;
          if (/^(select|choose|search|type|pick|start typing)\b[^]{0,30}$/i.test(picked) || picked === labelOf(el, kind)) break;
          v = picked;
          break;
        }
      }
      if ((el.getAttribute("type") || "").toLowerCase() === "password" && v) v = "••••••";
      item.value = clean(v, 200);
      var it = (el.getAttribute("type") || "").toLowerCase();
      if (it && it !== "text") item.inputType = it;
    } else if (kind === "link") {
      item.href = el.getAttribute("href") || "";
    }
    items.push(item);
    stream.push({ item: item, el: el });
  }

  function takeText(node) {
    var p = up(node), c = p && ctxOf.get(p);
    if (!c || c.quiet || c.inc || (c.chrome && !opts.all)) return;
    var t = clean(node.nodeValue);
    if (!t || !/[^\s|·•\-–—/,.:;()*]/.test(t)) return;
    // aria-hidden text is mostly icon names ("arrow_drop_down"), but also the visible half of a split price.
    if (c.hidden && !/\d/.test(t)) return;
    if (!shown(p)) return;
    var b = blockOf(p), last = stream[stream.length - 1];
    if (last && last.block === b) { last.t += " " + t; return; }
    stream.push({ t: t, el: p, block: b, s: section, d: !!c.dialog, p: !!c.popup });
  }

  // Elements that share a kind and label (a Delete button per row) are told apart by the largest box
  // around each that holds no other one of them: its row or card.
  var twins = {}, rows = new Map();
  for (var ti = 0; ti < items.length; ti++) { var tk = items[ti].kind + "|" + items[ti].label; (twins[tk] = twins[tk] || []).push(items[ti]); }
  for (var key in twins) {
    var same = twins[key];
    if (same.length < 2) continue;
    var holds = new Map();
    for (var si = 0; si < same.length; si++) for (var h = reg.byId.get(same[si].id); h; h = up(h)) holds.set(h, (holds.get(h) || 0) + 1);
    for (si = 0; si < same.length; si++) {
      var box = reg.byId.get(same[si].id), own = box;
      while (up(box) && holds.get(up(box)) === 1) box = up(box);
      if (box === own) continue;
      var near = clean(textOf(box), 200);
      if (near && near !== same[si].label) { same[si].near = near; rows.set(box, null); }
    }
  }

  // Controls without a name can only be told apart by their place: the second of three in their section.
  // The total goes with it, so that a list that has grown since is noticed instead of guessed at.
  var unnamed = {};
  for (var ui = 0; ui < items.length; ui++) if (!items[ui].label) {
    var uk = [items[ui].kind, items[ui].section, items[ui].icon || "", !!items[ui].chrome, !!items[ui].inDialog, items[ui].near || ""].join("|");
    (unnamed[uk] = unnamed[uk] || []).push(items[ui]);
  }
  for (uk in unnamed) if (unnamed[uk].length > 1) unnamed[uk].forEach(function (u, n) { u.nth = (n + 1) + " of " + unnamed[uk].length; });

  // Puts the text between the items. A row's text goes before its first control, wherever it was in the
  // row, so everything up to the next "- " line belongs to it.
  var BUDGET = opts.text ? 0 : 3000, spent = 0, textMore = 0, lines = [];
  var rowCache = new WeakMap();
  function rowOf(el) {
    var path = [], n = el, found = null;
    while (n) { if (rowCache.has(n)) { found = rowCache.get(n); break; } path.push(n); if (rows.has(n)) { found = n; break; } n = up(n); }
    for (var i = 0; i < path.length; i++) rowCache.set(path[i], found);
    return found;
  }
  if (rows.size) for (var e1 = 0; e1 < stream.length; e1++) {
    var rw = rowOf(stream[e1].el); stream[e1].row = rw;
    if (rw && stream[e1].t) { var parts = rows.get(rw); if (!parts) rows.set(rw, parts = []); parts.push(stream[e1]); }
  }
  var run = null, waiting = [], prev = null, started = new Set();
  function flush() { if (run) { waiting.push(run); lines.push(run); run = null; } }
  for (var e2 = 0; e2 < stream.length; e2++) {
    var en = stream[e2];
    if (en.row && !started.has(en.row)) {
      started.add(en.row); flush();
      var ps = rows.get(en.row);
      if (ps) { run = { t: clean(ps.map(function (x) { return x.t; }).join(" · "), 160), s: ps[0].s, d: ps[0].d, p: ps[0].p, keep: true }; flush(); }
    }
    if (en.t) {
      if (en.row) continue;
      if (run && run.s === en.s && run.d === en.d && run.p === en.p && run.t.length + en.t.length < 160) run.t += " · " + en.t;
      else { flush(); run = { t: clean(en.t, 200), s: en.s, d: en.d, p: en.p, el: en.el }; }
    } else {
      flush();
      var bare = function (x) { return (x || "").replace(/[\s*:]+$/, "").toLowerCase(); };
      // Text that is this item's label, question or error is printed with the item already.
      en.item.before = waiting.filter(function (l) { return l.keep || [en.item.label, en.item.group, en.item.hint].concat(prev ? [prev.label, prev.value] : []).every(function (x) { return bare(x) !== bare(l.t); }) || (lines.splice(lines.indexOf(l), 1), false); });
      waiting = []; prev = en.item;
    }
  }
  flush();
  // Over budget, dialogs come first, then what is on screen, then the rest from the top.
  var tier = function (l) { if (l.d || l.p) return 0; var b = l.el.getBoundingClientRect(); return b.bottom > -innerHeight / 2 && b.top < innerHeight * 1.5 ? 1 : 2; };
  var free = lines.filter(function (l) { return !l.keep; });
  var total = 0; for (var fi = 0; fi < free.length; fi++) total += free[fi].t.length;
  if (total > BUDGET) {
    free = free.map(function (l, i) { return { l: l, i: i, k: tier(l) }; }).sort(function (a, b) { return a.k - b.k || a.i - b.i; });
    for (fi = 0; fi < free.length; fi++) { if (spent + free[fi].l.t.length <= BUDGET) spent += free[fi].l.t.length; else { free[fi].l.drop = true; textMore++; } }
  }
  var plain = function (list) { return list.filter(function (l) { return !l.drop; }).map(function (l) { return { t: l.t, s: l.s, d: l.d, p: l.p }; }); };
  for (var bi = 0; bi < items.length; bi++) { var bf = plain(items[bi].before || []); if (bf.length) items[bi].before = bf; else delete items[bi].before; }

  // Hiding 44 header links saves the model a lot of reading. Hiding "Events" and "Basket" saves nothing and
  // costs it a call to find them.
  if (chromeCount && chromeCount <= 8 && !opts.nav) return extract(Object.assign({}, opts, { nav: true }));

  var out = { items: items, headings: headings, errors: errors, messages: messages, dialogs: dialogs, popups: popupNames, chromeHidden: chromeCount, chromeNames: chromeNames, tail: plain(waiting), textMore: opts.text ? 0 : textMore, dropped: dropped, scrolls: scrolls, canvas: canvas, gen: reg.gen, next: reg.next,
    title: document.title, url: location.href };
  if (items.length < 4) {
    var mainEl = document.querySelector("main,[role=main],article") || document.body;
    out.summary = clean(mainEl ? mainEl.innerText : "", 600);
  }
  if (opts.text) {
    var main = document.querySelector("main,[role=main],article") || document.body;
    // Line breaks and cells are kept: a table read as one long line can't be told apart row from row.
    var full = (main ? main.innerText : "").replace(/\t+/g, " | ").replace(/[^\S\n]+/g, " ").replace(/ ?\n[\s]*/g, "\n").trim();
    if (opts.find) {
      // The lines that hold most of the words, each with the heading or line before it.
      var ls = full.split("\n"), ws = opts.find.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(function (w) { return w.length > 2; }).map(function (w) { return w.length > 4 ? w.replace(/(ies|es|s|ed|ing)$/, "") : w; });
      var hits = ls.map(function (l, i) { var low = l.toLowerCase(); return { i: i, n: ws.filter(function (w) { return low.indexOf(w) >= 0; }).length }; }).filter(function (h) { return h.n; }).sort(function (a, b) { return b.n - a.n || a.i - b.i; }).slice(0, 8);
      var keep = {}; hits.forEach(function (h) { keep[h.i] = keep[h.i - 1] = keep[h.i + 1] = 1; });
      out.found = ls.map(function (l, i) { return keep[i] ? l.slice(0, 600) : null; }).filter(function (l) { return l; }).join("\n").slice(0, 4000);
      full = "";
    }
    var from = opts.textFrom || 0, limit = opts.textLimit || 6000;
    out.text = full.slice(from, from + limit); out.textFrom = from; out.textTotal = full.length;
  }
  return out;
})`;
