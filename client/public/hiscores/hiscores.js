/* Hiscores page logic: reads /api/hiscores (scripts/serve-build.mjs). */
(function () {
  "use strict";

  var PAGE_SIZE = 50;
  var state = { skill: "overall", mode: "all", offset: 0, name: "" };
  var skills = [{ key: "overall", name: "Overall" }];
  var modes = [{ key: "all", name: "All" }];

  var list = document.getElementById("skill-list");
  var select = document.getElementById("skill-select");
  var rows = document.getElementById("rows");
  var title = document.getElementById("board-title");
  var levelHeading = document.getElementById("level-heading");
  var pager = document.getElementById("pager");
  var prev = document.getElementById("prev");
  var next = document.getElementById("next");
  var pageInfo = document.getElementById("page-info");
  var searchForm = document.getElementById("search-form");
  var searchInput = document.getElementById("search-input");
  var requestId = 0;
  var modeTabs = document.getElementById("mode-tabs");
  var modeSelect = document.getElementById("mode-select");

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
    state.skill = params.get("skill") || "overall";
    state.offset = Math.max(0, parseInt(params.get("offset") || "0", 10) || 0);
    state.name = params.get("name") || "";
    state.mode = params.get("mode") || "all";
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (state.skill !== "overall") params.set("skill", state.skill);
    if (state.offset > 0 && !state.name) params.set("offset", String(state.offset));
    if (state.name) params.set("name", state.name);
    if (state.mode !== "all") params.set("mode", state.mode);
    var hash = params.toString();
    history.replaceState(null, "", hash ? "#" + hash : location.pathname);
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString("en-US");
  }

  function renderSkills() {
    list.textContent = "";
    select.textContent = "";
    skills.forEach(function (skill) {
      var li = document.createElement("li");
      if (skill.key === "overall") li.className = "overall";
      var button = document.createElement("button");
      button.type = "button";
      button.textContent = skill.name;
      button.dataset.skill = skill.key;
      if (skill.key === state.skill) button.setAttribute("aria-current", "true");
      button.addEventListener("click", function () { choose(skill.key); });
      li.appendChild(button);
      list.appendChild(li);

      var option = document.createElement("option");
      option.value = skill.key;
      option.textContent = skill.name;
      select.appendChild(option);
    });
    select.value = state.skill;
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

  function chooseMode(mode) {
    state.mode = mode;
    state.offset = 0;
    state.name = "";
    searchInput.value = "";
    load();
  }

  modeSelect.addEventListener("change", function () { chooseMode(modeSelect.value); });

  function choose(skill) {
    state.skill = skill;
    state.offset = 0;
    state.name = "";
    searchInput.value = "";
    load();
  }

  select.addEventListener("change", function () { choose(select.value); });

  function cell(tag, text, cls) {
    var el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function message(text) {
    rows.textContent = "";
    var tr = document.createElement("tr");
    var td = cell("td", text, "note");
    td.colSpan = 4;
    tr.appendChild(td);
    rows.appendChild(tr);
  }

  function render(data) {
    if (Array.isArray(data.skills) && data.skills.length) {
      skills = data.skills;
    }
    if (Array.isArray(data.modes) && data.modes.length) {
      modes = data.modes;
    }
    if (data.mode) state.mode = data.mode;
    renderModes();
    renderSkills();
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    title.textContent = modePrefix + data.skillName + (state.name ? " - \"" + state.name + "\"" : "");
    levelHeading.textContent = data.skill === "overall" ? "Total" : "Level";
    document.title = "Hiscores - " + data.skillName;

    if (!data.entries.length) {
      message(state.name ? "No ranked player named \"" + state.name + "\"" + (state.mode !== "all" ? " in " + data.modeName : "") + "." : "No ranked players yet.");
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank"));
        var name = document.createElement("td");
        var link = document.createElement("a");
        link.className = "name-link";
        link.href = "#skill=" + encodeURIComponent(data.skill) + "&name=" + encodeURIComponent(entry.name);
        link.textContent = entry.name;
        link.addEventListener("click", function (event) {
          event.preventDefault();
          state.name = entry.name;
          searchInput.value = entry.name;
          load();
        });
        name.appendChild(link);
        if (entry.mode && data.mode === "all") {
          var tag = cell("span", MODE_TAGS[entry.modeKey] || entry.mode, "mode mode-" + entry.modeKey);
          tag.title = entry.mode;
          tag.setAttribute("aria-label", entry.mode);
          name.appendChild(tag);
        }
        tr.appendChild(name);
        tr.appendChild(cell("td", fmt(entry.level), "col-level"));
        tr.appendChild(cell("td", fmt(entry.xp), "col-xp"));
        rows.appendChild(tr);
      });
    }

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
    var id = ++requestId;
    var params = new URLSearchParams();
    params.set("skill", state.skill);
    params.set("limit", String(PAGE_SIZE));
    if (state.mode !== "all") params.set("mode", state.mode);
    if (state.name) params.set("name", state.name);
    else if (state.offset) params.set("offset", String(state.offset));
    fetch("/api/hiscores?" + params.toString(), { headers: { Accept: "application/json" } })
      .then(function (response) {
        return response.json().then(function (body) { return { ok: response.ok, body: body }; });
      })
      .then(function (result) {
        if (id !== requestId) return;
        if (!result.ok) {
          message(result.body && result.body.error ? result.body.error : "Hiscores are unavailable right now.");
          pager.hidden = true;
          return;
        }
        render(result.body);
      })
      .catch(function () {
        if (id !== requestId) return;
        message("Could not load the hiscores. Try again in a moment.");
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
  renderSkills();
  renderModes();
  load();
})();
