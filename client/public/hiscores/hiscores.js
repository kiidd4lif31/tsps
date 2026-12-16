/* Hiscores page logic: reads /api/hiscores and /api/hiscores/bosses (scripts/serve-build.mjs). */
(function () {
  "use strict";

  var PAGE_SIZE = 50;
  var state = { view: "skills", skill: "overall", boss: "", mode: "all", offset: 0, name: "" };
  var skills = [{ key: "overall", name: "Overall" }];
  var bosses = [];
  var modes = [{ key: "all", name: "All" }];

  var list = document.getElementById("skill-list");
  var select = document.getElementById("skill-select");
  var listLabel = document.querySelector(".skills-label");
  var rows = document.getElementById("rows");
  var table = document.querySelector("table.table");
  var headCells = table.querySelectorAll("thead th");
  var title = document.getElementById("board-title");
  var levelHeading = document.getElementById("level-heading");
  var xpHeading = document.getElementById("xp-heading");
  var pager = document.getElementById("pager");
  var prev = document.getElementById("prev");
  var next = document.getElementById("next");
  var pageInfo = document.getElementById("page-info");
  var searchForm = document.getElementById("search-form");
  var searchInput = document.getElementById("search-input");
  var requestId = 0;
  var modeTabs = document.getElementById("mode-tabs");
  var modeSelect = document.getElementById("mode-select");
  var sectionTabs = document.getElementById("section-tabs");

  // Short tags shown next to names in the All view (the game's mode icons aren't available as images here).
  var MODE_TAGS = {
    ironman: "IM",
    hardcore: "HCIM",
    ultimate: "UIM",
    group: "GIM",
    "group-hardcore": "HCGIM",
    "group-unranked": "UGIM"
  };

  function readHash() {
    var params = new URLSearchParams(location.hash.replace(/^#/, ""));
    state.view = params.get("view") === "bosses" ? "bosses" : "skills";
    state.skill = params.get("skill") || "overall";
    state.boss = params.get("boss") || "";
    state.offset = Math.max(0, parseInt(params.get("offset") || "0", 10) || 0);
    state.name = params.get("name") || "";
    state.mode = params.get("mode") || "all";
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (state.view === "bosses") {
      params.set("view", "bosses");
      if (state.boss) params.set("boss", state.boss);
    } else if (state.skill !== "overall") {
      params.set("skill", state.skill);
    }
    if (state.offset > 0 && !state.name) params.set("offset", String(state.offset));
    if (state.name) params.set("name", state.name);
    if (state.mode !== "all") params.set("mode", state.mode);
    var hash = params.toString();
    history.replaceState(null, "", hash ? "#" + hash : location.pathname);
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function renderList() {
    var bossView = state.view === "bosses";
    var items = bossView ? bosses : skills;
    var current = bossView ? state.boss : state.skill;
    list.textContent = "";
    select.textContent = "";
    items.forEach(function (item) {
      var li = document.createElement("li");
      if (!bossView && item.key === "overall") li.className = "overall";
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = item.name;
      button.dataset.skill = item.key;
      if (item.key === current) button.setAttribute("aria-current", "true");
      button.addEventListener("click", function () { choose(item.key); });
      li.appendChild(button);
      list.appendChild(li);

      var option = document.createElement("option");
      option.value = item.key;
      option.textContent = item.name;
      select.appendChild(option);
    });
    select.value = current;
    listLabel.textContent = bossView ? "Boss" : "Skill";
    select.setAttribute("aria-label", bossView ? "Boss" : "Skill");
    list.parentNode.setAttribute("aria-label", bossView ? "Bosses" : "Skills");
  }

  function renderSections() {
    var buttons = sectionTabs.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute("aria-selected", buttons[i].dataset.view === state.view ? "true" : "false");
    }
  }

  function renderModes() {
    modeTabs.textContent = "";
    modeSelect.textContent = "";
    modes.forEach(function (mode) {
      var button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "tab");
      button.textContent = mode.name;
      button.dataset.mode = mode.key;
      button.setAttribute("aria-selected", mode.key === state.mode ? "true" : "false");
      button.addEventListener("click", function () { chooseMode(mode.key); });
      modeTabs.appendChild(button);

      var option = document.createElement("option");
      option.value = mode.key;
      option.textContent = mode.name;
      modeSelect.appendChild(option);
    });
    modeSelect.value = state.mode;
  }

  function clearSearch() {
    state.offset = 0;
    state.name = "";
    searchInput.value = "";
  }

  function chooseMode(mode) {
    state.mode = mode;
    clearSearch();
    load();
  }

  modeSelect.addEventListener("change", function () { chooseMode(modeSelect.value); });

  function choose(key) {
    if (state.view === "bosses") state.boss = key;
    else state.skill = key;
    clearSearch();
    load();
  }

  select.addEventListener("change", function () { choose(select.value); });

  function chooseView(view) {
    if (view === state.view) return;
    state.view = view;
    clearSearch();
    load();
  }

  sectionTabs.addEventListener("click", function (event) {
    var button = event.target.closest ? event.target.closest("button[data-view]") : null;
    if (button) chooseView(button.dataset.view);
  });

  function cell(tag, text, cls) {
    var el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function message(text, span) {
    rows.textContent = "";
    var tr = document.createElement("tr");
    var td = cell("td", text, "note");
    td.colSpan = span || 4;
    tr.appendChild(td);
    rows.appendChild(tr);
  }

  function nameCell(entry, data, onClick) {
    var name = document.createElement("td");
    var link = document.createElement("a");
    link.className = "name-link";
    link.href = "#name=" + encodeURIComponent(entry.name);
    link.textContent = entry.name;
    link.addEventListener("click", function (event) {
      event.preventDefault();
      onClick();
    });
    name.appendChild(link);
    if (entry.mode && data.mode === "all") {
      var tag = cell("span", MODE_TAGS[entry.modeKey] || entry.mode, "mode mode-" + entry.modeKey);
      tag.title = entry.mode;
      tag.setAttribute("aria-label", entry.mode);
      name.appendChild(tag);
    }
    return name;
  }

  function lookUp(name) {
    state.name = name;
    searchInput.value = name;
    load();
  }

  function common(data) {
    if (Array.isArray(data.modes) && data.modes.length) modes = data.modes;
    if (data.mode) state.mode = data.mode;
    renderModes();
    renderSections();
  }

  function render(data) {
    if (Array.isArray(data.skills) && data.skills.length) skills = data.skills;
    common(data);
    table.classList.remove("boss-table");
    headCells[3].hidden = false;
    headCells[0].textContent = "Rank";
    headCells[1].textContent = "Name";
    renderList();
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    title.textContent = modePrefix + data.skillName + (state.name ? " - \"" + state.name + "\"" : "");
    levelHeading.textContent = data.skill === "overall" ? "Total" : "Level";
    xpHeading.textContent = "XP";
    document.title = "Hiscores - " + data.skillName;

    if (!data.entries.length) {
      message(state.name ? "No ranked player named \"" + state.name + "\"" + (state.mode !== "all" ? " in " + data.modeName : "") + "." : "No ranked players yet.");
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank"));
        tr.appendChild(nameCell(entry, data, function () { lookUp(entry.name); }));
        tr.appendChild(cell("td", fmt(entry.level), "col-level"));
        tr.appendChild(cell("td", fmt(entry.xp), "col-xp"));
        rows.appendChild(tr);
      });
    }
    renderPager(data);
  }

  function renderBosses(data) {
    if (Array.isArray(data.bosses) && data.bosses.length) bosses = data.bosses;
    if (data.boss) state.boss = data.boss;
    common(data);
    table.classList.add("boss-table");
    headCells[3].hidden = true;
    renderList();
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    var inMode = state.mode !== "all" ? " in " + data.modeName : "";

    if (state.name) {
      // Player lookup: every boss this player has a kill count for.
      headCells[0].textContent = "Rank";
      headCells[1].textContent = "Boss";
      levelHeading.textContent = "KC";
      var player = data.player;
      title.textContent = modePrefix + "Bosses - \"" + (player ? player.name : state.name) + "\"";
      document.title = "Hiscores - Bosses";
      if (!player) {
        message("No ranked player named \"" + state.name + "\"" + inMode + ".", 3);
      } else if (!player.kills.length) {
        message(player.name + " has no boss kills recorded" + inMode + ".", 3);
      } else {
        rows.textContent = "";
        player.kills.forEach(function (kill) {
          var tr = document.createElement("tr");
          tr.appendChild(cell("td", fmt(kill.rank), "col-rank"));
          var bossCell = document.createElement("td");
          var link = document.createElement("a");
          link.className = "name-link";
          link.href = "#view=bosses&boss=" + encodeURIComponent(kill.key);
          link.textContent = kill.name;
          link.addEventListener("click", function (event) {
            event.preventDefault();
            state.boss = kill.key;
            clearSearch();
            load();
          });
          bossCell.appendChild(link);
          tr.appendChild(bossCell);
          tr.appendChild(cell("td", fmt(kill.kc), "col-level"));
          rows.appendChild(tr);
        });
      }
      pager.hidden = true;
      return;
    }

    headCells[0].textContent = "Rank";
    headCells[1].textContent = "Name";
    levelHeading.textContent = "KC";
    title.textContent = modePrefix + data.bossName;
    document.title = "Hiscores - " + data.bossName;

    if (!data.entries.length) {
      message("No kills of " + data.bossName + " recorded" + inMode + " yet.", 3);
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank"));
        tr.appendChild(nameCell(entry, data, function () { lookUp(entry.name); }));
        tr.appendChild(cell("td", fmt(entry.kc), "col-level"));
        rows.appendChild(tr);
      });
    }
    renderPager(data);
  }

  function renderPager(data) {
    if (state.name || data.total <= PAGE_SIZE) {
      pager.hidden = true;
    } else {
      pager.hidden = false;
      var from = data.offset + 1;
      var to = Math.min(data.total, data.offset + data.entries.length);
      pageInfo.textContent = from + " - " + to + " of " + fmt(data.total);
      prev.disabled = data.offset <= 0;
      next.disabled = to >= data.total;
    }
  }

  function load() {
    writeHash();
    renderSections();
    var id = ++requestId;
    var bossView = state.view === "bosses";
    var params = new URLSearchParams();
    if (bossView) {
      if (state.boss) params.set("boss", state.boss);
    } else {
      params.set("skill", state.skill);
    }
    params.set("limit", String(PAGE_SIZE));
    if (state.mode !== "all") params.set("mode", state.mode);
    if (state.name) params.set("name", state.name);
    else if (state.offset) params.set("offset", String(state.offset));
    var span = bossView ? 3 : 4;
    fetch((bossView ? "/api/hiscores/bosses?" : "/api/hiscores?") + params.toString(), { headers: { Accept: "application/json" } })
      .then(function (response) {
        return response.json().then(function (body) { return { ok: response.ok, body: body }; });
      })
      .then(function (result) {
        if (id !== requestId) return;
        if (!result.ok) {
          message(result.body && result.body.error ? result.body.error : "Hiscores are unavailable right now.", span);
          pager.hidden = true;
          return;
        }
        if (bossView) renderBosses(result.body);
        else render(result.body);
      })
      .catch(function () {
        if (id !== requestId) return;
        message("Could not load the hiscores. Try again in a moment.", span);
        pager.hidden = true;
      });
  }

  prev.addEventListener("click", function () {
    state.offset = Math.max(0, state.offset - PAGE_SIZE);
    load();
  });
  next.addEventListener("click", function () {
    state.offset += PAGE_SIZE;
    load();
  });
  searchForm.addEventListener("submit", function (event) {
    event.preventDefault();
    state.name = searchInput.value.trim();
    state.offset = 0;
    load();
  });
  searchInput.addEventListener("search", function () {
    if (!searchInput.value.trim() && state.name) {
      state.name = "";
      load();
    }
  });
  window.addEventListener("hashchange", function () {
    readHash();
    searchInput.value = state.name;
    load();
  });

  readHash();
  searchInput.value = state.name;
  renderSections();
  renderList();
  renderModes();
  load();
})();
