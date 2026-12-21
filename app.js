(() => {
  const $ = (id) => document.getElementById(id);
  const teamNames = { A: "فريق A", B: "فريق B", reserve: "احتياط" };
  const forceNames = { tank: "دبابة", air: "طائرة", rocket: "صاروخ" };
  let selectedTeam = "A";
  let selectedForce = "";
  let supabase = null;
  let registrations = [];
  let settings = {
    registration_open: true,
    battle_date: "2026-12-18",
    battle_time: "23:00 – 23:30",
    event_at: "2026-12-18T23:00:00+03:00",
    event_end: "2026-12-18T23:30:00+03:00"
  };
  let adminSession = false;
  let realtimeChannel = null;

  // Season 7 Leaderboard (Players only, limit 50 by default)
  const LB_LIMIT = 50;
  let lbRows = [];
  let lbShowAll = false;
  const lbMedals = { 1: "🥇", 2: "🥈", 3: "🥉" };

  // Train schedule state
  let currentTrainNo = 1;
  let trainRowsCache = [];
  let trainRealtimeBound = false;

  const configured = () => {
    const c = window.VPV_CONFIG || {};
    return c.SUPABASE_URL && c.SUPABASE_ANON_KEY &&
      !c.SUPABASE_URL.includes("ضع_") && !c.SUPABASE_ANON_KEY.includes("ضع_");
  };

  function showNotice(message, type = "") {
    const el = $("notice");
    if (!el) return;
    el.textContent = message;
    el.className = "notice" + (type ? " " + type : "");
  }

  function formatDate(dateString) {
    if (!dateString) return "—";
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(dateString).trim())) return String(dateString).trim();
    const d = new Date(dateString);
    if (Number.isNaN(d.getTime())) return "—";
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  }

  function formatTime(dateString) {
    if (!dateString) return "--:--";
    const d = new Date(dateString);
    if (Number.isNaN(d.getTime())) return "--:--";
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  }

  function getStartTimeValue() {
    if (settings.event_at) return formatTime(settings.event_at);
    const match = String(settings.battle_time || "").match(/(\d{1,2}:\d{2})/);
    return match ? match[1].padStart(5, "0") : "23:00";
  }

  function getEndTimeValue() {
    if (settings.event_end) return formatTime(settings.event_end);
    const parts = String(settings.battle_time || "").split(/[–-]/);
    const endPart = parts[1] ? parts[1].trim().match(/(\d{1,2}:\d{2})/) : null;
    return endPart ? endPart[1].padStart(5, "0") : "23:30";
  }

  function updateEventDisplay() {
    const dateText = settings.battle_date ? formatDate(settings.battle_date) : formatDate(settings.event_at);
    const timeText = settings.battle_time
      ? String(settings.battle_time)
      : `${formatTime(settings.event_at)} – ${formatTime(settings.event_end)}`;
    if ($("event-date")) $("event-date").textContent = dateText;
    if ($("event-time")) $("event-time").textContent = timeText;
    updateCountdown();
  }

  function updateCountdown() {
    const datePart = settings.battle_date ? formatDate(settings.battle_date) : formatDate(settings.event_at);
    const startPart = getStartTimeValue();
    const target = (datePart !== "—" && startPart !== "--:--")
      ? new Date(`${datePart}T${startPart}:00+03:00`).getTime()
      : new Date(settings.event_at).getTime();
    const diff = target - Date.now();
    const el = $("countdown");
    if (!el) return;
    if (!Number.isFinite(target)) { el.textContent = "--"; return; }
    if (diff <= 0) { el.textContent = "بدأت المعركة"; return; }
    const days = Math.floor(diff / 86400000);
    const hours = Math.floor((diff % 86400000) / 3600000);
    const mins = Math.floor((diff % 3600000) / 60000);
    const secs = Math.floor((diff % 60000) / 1000);
    el.textContent = `${days} يوم ${String(hours).padStart(2,"0")}:${String(mins).padStart(2,"0")}:${String(secs).padStart(2,"0")}`;
  }

  function setTeam(team) {
    selectedTeam = team;
    document.querySelectorAll(".team-option").forEach(btn => {
      const active = btn.dataset.team === team;
      btn.classList.toggle("selected", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function setForce(force) {
    selectedForce = force;
    document.querySelectorAll(".force-option").forEach(btn => {
      const active = btn.dataset.force === force;
      btn.classList.toggle("selected", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  function parsePowerNumber(value) {
    const match = String(value ?? "").match(/\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : 0;
  }

  function buildRosterText() {
    const groups = [
      { key: "A", title: "🟦 فريق A" },
      { key: "B", title: "🟥 فريق B" },
      { key: "reserve", title: "🟨 الاحتياط" }
    ];

    const dateText = $("event-date")?.textContent || formatDate(settings.battle_date) || "—";
    const timeText = $("event-time")?.textContent || settings.battle_time || "—";

    const lines = [
      "⚔️ تشكيلة (VpV WEP)",
      `📅 ${dateText} | 🕒 ${timeText} | 👥 الإجمالي: ${registrations.length}`
    ];

    groups.forEach(({ key, title }) => {
      const players = registrations.filter(r => r.team === key);
      const totalPower = players.reduce((sum, p) => sum + parsePowerNumber(p.power_name), 0);
      lines.push("", `${title} (${players.length} لاعب${totalPower ? ` · مجموع القوة: ${totalPower.toFixed(2).replace(/\.00$/, "")}` : ""})`);

      if (!players.length) {
        lines.push("— لا يوجد مسجلين");
        return;
      }

      players.forEach((p, idx) => {
        const forceLabel = forceNames[p.force] || p.force || "-";
        lines.push(`${idx + 1}. ${p.player_name} | ${p.power_name || "-"} | ${forceLabel}`);
      });
    });

    return lines.join("\n");
  }

  async function copyRoster() {
    const btn = $("copyRosterBtn");
    if (!btn) return;
    const text = buildRosterText();
    const original = btn.textContent;

    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = "✅ تم نسخ التشكيلة!";
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      if (ok) {
        btn.textContent = "✅ تم نسخ التشكيلة!";
      } else {
        prompt("انسخ التشكيلة يدوياً:", text);
      }
    }

    setTimeout(() => {
      btn.textContent = original;
    }, 2000);
  }

  function renderRegistrations() {
    const groups = ["A", "B", "reserve"];
    if ($("total-count")) $("total-count").textContent = registrations.length;
    groups.forEach(team => {
      const players = registrations.filter(r => r.team === team);
      const el = $(`pick-count-${team}`);
      if (el) el.textContent = players.length;
    });
    const container = $("registrant-groups");
    if (!container) return;
    container.innerHTML = groups.map(team => {
      const players = registrations.filter(r => r.team === team);
      const counts = { tank: 0, air: 0, rocket: 0 };
      players.forEach(p => { if (counts[p.force] !== undefined) counts[p.force]++; });
      const list = players.length
        ? `<div class="player-list">${players.map(p => `<span class="player-chip">${escapeHtml(p.player_name)} <small>· ${escapeHtml(p.power_name)}</small>${adminSession ? ` <button type="button" class="delete-player-btn" onclick="deletePlayer('${escapeHtml(p.id)}')" title="حذف اللاعب">✕</button>` : ""}</span>`).join("")}</div>`
        : `<p class="empty-state">لا أحد بعد</p>`;
      return `<article class="group-card">
        <div class="group-head"><h3>${teamNames[team]}</h3><strong>${players.length}</strong></div>
        <div class="force-summary"><span class="tank">دبابة ${counts.tank}</span> <span class="air">طائرة ${counts.air}</span> <span class="rocket">صاروخ ${counts.rocket}</span></div>
        ${list}
      </article>`;
    }).join("");
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
  }

  function renderLbRow(item, rank, isPinned = false) {
    const rankClass = rank === 1 ? "rank-1" : rank === 2 ? "rank-2" : rank === 3 ? "rank-3" : "";
    const highlight = /vpv/i.test(item.name || "") ? "highlight-vpv" : "";
    const medal = lbMedals[rank] || `#${rank}`;
    const pointsText = Number(item.points || 0).toLocaleString("en-US");

    return `
      <div class="lb-row ${rankClass} ${highlight} ${isPinned ? "pinned" : ""}">
        <div class="lb-right">
          <div class="lb-rank">${medal}</div>
          <div>
            <div class="lb-name">${escapeHtml(item.name)}</div>
            <div class="lb-sub">ترتيب الموسم 7</div>
          </div>
        </div>
        <div class="lb-points">${pointsText}</div>
      </div>
    `;
  }

  function renderAdminLeaderboard() {
    const wrap = $("lb-admin-items");
    if (!wrap) return;
    if (!adminSession) { wrap.innerHTML = ""; return; }
    if (!lbRows.length) {
      wrap.innerHTML = '<p class="lb-sub">لا يوجد لاعبون في الترتيب بعد.</p>';
      return;
    }

    wrap.innerHTML = lbRows.map((row) => `
      <div class="lb-admin-row" data-id="${escapeHtml(row.id)}">
        <input type="text" class="lb-edit-name" value="${escapeHtml(row.name)}" aria-label="اسم اللاعب" />
        <input type="number" class="lb-edit-points" value="${Number(row.points || 0)}" aria-label="رقم اللاعب" />
        <button type="button" class="lb-admin-btn" onclick="saveLeaderboardInline('${escapeHtml(row.id)}')">حفظ</button>
        <button type="button" class="lb-admin-btn danger" onclick="deleteLeaderboardRow('${escapeHtml(row.id)}')">✕</button>
      </div>
    `).join("");
  }

  window.saveLeaderboardInline = async function saveLeaderboardInline(id) {
    if (!adminSession || !supabase) return;
    const rowEl = document.querySelector(`.lb-admin-row[data-id="${CSS.escape(String(id))}"]`);
    if (!rowEl) return;
    const name = rowEl.querySelector(".lb-edit-name")?.value.trim();
    const points = Number(rowEl.querySelector(".lb-edit-points")?.value);
    if (!name || !Number.
