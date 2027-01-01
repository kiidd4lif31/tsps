/* Hiscores page logic: reads /api/hiscores and /api/hiscores/bosses (scripts/serve-build.mjs). */
(function () {
  "use strict";

  var PAGE_SIZE = 50;
  var state = { view: "skills", skill: "overall", boss: "", bossRushType: "solo", mode: "all", offset: 0, name: "" };
  var BOSS_RUSH_TYPES = [
    { key: "solo", name: "Solo Boss Rush" },
    { key: "duo", name: "Duo Boss Rush" },
    { key: "hard", name: "Hard Mode Boss Rush" },
    { key: "hard-duo", name: "Hard Mode Duo Boss Rush" }
  ];
  var BOSS_RUSH_LABELS = { solo: "Solo Boss Rush", duo: "Duo Boss Rush", hard: "Hard Mode Boss Rush", "hard-duo": "Hard Mode Duo Boss Rush" };
  function isBossRushType(t) { return t === "solo" || t === "duo" || t === "hard" || t === "hard-duo"; }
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
    var v = params.get("view");
    state.view = v === "bosses" ? "bosses" : v === "prestige" ? "prestige" : v === "collection-log" ? "collection-log" : v === "boss-rush" ? "boss-rush" : v === "seasons" ? "seasons" : "skills";
    state.skill = params.get("skill") || "overall";
    state.boss = params.get("boss") || "";
    state.bossRushType = isBossRushType(params.get("type")) ? params.get("type") : "solo";
    state.offset = Math.max(0, parseInt(params.get("offset") || "0", 10) || 0);
    state.name = params.get("name") || "";
    state.mode = params.get("mode") || "all";
  }

  function writeHash() {
    var params = new URLSearchParams();
    if (state.view === "bosses") {
      params.set("view", "bosses");
      if (state.boss) params.set("boss", state.boss);
    } else if (state.view === "prestige") {
      params.set("view", "prestige");
    } else if (state.view === "collection-log") {
      params.set("view", "collection-log");
    } else if (state.view === "boss-rush") {
      params.set("view", "boss-rush");
      if (state.bossRushType !== "solo") params.set("type", state.bossRushType);
    } else if (state.view === "seasons") {
      params.set("view", "seasons");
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
    var prestigeView = state.view === "prestige";
    var clogView = state.view === "collection-log";
    var bossRushView = state.view === "boss-rush";
    var seasonsView = state.view === "seasons";
    var items = seasonsView ? [{ key: "seasons", name: "Season Leaderboard" }] : bossRushView ? BOSS_RUSH_TYPES : clogView ? [{ key: "collection-log", name: "Collection Log" }] : prestigeView ? [{ key: "prestige", name: "Prestige" }] : bossView ? bosses : skills;
    var current = seasonsView ? "seasons" : bossRushView ? state.bossRushType : clogView ? "collection-log" : prestigeView ? "prestige" : bossView ? state.boss : state.skill;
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
    else if (state.view === "boss-rush") state.bossRushType = isBossRushType(key) ? key : "solo";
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

  function renderPrestige(data) {
    common(data);
    table.classList.remove("boss-table");
    headCells[3].hidden = false;
    headCells[0].textContent = "Rank";
    headCells[1].textContent = "Name";
    levelHeading.textContent = "Stars (5★)";
    xpHeading.textContent = "Lifetime XP";
    renderList();
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    title.textContent = modePrefix + "Prestige Leaderboard" + (state.name ? " - \"" + state.name + "\"" : "");
    document.title = "Hiscores - Prestige";

    if (!data.entries.length) {
      message(state.name ? "No prestiged player named \"" + state.name + "\"." : "No players have prestiged a skill yet.");
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank"));
        tr.appendChild(nameCell(entry, data, function () { lookUp(entry.name); }));
        tr.appendChild(cell("td", "★" + fmt(entry.totalStars) + " (" + fmt(entry.fiveStarCount) + ")", "col-level"));
        tr.appendChild(cell("td", fmt(entry.lifetimeXp), "col-xp"));
        rows.appendChild(tr);
      });
    }
    renderPager(data);
  }

  function renderCollectionLog(data) {
    common(data);
    table.classList.remove("boss-table");
    headCells[3].hidden = false;
    headCells[0].textContent = "Rank";
    headCells[1].textContent = "Name (Tier)";
    levelHeading.textContent = "Uniques";
    xpHeading.textContent = "Total";
    renderList();
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    title.textContent = modePrefix + "Collection Log Highscores" + (state.name ? " - \"" + state.name + "\"" : "");
    document.title = "Hiscores - Collection Log";

    if (!data.entries.length) {
      message(state.name ? "No Collection Log player named \"" + state.name + "\"." : "No players have logged any Collection Log items yet.");
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank"));
        var tdName = nameCell(entry, data, function () { lookUp(entry.name); });
        if (entry.rankName) {
          var badge = document.createElement("span");
          badge.className = "mode-tag";
          badge.textContent = entry.rankName;
          tdName.appendChild(document.createTextNode(" "));
          tdName.appendChild(badge);
        }
        tr.appendChild(tdName);
        tr.appendChild(cell("td", fmt(entry.uniqueCount), "col-level"));
        tr.appendChild(cell("td", fmt(entry.totalCount), "col-xp"));
        rows.appendChild(tr);
      });
    }
    renderPager(data);
  }

  function fmtTimeMs(ms) {
    var totalMs = Math.max(0, Math.floor(Number(ms) || 0));
    if (!totalMs) return "-";
    var totalSec = Math.floor(totalMs / 1000);
    var mins = Math.floor(totalSec / 60);
    var secs = totalSec % 60;
    var tenths = Math.floor((totalMs % 1000) / 100);
    return mins > 0 ? mins + "m " + String(secs).padStart(2, "0") + "." + tenths + "s" : secs + "." + tenths + "s";
  }

  function renderBossRush(data) {
    common(data);
    table.classList.remove("boss-table");
    headCells[3].hidden = false;
    headCells[0].textContent = "Rank";
    headCells[1].textContent = "Name";
    levelHeading.textContent = "Best Wave";
    xpHeading.textContent = "Best Time";
    renderList();
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    var typeLabel = BOSS_RUSH_LABELS[data.type] || "Solo Boss Rush";
    title.textContent = modePrefix + typeLabel + " Leaderboard" + (state.name ? " - \"" + state.name + "\"" : "");
    document.title = "Hiscores - Boss Rush";

    if (!data.entries.length) {
      var hardEmpty = data.type === "hard" || data.type === "hard-duo";
      message(state.name ? "No Boss Rush player named \"" + state.name + "\"." : hardEmpty ? "No Hard Mode Boss Rush runs recorded yet." : "No Boss Rush runs recorded yet.");
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank"));
        var tdName = nameCell(entry, data, function () { lookUp(entry.name); });
        if (entry.partner) {
          var partnerTag = document.createElement("span");
          partnerTag.className = "mode-tag";
          partnerTag.textContent = "w/ " + entry.partner;
          tdName.appendChild(document.createTextNode(" "));
          tdName.appendChild(partnerTag);
        }
        tr.appendChild(tdName);
        tr.appendChild(cell("td", "Wave " + fmt(entry.bestWave), "col-level"));
        tr.appendChild(cell("td", fmtTimeMs(entry.bestWaveTimeMs), "col-xp"));
        rows.appendChild(tr);
      });
    }
    renderPager(data);
  }

  var seasonSummary = document.getElementById("season-summary");
  var seasonChampions = document.getElementById("season-champions");
  var seasonChampionRows = document.getElementById("season-champion-rows");

  function renderSeasons(data) {
    common(data);
    table.classList.remove("boss-table");
    table.classList.add("season-table");
    headCells[3].hidden = false;
    headCells[0].textContent = "Rank";
    headCells[1].textContent = "Name";
    levelHeading.textContent = "Points";
    xpHeading.textContent = "Breakdown";
    renderList();
    title.textContent = (data.seasonName || "Season") + " Leaderboard" + (state.name ? " - \"" + state.name + "\"" : "");
    document.title = "Hiscores - Seasons";

    if (seasonSummary) {
      seasonSummary.textContent = "";
      seasonSummary.appendChild(cell("div", data.seasonName || "Season", "season-name"));
      var timeText = data.preSeason
        ? "Season 1 starts January 1, 2027 at 12:00 AM ET (in " + (data.timeLeft || "-") + ")"
        : data.finalized
          ? "This season has ended."
          : "Time left: " + (data.timeLeft || "-") + " (ends at 12:00 AM ET on the 1st of next month)";
      seasonSummary.appendChild(cell("div", timeText, "season-time"));
      seasonSummary.appendChild(cell("div", "Points: boss kills, new Collection Log items, prestiges, Boss Rush waves and clues. Bots are not ranked.", "season-note"));
      seasonSummary.hidden = false;
    }

    if (!data.entries.length) {
      message(state.name ? "No season player named \"" + state.name + "\"." : "No season points yet.");
    } else {
      rows.textContent = "";
      data.entries.forEach(function (entry) {
        var tr = document.createElement("tr");
        var rankCls = entry.rank === 1 ? " rank-gold" : entry.rank === 2 ? " rank-silver" : entry.rank === 3 ? " rank-bronze" : "";
        tr.appendChild(cell("td", fmt(entry.rank), "col-rank" + rankCls));
        tr.appendChild(nameCell(entry, { mode: "all" }, function () { lookUp(entry.name); }));
        tr.appendChild(cell("td", fmt(entry.points), "col-level"));
        tr.appendChild(cell("td",
          "Bosses " + fmt(entry.bossKills) + " \u00b7 Log " + fmt(entry.clog) + " \u00b7 Prestige " + fmt(entry.prestiges) +
          " \u00b7 Rush " + fmt(entry.bossRush) + " \u00b7 Clues " + fmt(entry.clues),
          "col-xp season-breakdown"));
        rows.appendChild(tr);
      });
    }
    renderPager(data);

    if (seasonChampions && seasonChampionRows) {
      var past = Array.isArray(data.pastChampions) ? data.pastChampions : [];
      seasonChampionRows.textContent = "";
      if (!past.length) {
        var tr0 = document.createElement("tr");
        var td0 = cell("td", "No past champions yet. The first season ends when the month rolls over.", "note");
        td0.colSpan = 4;
        tr0.appendChild(td0);
        seasonChampionRows.appendChild(tr0);
      } else {
        past.forEach(function (c) {
          var tr = document.createElement("tr");
          tr.appendChild(cell("td", c.seasonName || c.season));
          tr.appendChild(cell("td", c.champion ? c.champion.name : "-"));
          tr.appendChild(cell("td", c.champion ? fmt(c.champion.points) : "-"));
          tr.appendChild(cell("td", c.topClueHunter ? c.topClueHunter.name + " (" + fmt(c.topClueHunter.clues) + " clues)" : "-"));
          seasonChampionRows.appendChild(tr);
        });
      }
      seasonChampions.hidden = false;
    }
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

  var personalBosses = document.getElementById("personal-bosses");
  var personalBossRows = document.getElementById("personal-boss-rows");

  function skillCell(key, name) {
    var td = document.createElement("td");
    var link = document.createElement("a");
    link.className = "name-link";
    link.href = "#skill=" + encodeURIComponent(key);
    link.textContent = name;
    link.addEventListener("click", function (event) {
      event.preventDefault();
      state.view = "skills";
      state.skill = key;
      clearSearch();
      load();
    });
    td.appendChild(link);
    return td;
  }

  function backRow() {
    var tr = document.createElement("tr");
    var td = document.createElement("td");
    td.colSpan = 4;
    td.className = "back-cell";
    var link = document.createElement("a");
    link.className = "name-link back-link";
    link.href = "#";
    link.textContent = "\u00ab Back to rankings";
    link.addEventListener("click", function (event) {
      event.preventDefault();
      clearSearch();
      load();
    });
    td.appendChild(link);
    tr.appendChild(td);
    return tr;
  }

  /** Personal page: every skill's rank, level and XP, then boss kill counts (Val). */
  function renderPersonal(data) {
    if (Array.isArray(data.skills) && data.skills.length) skills = data.skills;
    if (Array.isArray(data.bosses) && data.bosses.length) bosses = data.bosses;
    common(data);
    renderList();
    table.classList.remove("boss-table");
    headCells[3].hidden = false;
    headCells[0].textContent = "Skill";
    headCells[1].textContent = "Rank";
    levelHeading.textContent = "Level";
    xpHeading.textContent = "XP";
    var player = data.player;
    var modePrefix = data.mode && data.mode !== "all" ? data.modeName + " " : "";
    var inMode = state.mode !== "all" ? " in " + data.modeName : "";
    title.textContent = "";
    rows.textContent = "";
    rows.appendChild(backRow());
    if (!player) {
      title.textContent = modePrefix + "Hiscores - \"" + state.name + "\"";
      message2("No ranked player named \"" + state.name + "\"" + inMode + ".");
      personalBosses.hidden = true;
      pager.hidden = true;
      return;
    }
    title.textContent = modePrefix + "Hiscores for " + player.name;
    document.title = "Hiscores - " + player.name;
    if (player.mode && data.mode === "all") {
      var tag = cell("span", MODE_TAGS[player.modeKey] || player.mode, "mode mode-" + player.modeKey);
      tag.title = player.mode;
      title.appendChild(tag);
    }
    player.skills.forEach(function (skill) {
      var tr = document.createElement("tr");
      if (skill.key === "overall") tr.className = "overall-row";
      tr.appendChild(skillCell(skill.key, skill.name));
      tr.appendChild(cell("td", fmt(skill.rank), "col-rank"));
      tr.appendChild(cell("td", fmt(skill.level), "col-level"));
      tr.appendChild(cell("td", fmt(skill.xp), "col-xp"));
      rows.appendChild(tr);
    });
    personalBossRows.textContent = "";
    player.bosses.forEach(function (boss) {
      var tr = document.createElement("tr");
      var td = document.createElement("td");
      var link = document.createElement("a");
      link.className = "name-link";
      link.href = "#view=bosses&boss=" + encodeURIComponent(boss.key);
      link.textContent = boss.name;
      link.addEventListener("click", function (event) {
        event.preventDefault();
        state.view = "bosses";
        state.boss = boss.key;
        clearSearch();
        load();
      });
      td.appendChild(link);
      tr.appendChild(td);
      tr.appendChild(cell("td", boss.rank ? fmt(boss.rank) : "-", "col-rank"));
      tr.appendChild(cell("td", boss.kc > 0 ? fmt(boss.kc) : "-", "col-level"));
      personalBossRows.appendChild(tr);
    });
    personalBosses.hidden = false;
    pager.hidden = true;
  }

  function message2(text) {
    var tr = document.createElement("tr");
    var td = cell("td", text, "note");
    td.colSpan = 4;
    tr.appendChild(td);
    rows.appendChild(tr);
  }

  function load() {
    writeHash();
    renderSections();
    personalBosses.hidden = true;
    if (seasonSummary) seasonSummary.hidden = true;
    if (seasonChampions) seasonChampions.hidden = true;
    table.classList.remove("season-table");
    var id = ++requestId;
    if (state.name) {
      var pp = new URLSearchParams();
      pp.set("player", state.name);
      if (state.mode !== "all") pp.set("mode", state.mode);
      fetch("/api/hiscores?" + pp.toString(), { headers: { Accept: "application/json" } })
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
          renderPersonal(result.body);
        })
        .catch(function () {
          if (id !== requestId) return;
          message("Could not load the hiscores. Try again in a moment.");
          pager.hidden = true;
        });
      return;
    }
    var bossView = state.view === "bosses";
    var prestigeView = state.view === "prestige";
    var clogView = state.view === "collection-log";
    var bossRushView = state.view === "boss-rush";
    var seasonsView = state.view === "seasons";
    var params = new URLSearchParams();
    if (bossView) {
      if (state.boss) params.set("boss", state.boss);
    } else if (bossRushView) {
      params.set("type", state.bossRushType || "solo");
    } else if (!prestigeView && !clogView) {
      params.set("skill", state.skill);
    }
    params.set("limit", String(PAGE_SIZE));
    if (state.mode !== "all") params.set("mode", state.mode);
    if (state.name) params.set("name", state.name);
    else if (state.offset) params.set("offset", String(state.offset));
    var span = bossView ? 3 : 4;
    var endpoint = seasonsView ? "/api/hiscores/seasons?" : bossRushView ? "/api/hiscores/boss-rush?" : clogView ? "/api/hiscores/collection-log?" : prestigeView ? "/api/hiscores/prestige?" : bossView ? "/api/hiscores/bosses?" : "/api/hiscores?";
    fetch(endpoint + params.toString(), { headers: { Accept: "application/json" } })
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
        if (seasonsView) renderSeasons(result.body);
        else if (bossRushView) renderBossRush(result.body);
        else if (clogView) renderCollectionLog(result.body);
        else if (prestigeView) renderPrestige(result.body);
        else if (bossView) renderBosses(result.body);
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
