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
    if (!name || !Number.isFinite(points)) {
      $("admin-message").textContent = "تأكد من الاسم والرقم.";
      return;
    }
    const { error } = await supabase
      .from("season7_leaderboard")
      .update({ name, points, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      $("admin-message").textContent = "تعذر التعديل: " + error.message;
      return;
    }
    $("admin-message").textContent = "تم حفظ التعديل.";
    await loadLeaderboard();
  };

  window.deleteLeaderboardRow = async function deleteLeaderboardRow(id) {
    if (!adminSession || !supabase) return;
    const { error } = await supabase.from("season7_leaderboard").delete().eq("id", id);
    if (error) {
      $("admin-message").textContent = "تعذر الحذف: " + error.message;
      return;
    }
    $("admin-message").textContent = "تم حذف اللاعب.";
    await loadLeaderboard();
  };

  async function addLeaderboardPlayer() {
    if (!adminSession || !supabase) {
      $("admin-message").textContent = "سجّل الدخول كمشرف أولاً.";
      return;
    }
    const name = $("lb-admin-name")?.value.trim();
    const points = Number($("lb-admin-points")?.value);
    if (!name || !Number.isFinite(points)) {
      $("admin-message").textContent = "أدخل اسم اللاعب والرقم.";
      return;
    }
    const { error } = await supabase.from("season7_leaderboard").insert({
      category: "players",
      name,
      sub_label: "",
      points,
      updated_at: new Date().toISOString()
    });
    if (error) {
      $("admin-message").textContent = "تعذر الإضافة: " + error.message;
      return;
    }
    $("lb-admin-name").value = "";
    $("lb-admin-points").value = "";
    $("admin-message").textContent = "تمت إضافة اللاعب.";
    await loadLeaderboard();
  }

  function renderLeaderboard() {
    const listEl = $("lbList");
    const pinnedEl = $("lbPinned");
    const btnMore = $("lbToggleMore");
    if (!listEl) return;

    const q = ($("lbSearch")?.value || "").trim().toLowerCase();
    const ranked = lbRows.map((row, idx) => ({ ...row, rank: idx + 1 }));
    const filtered = q ? ranked.filter((r) => (r.name || "").toLowerCase().includes(q)) : ranked;
    const visible = lbShowAll || q ? filtered : filtered.slice(0, LB_LIMIT);

    listEl.innerHTML = visible.length
      ? visible.map((r) => renderLbRow(r, r.rank)).join("")
      : '<p class="lb-sub">لا توجد بيانات في ترتيب الموسم 7 بعد.</p>';

    const me = ranked.find((r) => /al7ot1/i.test(r.name || ""));
    if (pinnedEl) {
      pinnedEl.innerHTML = me
        ? `<div class="lb-sub" style="margin-bottom:6px;">ترتيبك المثبّت</div>${renderLbRow(me, me.rank, true)}`
        : "";
    }

    if (btnMore) {
      const hasMore = !q && filtered.length > LB_LIMIT;
      btnMore.hidden = !hasMore;
      btnMore.textContent = lbShowAll ? "إظهار أول 50 فقط" : `عرض الكل (${filtered.length})`;
    }
    renderAdminLeaderboard();
  }

  async function loadLeaderboard() {
    if (!configured() || !supabase) { lbRows = []; renderLeaderboard(); return; }
    const { data, error } = await supabase
      .from("season7_leaderboard")
      .select("id, category, name, sub_label, points")
      .eq("category", "players")
      .order("points", { ascending: false });
    if (error) { console.error("Leaderboard error:", error); return; }
    lbRows = data || [];
    renderLeaderboard();
  }

  function updateRegistrationState() {
    const open = !!settings.registration_open;
    if ($("registration-state")) $("registration-state").textContent = open ? "التسجيل مفتوح" : "التسجيل مغلق";
    if ($("submit-button")) {
      $("submit-button").disabled = !open;
      $("submit-button").textContent = open ? "سجّلني" : "التسجيل مغلق";
    }
    if ($("admin-registration-status")) $("admin-registration-status").textContent = open ? "مفتوح" : "مغلق";
    if ($("toggle-registration")) $("toggle-registration").textContent = open ? "قفل التسجيل" : "فتح التسجيل";
    if (!open) showNotice("التسجيل مغلق حالياً من قِبل المشرف.", "error");
    else if (configured()) showNotice("التسجيل متاح — اختر فريقك وأكمل بياناتك.");
  }

  async function loadData() {
    if (!configured() || !supabase) {
      registrations = [];
      renderRegistrations();
      showNotice("الموقع جاهز للتجربة محلياً. لإظهار التسجيلات للجميع، أكمل إعداد Supabase في config.js.", "");
      return;
    }
    const [regRes, settingsRes] = await Promise.all([
      supabase.from("registrations").select("id,player_name,power_name,team,force,created_at").order("created_at", { ascending: true }),
      supabase.from("settings").select("*").eq("id", 1).maybeSingle()
    ]);
    if (regRes.error) showNotice("تعذر تحميل المسجلين: " + regRes.error.message, "error");
    else registrations = regRes.data || [];
    if (settingsRes.data) settings = { ...settings, ...settingsRes.data };
    renderRegistrations();
    updateEventDisplay();
    updateRegistrationState();
  }

  async function registerPlayer(event) {
    event.preventDefault();
    if (!configured() || !supabase) {
      showNotice("التسجيل المشترك غير مفعّل بعد. اربط Supabase أولاً باتباع ملف README.", "error");
      return;
    }
    if (!settings.registration_open) return showNotice("التسجيل مغلق حالياً.", "error");
    const playerName = $("player-name").value.trim();
    const powerName = $("player-power").value.trim();
    if (!playerName || !powerName || !selectedForce) {
      showNotice("أكمل اسمك وقوتك واختر نوع القوات قبل التسجيل.", "error");
      return;
    }
    const TEAM_LIMIT = 20;
    if (selectedTeam === "A" || selectedTeam === "B") {
      const currentTeamCount = registrations.filter(r => r.team === selectedTeam).length;
      if (currentTeamCount >= TEAM_LIMIT) {
        showNotice(`اكتمل العدد في ${teamNames[selectedTeam]} (الحد الأقصى ${TEAM_LIMIT} لاعبين). يمكنك التسجيل في الاحتياط.`, "error");
        return;
      }
    }
    const button = $("submit-button");
    button.disabled = true; button.textContent = "جارٍ التسجيل...";
    const { error } = await supabase.from("registrations").insert({
      player_name: playerName, power_name: powerName, team: selectedTeam, force: selectedForce
    });
    button.disabled = !settings.registration_open; button.textContent = settings.registration_open ? "سجّلني" : "التسجيل مغلق";
    if (error) {
      const msg = error.code === "23505" ? "هذا الاسم مسجل مسبقاً. استخدم اسماً آخر أو تواصل مع المشرف." : error.message;
      showNotice("لم يتم التسجيل: " + msg, "error");
      return;
    }
    $("registration-form").reset();
    setForce("");
    showNotice("تم تسجيلك بنجاح! بالتوفيق في المعركة.", "success");
    await loadData();
  }

  function subscribeRealtime() {
    if (!supabase || realtimeChannel) return;
    realtimeChannel = supabase.channel("vpv-live-updates")
      .on("postgres_changes", { event: "*", schema: "public", table: "registrations" }, loadData)
      .on("postgres_changes", { event: "*", schema: "public", table: "settings" }, loadData)
      .on("postgres_changes", { event: "*", schema: "public", table: "season7_leaderboard" }, loadLeaderboard)
      .on("postgres_changes", { event: "*", schema: "public", table: "desert_plan" }, loadDesertPlan)
      .subscribe();
  }

  function openAdmin() {
    $("admin-message").textContent = "";
    $("admin-dialog").showModal();
    updateAdminView();
  }

  function updateAdminView() {
    $("admin-login-view").hidden = adminSession;
    $("admin-controls-view").hidden = !adminSession;
    if (adminSession) {
      $("admin-event-date").value = settings.battle_date ? formatDate(settings.battle_date) : formatDate(settings.event_at);
      $("admin-start-time").value = getStartTimeValue();
      $("admin-end-time").value = getEndTimeValue();
    }
    renderAdminLeaderboard();
  }

  async function adminLogin() {
    if (!configured() || !supabase) {
      $("admin-message").textContent = "أكمل إعداد Supabase أولاً.";
      return;
    }
    const email = $("admin-email").value.trim();
    const password = $("admin-password").value;
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) { $("admin-message").textContent = "تعذر الدخول: " + error.message; return; }
    adminSession = true;
    updateAdminView();
    renderRegistrations();
    initTrainAdminForm();
    initDesertAdminForm();
    $("admin-message").textContent = "تم تسجيل الدخول.";
  }

  async function toggleRegistration() {
    const next = !settings.registration_open;
    const { error } = await supabase.from("settings").update({ registration_open: next }).eq("id", 1);
    if (error) { $("admin-message").textContent = "تعذر تحديث الحالة: " + error.message; return; }
    settings.registration_open = next;
    updateRegistrationState();
    $("admin-message").textContent = next ? "تم فتح التسجيل." : "تم قفل التسجيل.";
  }

  async function saveEvent() {
    const date = $("admin-event-date").value;
    const start = $("admin-start-time").value;
    const end = $("admin-end-time").value;
    if (!date || !start || !end) { $("admin-message").textContent = "أدخل التاريخ ووقتي البداية والنهاية."; return; }
    const eventAt = new Date(`${date}T${start}:00+03:00`).toISOString();
    const eventEnd = new Date(`${date}T${end}:00+03:00`).toISOString();
    if (new Date(eventEnd) <= new Date(eventAt)) { $("admin-message").textContent = "وقت النهاية يجب أن يكون بعد البداية."; return; }
    const battleTime = `${start} – ${end}`;
    const payload = { battle_date: date, battle_time: battleTime };
    const { error } = await supabase.from("settings").update(payload).eq("id", 1);
    if (error) { $("admin-message").textContent = "تعذر حفظ الموعد: " + error.message; return; }
    settings.battle_date = date;
    settings.battle_time = battleTime;
    settings.event_at = eventAt;
    settings.event_end = eventEnd;
    updateEventDisplay();
    $("admin-message").textContent = "تم حفظ الموعد.";
  }

  async function adminLogout() {
    if (supabase) await supabase.auth.signOut();
    adminSession = false;
    updateAdminView();
    renderRegistrations();
    const form = $("train-edit-form");
    if (form) form.hidden = true;
    const desertForm = $("desert-edit-form");
    if (desertForm) desertForm.hidden = true;
    $("admin-message").textContent = "تم تسجيل الخروج.";
  }

  window.deletePlayer = async function deletePlayer(id) {
    if (!adminSession || !id || !supabase) return;
    const { error } = await supabase
      .from("registrations")
      .delete()
      .eq("id", id);

    if (error) {
      alert("تعذر حذف اللاعب: " + error.message);
      return;
    }

    registrations = registrations.filter(r => String(r.id) !== String(id));
    renderRegistrations();
  };

  async function resetRegistrations() {
    if (!adminSession || !supabase) {
      $("admin-message").textContent = "سجّل الدخول كمشرف أولاً.";
      return;
    }

    const firstConfirm = confirm(
      "هل أنت متأكد من تصفير قائمة المسجلين بالكامل بعد انتهاء المعركة؟"
    );
    if (!firstConfirm) return;

    const code = prompt('اكتب كلمة "تصفير" لتأكيد حذف جميع المسجلين:');
    if (code !== "تصفير") {
      $("admin-message").textContent = "تم إلغاء التصفير.";
      return;
    }

    const btn = $("reset-registrations-btn");
    if (btn) btn.disabled = true;

    const { error } = await supabase
      .from("registrations")
      .delete()
      .not("id", "is", null);

    if (btn) btn.disabled = false;

    if (error) {
      $("admin-message").textContent = "تعذر تصفير القائمة: " + error.message;
      return;
    }

    registrations = [];
    renderRegistrations();
    $("admin-message").textContent = "تم تصفير قائمة المسجلين بنجاح.";
  }

  // --- جدول قطار التحالف (train_schedule) ---
  function syncTrainEditInputs() {
    const trainNo = Number($("train-edit-no")?.value || currentTrainNo);
    const dayOrder = Number($("train-edit-day")?.value || 1);
    const row = trainRowsCache.find(
      (r) => Number(r.train_no) === trainNo && Number(r.day_order) === dayOrder
    );

    const conductorInput = $("train-edit-conductor");
    const guardianInput = $("train-edit-guardian");
    if (conductorInput) conductorInput.value = row?.conductor || "";
    if (guardianInput) guardianInput.value = row?.guardian || "";
  }

  async function loadTrainSchedule(trainNo = currentTrainNo) {
    currentTrainNo = trainNo;
    const tbody = $("train-schedule-body");
    if (!tbody) return;

    try {
      const client = supabase || (configured() && window.supabase
        ? window.supabase.createClient(window.VPV_CONFIG.SUPABASE_URL, window.VPV_CONFIG.SUPABASE_ANON_KEY)
        : null);

      if (!client) {
        tbody.innerHTML = `<tr><td colspan="4">تعذر تهيئة الاتصال بقاعدة البيانات</td></tr>`;
        return;
      }

      const { data, error } = await client
        .from("train_schedule")
        .select("train_no, day_order, day_name, conductor, guardian")
        .eq("train_no", trainNo)
        .order("day_order", { ascending: true });

      if (error) {
        tbody.innerHTML = `<tr><td colspan="4">خطأ في التحميل: ${escapeHtml(error.message)}</td></tr>`;
        return;
      }

      if (!data || !data.length) {
        tbody.innerHTML = `<tr><td colspan="4">لا توجد بيانات لهذا القطار</td></tr>`;
        return;
      }

      trainRowsCache = [
        ...trainRowsCache.filter((r) => Number(r.train_no) !== Number(trainNo)),
        ...data,
      ];

      tbody.innerHTML = data
        .map(
          (row) => `
            <tr>
              <td>${row.day_order}</td>
              <td>${escapeHtml(row.day_name)}</td>
              <td>${escapeHtml(row.conductor || "—")}</td>
              <td>${escapeHtml(row.guardian || "—")}</td>
            </tr>
          `
        )
        .join("");

      syncTrainEditInputs();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4">خطأ غير متوقع: ${escapeHtml(err?.message || String(err))}</td></tr>`;
    }
  }

  function bindTrainRealtime() {
    if (trainRealtimeBound || !configured() || !supabase?.channel) return;
    trainRealtimeBound = true;
    supabase
      .channel("train-schedule-changes")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "train_schedule" },
        () => loadTrainSchedule(currentTrainNo)
      )
      .subscribe();
  }

  async function initTrainAdminForm() {
    const form = $("train-edit-form");
    if (!form || !supabase?.auth) return;

    const { data } = await supabase.auth.getSession();
    if (!data?.session && !adminSession) {
      form.hidden = true;
      return;
    }

    form.hidden = false;
    syncTrainEditInputs();

    if (!form.dataset.bound) {
      form.dataset.bound = "1";
      $("train-edit-no")?.addEventListener("change", async (e) => {
        await loadTrainSchedule(Number(e.target.value));
      });
      $("train-edit-day")?.addEventListener("change", syncTrainEditInputs);

      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const statusEl = $("train-edit-status");
        const trainNo = Number($("train-edit-no").value);
        const dayOrder = Number($("train-edit-day").value);
        const conductor = $("train-edit-conductor").value.trim();
        const guardian = $("train-edit-guardian").value.trim();

        const { error } = await supabase
          .from("train_schedule")
          .update({ conductor, guardian, updated_at: new Date().toISOString() })
          .eq("train_no", trainNo)
          .eq("day_order", dayOrder);

        if (statusEl) {
          statusEl.textContent = error ? `خطأ: ${error.message}` : "تم حفظ التعديل بنجاح.";
        }

        if (!error) {
          await loadTrainSchedule(trainNo);
        }
      });
    }
  }

// --- خطة الصحراء (desert_plan) ---
function formatAssigneesList(text) {
  return String(text || "")
    .split(/[,،\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n");
}

async function loadDesertPlan() {
  if (!supabase) return;
  const { data, error } = await supabase
    .from("desert_plan")
    .select("slot_key, assignees, attack_time");
  if (error) return;

  const map = new Map((data || []).map((r) => [r.slot_key, r]));
  document.querySelectorAll(".building-slot").forEach((btn) => {
    const key = btn.dataset.slot;
    const row = map.get(key);
    const el = document.getElementById(`slot-${key}`);
    if (el) {
      const formatted = formatAssigneesList(row?.assignees || "");
      el.textContent = formatted || "—";
      el.dataset.raw = row?.assignees || "";
    }
    if (key === "nuclear_well") {
      const timeEl = document.getElementById("slot-time-nuclear_well");
      if (timeEl) {
        const t = (row?.attack_time || "").trim();
        timeEl.textContent = t ? `🕒 ${t}` : "";
        timeEl.dataset.raw = t;
      }
    }
  });
}

function initDesertAdminForm() {
  const form = document.getElementById("desert-edit-form");
  if (!form || !supabase) return;
  form.hidden = !adminSession;
  if (!adminSession || form.dataset.bound) return;
  form.dataset.bound = "1";

  const select = document.getElementById("desert-slot-select");
  const input = document.getElementById("desert-assignees-input");
  const timeInput = document.getElementById("desert-attack-time");
  const clearBtn = document.getElementById("desert-clear-btn");
  const statusEl = document.getElementById("desert-edit-status");

  const syncSlotInputs = (key) => {
    const el = document.getElementById(`slot-${key}`);
    if (input) input.value = el?.dataset.raw || "";
    if (timeInput) {
      const isNuclear = key === "nuclear_well";
      timeInput.hidden = !isNuclear;
      const timeEl = document.getElementById("slot-time-nuclear_well");
      timeInput.value = isNuclear ? (timeEl?.dataset.raw || "") : "";
    }
  };

  select?.addEventListener("change", () => syncSlotInputs(select.value));

  document.querySelectorAll(".building-slot").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!adminSession) return;
      const key = btn.dataset.slot;
      if (select) select.value = key;
      syncSlotInputs(key);
    });
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const slot_key = select.value;
    const assignees = input.value.trim();
    const attack_time = slot_key === "nuclear_well" ? (timeInput?.value.trim() || "") : "";
    const { error } = await supabase
      .from("desert_plan")
      .upsert({ slot_key, assignees, attack_time, updated_at: new Date().toISOString() });
    if (statusEl) statusEl.textContent = error ? `خطأ: ${error.message}` : "تم الحفظ.";
    if (!error) await loadDesertPlan();
  });

  clearBtn?.addEventListener("click", async () => {
    if (!adminSession) return;
    const slot_key = select.value;
    const { error } = await supabase
      .from("desert_plan")
      .upsert({ slot_key, assignees: "", attack_time: "", updated_at: new Date().toISOString() });
    if (statusEl) statusEl.textContent = error ? `خطأ: ${error.message}` : "تم مسح المبنى.";
    if (!error) {
      syncSlotInputs(slot_key);
      await loadDesertPlan();
    }
  });

  if (select) syncSlotInputs(select.value);
}

  function initDesertAdminForm() {
    const form = document.getElementById("desert-edit-form");
    if (!form || !supabase) return;
    form.hidden = !adminSession;
    if (!adminSession || form.dataset.bound) return;
    form.dataset.bound = "1";

    const select = document.getElementById("desert-slot-select");
    const input = document.getElementById("desert-assignees-input");
    const timeInput = document.getElementById("desert-attack-time");
    const clearBtn = document.getElementById("desert-clear-btn");
    const statusEl = document.getElementById("desert-edit-status");

    const syncSlotInputs = (key) => {
      const el = document.getElementById(`slot-${key}`);
      if (input) input.value = el?.dataset.raw || "";
      if (timeInput) {
        const isNuclear = key === "nuclear_well";
        timeInput.hidden = !isNuclear;
        const timeEl = document.getElementById("slot-time-nuclear_well");
        timeInput.value = isNuclear ? (timeEl?.dataset.raw || "") : "";
      }
    };

    select?.addEventListener("change", () => syncSlotInputs(select.value));

    document.querySelectorAll(".building-slot").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!adminSession) return;
        const key = btn.dataset.slot;
        if (select) select.value = key;
        syncSlotInputs(key);
      });
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const slot_key = select.value;
      const assignees = input.value.trim();
      const attack_time = slot_key === "nuclear_well" ? (timeInput?.value.trim() || "") : "";
      const { error } = await supabase
        .from("desert_plan")
        .upsert({ slot_key, assignees, attack_time, updated_at: new Date().toISOString() });
      if (statusEl) statusEl.textContent = error ? `خطأ: ${error.message}` : "تم الحفظ.";
      if (!error) await loadDesertPlan();
    });

    clearBtn?.addEventListener("click", async () => {
      if (!adminSession) return;
      const slot_key = select.value;
      const { error } = await supabase
        .from("desert_plan")
        .upsert({ slot_key, assignees: "", attack_time: "", updated_at: new Date().toISOString() });
      if (statusEl) statusEl.textContent = error ? `خطأ: ${error.message}` : "تم مسح المبنى.";
      if (!error) {
        syncSlotInputs(slot_key);
        await loadDesertPlan();
      }
    });

    if (select) syncSlotInputs(select.value);
  }

  function initDesertAdminForm() {
    const form = document.getElementById("desert-edit-form");
    if (!form || !supabase) return;
    form.hidden = !adminSession;
    if (!adminSession || form.dataset.bound) return;
    form.dataset.bound = "1";

    document.querySelectorAll(".building-slot").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!adminSession) return;
        const key = btn.dataset.slot;
        const select = document.getElementById("desert-slot-select");
        const input = document.getElementById("desert-assignees-input");
        const current = document.getElementById(`slot-${key}`)?.textContent || "";
        if (select) select.value = key;
        if (input) input.value = current === "—" ? "" : current;
      });
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const slot_key = document.getElementById("desert-slot-select").value;
      const assignees = document.getElementById("desert-assignees-input").value.trim();
      const statusEl = document.getElementById("desert-edit-status");
      const { error } = await supabase
        .from("desert_plan")
        .upsert({ slot_key, assignees, updated_at: new Date().toISOString() });
      if (statusEl) statusEl.textContent = error ? `خطأ: ${error.message}` : "تم الحفظ.";
      if (!error) await loadDesertPlan();
    });
  }

  $("copyRosterBtn")?.addEventListener("click", copyRoster);
  $("reset-registrations-btn")?.addEventListener("click", resetRegistrations);
  document.querySelectorAll(".team-option").forEach(btn => btn.addEventListener("click", () => setTeam(btn.dataset.team)));
  document.querySelectorAll(".force-option").forEach(btn => btn.addEventListener("click", () => setForce(btn.dataset.force)));
  $("registration-form")?.addEventListener("submit", registerPlayer);
  $("admin-open")?.addEventListener("click", openAdmin);
  $("admin-login")?.addEventListener("click", adminLogin);
  $("toggle-registration")?.addEventListener("click", toggleRegistration);
  $("save-event")?.addEventListener("click", saveEvent);
  $("admin-logout")?.addEventListener("click", adminLogout);

  $("lb-admin-add")?.addEventListener("click", addLeaderboardPlayer);
  $("lbSearch")?.addEventListener("input", renderLeaderboard);
  $("lbToggleMore")?.addEventListener("click", () => {
    lbShowAll = !lbShowAll;
    renderLeaderboard();
  });

  document.querySelectorAll(".train-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".train-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const trainNo = Number(btn.dataset.train);
      const editTrainSelect = $("train-edit-no");
      if (editTrainSelect) editTrainSelect.value = String(trainNo);
      loadTrainSchedule(trainNo);
    });
  });

  if (configured() && window.supabase) {
    supabase = window.supabase.createClient(window.VPV_CONFIG.SUPABASE_URL, window.VPV_CONFIG.SUPABASE_ANON_KEY);
    supabase.auth.getSession().then(({ data }) => {
      adminSession = !!data.session;
      renderRegistrations();
      renderAdminLeaderboard();
      initTrainAdminForm();
      initDesertAdminForm();
    });
    loadData();
    loadLeaderboard();
    loadTrainSchedule(currentTrainNo);
    loadDesertPlan();
    bindTrainRealtime();
    subscribeRealtime();
  } else {
    updateEventDisplay();
    renderRegistrations();
    renderLeaderboard();
    showNotice("نسخة معاينة: أكمل ربط Supabase لتفعيل التسجيل المشترك ولوحة المشرف.");
  }

  setInterval(updateCountdown, 1000);
})();
