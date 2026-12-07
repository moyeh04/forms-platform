/**
 * Admin shared lists behind dropdown questions. The save bar exists only while
 * the open list differs from its saved copy. Parts share one state object `p`
 * holding lists, metadata, forms, editor state, and DOM hosts.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var L = A.lists;
  var ui = App.ui;
  var h = ui.h;
  var ADD_INPUTS = '[name="new-value"], [name="new-en"], [name="paste-list"]';

  /**
   * Whether the open list may be left: it has no changes, or the admin
   * confirms leaving them.
   * @param {!Object} p The page.
   * @return {!Promise<boolean>} True to leave.
   */
  async function leaveOk(p) {
    if (!L.dirty(p)) return true;
    return ui.confirm({
      title: "Leave without saving?",
      body: "Your changes to " + L.nameOf(p) + " are not saved.",
      confirmText: "Leave",
      danger: true,
    });
  }

  /**
   * Opens a list, after asking when the open one has changes.
   * @param {!Object} p The page.
   * @param {string} key The list.
   * @return {!Promise} Settles once it is open or not.
   */
  async function select(p, key) {
    var other = key !== p.key || p.creating;
    if (other && !(await leaveOk(p))) return;
    if (other) L.load(p, key);
    p.creating = false;
    p.open = true;
    A.setHash("#/lists/" + encodeURIComponent(key));
    p.paint();
  }

  /**
   * Opens the New list pane, after asking when the open list has changes.
   * @param {!Object} p The page.
   * @return {!Promise} Settles once it is open or not.
   */
  async function startNew(p) {
    if (!(await leaveOk(p))) return;
    L.load(p, p.key);
    p.creating = true;
    p.open = true;
    A.setHash("#/lists/new");
    p.paint();
    p.pane.querySelector('[name="list-name"]')?.focus?.();
  }

  /**
   * Takes new rows. `keep`: the editor already shows the change (a stepper).
   * @param {!Object} p The page.
   * @param {!Array<!Object>} rows The rows.
   * @param {boolean=} keep True to keep the editor as it is.
   */
  function setRows(p, rows, keep) {
    p.rows = rows;
    if (keep) paintPreview(p);
    else paintRows(p);
    L.changed(p);
  }

  /**
   * Removes a row.
   * @param {!Object} p The page.
   * @param {number} i The row.
   */
  function removeRow(p, i) {
    p.rows.splice(i, 1);
    if (p.sections) p.sections = L.readSections(L.values(p));
    paintRows(p);
    L.changed(p);
  }

  /**
   * Draws the editor the kind of the open list needs.
   * @param {!Object} p The page.
   */
  function paintRows(p) {
    var k = L.kindOf(p);
    var ed =
      k === ListKind.SECTIONS
        ? L.sectionsEditor(p)
        : k === ListKind.NUMBERS
          ? L.numbersEditor(p)
          : null;
    ui.clear(p.rowsBox);
    p.preview = null;
    p.rowsBox.appendChild(ed || L.choicesEditor(p));
    if (k === ListKind.SECTIONS) {
      p.preview = h("div");
      p.rowsBox.appendChild(p.preview);
      paintPreview(p);
    }
  }

  /**
   * Draws every section of the list, folded; stays open when it was.
   * @param {!Object} p The page.
   */
  function paintPreview(p) {
    if (!p.preview) return;
    var open = p.preview.firstChild?.open;
    ui.clear(p.preview);
    if (!p.rows.length) return;
    p.preview.appendChild(
      h(
        "details",
        { class: "list-many sec-preview", open: open || null },
        h("summary", null, "See all " + A.plural(p.rows.length, "section", "sections")),
        h(
          "ul",
          { class: "value-chips" },
          p.rows.map((r) => h("li", { class: "value-chip plain" }, r.value)),
        ),
      ),
    );
  }

  /**
   * Draws the pane: the New list pane, or the open list with its editor.
   * @param {!Object} p The page.
   */
  function paintPane(p) {
    var pane = p.pane;
    ui.clear(pane);
    pane.appendChild(
      h(
        "button",
        {
          type: "button",
          class: "link-btn lists-back",
          name: "all-lists",
          onclick: function () {
            p.open = false;
            p.creating = false;
            A.setHash("#/lists");
            p.paint();
          },
        },
        "‹ All lists",
      ),
    );
    if (p.creating) {
      L.createPane(p).forEach((n) => n && pane.appendChild(n));
      return;
    }
    pane.dataset.list = p.key;
    pane.appendChild(L.headPane(p));
    paintRows(p);
    pane.append(
      p.rowsBox,
      p.problemBox,
      h(
        "p",
        { class: "muted-note" },
        L.kindOf(p) === ListKind.MILESTONES
          ? "A form keeps its copy until it is updated from the list in" +
              " Setup, Progress. Marks already given stay with their teams."
          : "A save reaches every form that asks this list. Answers already" +
              " given are not changed.",
      ),
    );
  }

  /**
   * Draws the page again.
   * @param {!Object} p The page.
   */
  function paint(p) {
    p.wrap.classList.toggle("picked", p.open);
    L.paintIndex(p);
    paintPane(p);
    L.changed(p, true);
  }

  /**
   * Makes the page object with the list the address names.
   * @param {!Object} saved The lists and their names.
   * @param {!Array<!Object>} forms Every form.
   * @param {string=} picked The list in the address, or 'new'.
   * @return {!Object} The page.
   */
  function pageOf(saved, forms, picked) {
    var keys = Object.keys(saved.lists);
    var known = keys.indexOf(picked) !== -1;
    var p = {
      lists: saved.lists,
      info: saved.info || {},
      forms: forms,
      key: known ? picked : keys[0],
      open: known || picked === "new",
      creating: picked === "new",
      rows: [],
      order: false,
      renaming: false,
      index: h("nav", { class: "l-side lists-index l-stack", "aria-label": "Lists" }),
      pane: h("section", { class: "l-main panel list-pane" }),
      rowsBox: h("div", { class: "list-rows" }),
      problemBox: h("p", { class: "error", role: "alert", hidden: true }),
    };
    p.wrap = h("div", { class: "lists l-split" }, p.index, p.pane);
    return Object.assign(p, {
      paint: paint.bind(null, p),
      paintRows: paintRows.bind(null, p),
      changed: L.changed.bind(null, p),
      setRows: setRows.bind(null, p),
      removeRow: removeRow.bind(null, p),
      select: select.bind(null, p),
      startNew: startNew.bind(null, p),
      bar: L.saveBar(p),
    });
  }

  /**
   * Applies background SWR updates to `p` when the editor has no active input
   * and falls back to `#/lists` if the open custom list was deleted elsewhere.
   * @param {?Object} p The page.
   * @param {!Object} fresh Fresh `admin.lists.get` response.
   */
  function applyFreshLists(p, fresh) {
    if (!p?.wrap.isConnected || L.dirty(p) || p.creating || p.renaming || p.draft || p.order)
      return;
    if (
      document.querySelector(".overlay, dialog[open]") ||
      p.pane.querySelector("input.sec-letter")
    )
      return;
    if (Array.from(p.pane.querySelectorAll(ADD_INPUTS)).some((el) => el.value.trim())) return;
    var nextSnap = JSON.stringify(fresh);
    if (nextSnap === p.snap) return;
    p.snap = nextSnap;
    p.lists = fresh.lists;
    p.info = fresh.info || {};
    if (Array.isArray(fresh.forms)) {
      p.forms = fresh.forms;
      A.seed("admin.forms.list", null, { ok: true, forms: fresh.forms });
    }
    if (!(p.key in p.lists)) {
      p.key = Object.keys(p.lists)[0];
      p.open = false;
      A.setHash("#/lists");
    }
    L.load(p, p.key);
    p.paint();
  }

  /**
   * Draws the Lists page in one request using `forms` returned inline by
   * `admin.lists.get`, falling back to `admin.forms.list` only when absent.
   * @param {!Element} mount Where the page goes.
   * @param {string=} picked The list in the address, or 'new'.
   * @return {!Promise} Settles once it is drawn.
   */
  A.views.lists = async function (mount, picked) {
    var p = null;
    var res = await A.call("admin.lists.get", undefined, {
      onFresh: (fresh) => applyFreshLists(p, fresh),
    });
    if (!mount.isConnected) return;
    var forms = Array.isArray(res.forms) ? res.forms : (await A.call("admin.forms.list")).forms;
    if (!mount.isConnected) return;
    if (Array.isArray(res.forms)) {
      var at = A.fetchedAt("admin.lists.get");
      A.seed("admin.forms.list", null, { ok: true, forms: res.forms }, at);
    }
    p = pageOf(res, forms, picked);
    p.snap = JSON.stringify(res);
    ui.clear(mount);
    mount.append(
      h("div", { class: "page-head" }, h("h2", null, "Lists")),
      h(
        "p",
        { class: "help" },
        "The choices of the dropdown questions. A list is shared: change it" +
          " here and every form that asks it follows. Make more lists, such" +
          " as another set of sections, and pick one for a question in the" +
          " Questions tab of a form.",
      ),
      p.wrap,
      p.bar,
    );
    L.load(p, p.key);
    p.paint();
  };
})(window.App);
