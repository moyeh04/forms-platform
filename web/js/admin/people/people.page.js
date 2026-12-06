/**
 * The Clients page: the private links that let instructors and clients see
 * chosen forms without a Google account or a PIN. Mutations apply returned
 * `client` records or deletions in place instead of triggering a full
 * `A.render()` reload.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var ui = App.ui;
  var h = ui.h;

  var HEADINGS = [
    "Name",
    "Can see",
    "Hidden columns",
    "Can review",
    "Small teams",
    "Progress",
    "Link",
    "Access key",
    "",
  ];

  var current = null;

  /**
   * Draws the head of the page and the button that makes a link.
   *
   * @param {!Array<!Object>} forms Every form.
   * @return {!Element} The head.
   */
  function pageHead(forms) {
    return h(
      "div",
      { class: "page-head" },
      h("h2", null, "Clients and instructors"),
      h(
        "button",
        {
          type: "button",
          class: "btn btn-primary",
          name: "newClient",
          onclick: function () {
            A.clientDialog(null, forms);
          },
        },
        ui.icon("plus", A.ICON_SIZE.BUTTON),
        "New private link",
      ),
    );
  }

  /**
   * Draws the table of the links.
   *
   * @param {!Array<!Object>} clients The links.
   * @param {!Array<!Object>} forms Every form.
   * @return {!Element} The table.
   */
  function table(clients, forms) {
    return h(
      "div",
      { class: "scroll-x" },
      h(
        "table",
        { class: "data-table cards" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            HEADINGS.map(function (c) {
              return h("th", null, c);
            }),
          ),
        ),
        h(
          "tbody",
          null,
          clients.map(function (c) {
            return A.clientRow(c, forms);
          }),
        ),
      ),
    );
  }

  /**
   * Renders the clients table or empty state into the mounted host.
   *
   * @param {!Object} st Mounted clients view state.
   */
  function paintList(st) {
    ui.clear(st.host);
    st.host.appendChild(
      st.clients.length
        ? table(st.clients, st.forms)
        : h("div", { class: "empty" }, "No private links yet."),
    );
  }

  /**
   * Updates or inserts a client returned by a mutation in place without
   * refetching `admin.clients.list` and `admin.forms.list`.
   *
   * @param {?Object} client Updated or created client record.
   */
  A.applyClient = function (client) {
    if (!current || !current.host.isConnected || !client) {
      A.render();
      return;
    }
    var i = current.clients.findIndex(function (x) {
      return x.id === client.id;
    });
    if (i === -1) {
      current.clients.push(client);
      paintList(current);
      return;
    }
    current.clients[i] = client;
    var row = Array.from(current.host.querySelectorAll("tr[data-client]")).find(function (tr) {
      return tr.dataset.client === client.id;
    });
    if (row) row.replaceWith(A.clientRow(client, current.forms));
    else paintList(current);
  };

  /**
   * Removes a deleted client in place without a full reload.
   *
   * @param {string} id The removed client id.
   */
  A.removeClient = function (id) {
    if (!current || !current.host.isConnected) {
      A.render();
      return;
    }
    current.clients = current.clients.filter(function (x) {
      return x.id !== id;
    });
    paintList(current);
  };

  /**
   * Draws the Clients page.
   *
   * @param {!Element} mount Where the page goes.
   * @return {!Promise} Settles once it is drawn.
   */
  A.views.clients = async function (mount) {
    var both = await Promise.all([A.call("admin.clients.list"), A.call("admin.forms.list")]);
    current = {
      clients: both[0].clients,
      forms: both[1].forms,
      host: h("div"),
    };
    ui.clear(mount);
    mount.appendChild(pageHead(current.forms));
    mount.appendChild(
      h(
        "p",
        { class: "help" },
        "A private link lets an instructor or client see chosen forms without" +
          " a Google account or a PIN. It is read-only, and you choose which" +
          " columns they see. With an access key, the link also asks for six" +
          " digits that you send separately, so a forwarded link opens" +
          " nothing. A link can end on a date, and you can turn it off at any" +
          " time.",
      ),
    );
    mount.appendChild(current.host);
    paintList(current);
  };
})(window.App);
