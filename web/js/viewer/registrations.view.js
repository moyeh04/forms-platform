/**
 * The registrations of a WhatsApp form on the instructor page: delegates
 * headers, semantic cells, and review-step controls to `App.cells`.
 */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;
  var ui = App.ui;
  var h = ui.h;

  /**
   * Draws the review cell of a registration: one `App.cells.reviewControl` per step.
   * @param {!Object} d The data of the form.
   * @param {!Object} r The registration.
   * @return {!Element} The cell.
   */
  function reviewCell(d, r) {
    return h(
      "td",
      null,
      h(
        "div",
        { class: "actions" },
        d.steps.map((st) =>
          App.cells.reviewControl({
            value: r.review?.[st.id],
            step: st,
            canEdit: !!d.canReview,
            inlineLabel: true,
            save: (v) =>
              V.call("viewer.review", {
                slug: S.slug,
                submissionId: r.id,
                stepId: st.id,
                status: v,
              }),
            onSaved: function (v) {
              r.review[st.id] = v;
              V.reindex(r);
            },
          }),
        ),
      ),
    );
  }

  /**
   * Draws the registrations matching the search.
   * @param {!Object} d The data of the form.
   * @return {!Element} The registrations table or empty state.
   */
  V.registrations = function (d) {
    var filtered = !!String(S.q || "").trim();
    var rows = d.rows.filter(V.matches);
    V.setCount(rows.length, d.rows.length, filtered);
    if (!rows.length) {
      return filtered
        ? ui.empty("Nothing matches your filters.", {
            actionLabel: "Clear filters",
            onAction: V.clearFilters,
          })
        : ui.empty("No registrations to show.");
    }
    var cols = d.columns;
    return h(
      "div",
      { class: "scroll-x" },
      h(
        "table",
        { class: "data-table cards" },
        App.cells.tableHead(cols),
        h(
          "tbody",
          null,
          rows.map((r) =>
            h(
              "tr",
              { dataset: { id: r.id } },
              cols.map((c) => {
                var td = c.id === "review" ? reviewCell(d, r) : App.cells.cell(c.id, r);
                return App.cells.labelled(c.label, td);
              }),
            ),
          ),
        ),
      ),
    );
  };
})(window.App);
