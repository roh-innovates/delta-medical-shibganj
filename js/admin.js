/* =====================================================================
 * Delta Medical Center — Reception & Admin CRUD Dashboard (admin.js)
 * - Supabase Auth Gate: getSession, onAuthStateChange, signInWithPassword, signOut
 * - CRUD operations on `appointments` table:
 *   id, patient_name, patient_phone, doctor_name, department,
 *   appointment_date, status, notes, created_at
 * ===================================================================== */
(function () {
  "use strict";

  var STATUSES = ["Pending", "Confirmed", "Completed", "Cancelled"];
  var BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

  var EXTRA_DEPARTMENTS = [
    { label: "Mother & Child Care (মা ও শিশু বিভাগ)", doctor: "Duty Doctor", dept: "Mother & Child Care" },
    { label: "Gynecology & Obstetrics (গাইনি ও প্রসূতি)", doctor: "Duty Doctor", dept: "Gynecology & Obstetrics" },
    { label: "Pediatrics (শিশু রোগ)", doctor: "Duty Doctor", dept: "Pediatrics" },
    { label: "4D Ultrasonography (৪ডি আল্ট্রাসনোগ্রাফি)", doctor: "Diagnostic Unit", dept: "4D Ultrasonography" },
    { label: "Digital X-Ray (ডিজিটাল এক্স-রে)", doctor: "Diagnostic Unit", dept: "Digital X-Ray" },
    { label: "Pathology Lab (প্যাথলজি ল্যাব)", doctor: "Diagnostic Unit", dept: "Pathology Lab" },
    { label: "24/7 Emergency (জরুরি বিভাগ)", doctor: "Duty Doctor", dept: "24/7 Emergency" }
  ];

  var AUTO_COMPLETE_KEY = "dmc-admin-auto-complete";
  var SOUND_ALERT_KEY = "dmc-admin-sound-alert";
  var DOCTOR_PHOTOS_BUCKET =
    (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.doctorPhotosBucket) || "doctor-photos";
  var DOCTOR_PHOTO_MAX_DIM = 600;
  var DOCTOR_PHOTO_QUALITY = 0.82;
  var DOCTOR_PHOTO_MAX_RAW_BYTES = 15 * 1024 * 1024;
  var RECENT_WINDOW_DAYS = 7;
  var RECENT_ROW_LIMIT = 500;
  var ARCHIVE_ROW_LIMIT = 300;
  var REPORT_PAGE_SIZE = 1000;
  var REPORT_MAX_ROWS = 5000;

  var appointments = [];
  var todayQueueAppointments = [];
  var doctorsList = [];
  var activeTab = "appointments";
  var currentStaffRole = "admin"; // "admin" (Director/Admin) | "reception" (Reception Desk)
  var dataWindow = {
    mode: "recent", // "recent" (Last 7d + Today + Upcoming) | "archive" (server-side date/search query)
    from: "",
    to: "",
    query: "",
    hitLimit: false
  };
  var reportState = {
    preset: "this_month",
    from: "",
    to: "",
    rows: [],
    loaded: false,
    loading: false,
    hitLimit: false
  };
  var reportRequestSeq = 0;
  var realtimeReloadTimer = null;
  var filters = {
    search: "",
    doctor: "All",
    status: "All",
    date: ""
  };
  var docFilters = {
    search: "",
    active: "all"
  };
  var pendingDeleteTarget = null;
  var toastTimer = null;
  var realtimeChannel = null;
  var autoCompleteOnNext = true;
  var soundAlertEnabled = true;
  var alertAudioCtx = null;
  var unseenNewBookings = 0;
  var lastSelfBookingAt = 0;
  var selfCreatedIds = {};

  // Doctor photo upload & client-side WebP compression state
  var pendingDoctorPhotoBlob = null;
  var pendingDoctorPhotoMime = "image/webp";
  var pendingDoctorPhotoExt = "webp";
  var pendingDoctorPhotoPreviewUrl = "";
  var removeDoctorPhotoFlag = false;
  var isCompressingDoctorPhoto = false;

  function isAdminRole() {
    return currentStaffRole === "admin";
  }

  function applyRolePermissionsUI() {
    var admin = isAdminRole();
    var roleBadge = $("sessionRoleBadge");
    if (roleBadge) {
      roleBadge.textContent = admin ? "Director / Admin" : "Reception";
      roleBadge.className = admin
        ? "hidden xl:inline-flex items-center rounded-full bg-teal-50 border border-teal-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-teal-800 shrink-0"
        : "hidden xl:inline-flex items-center rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 shrink-0";
    }

    var repBtn = $("tabReportsBtn");
    if (repBtn) repBtn.classList.toggle("hidden", !admin);

    var addDocBtn = $("addDoctorBtn");
    if (addDocBtn) addDocBtn.classList.toggle("hidden", !admin);

    if (!admin && activeTab === "reports") {
      switchTab("appointments");
    }

    renderTable();
    renderDoctorsTable();
  }

  function loadCurrentStaffRole(userId) {
    if (!window.supabaseClient || !userId) {
      currentStaffRole = "reception";
      applyRolePermissionsUI();
      return;
    }
    window.supabaseClient
      .from("staff_users")
      .select("role, is_active")
      .eq("user_id", userId)
      .maybeSingle()
      .then(function (res) {
        if (res && !res.error && res.data) {
          currentStaffRole = res.data.is_active && res.data.role === "admin" ? "admin" : "reception";
        } else if (res && res.error && /relation .*staff_users.* does not exist/i.test(res.error.message || "")) {
          // Graceful backward compatibility before SQL migration is run
          currentStaffRole = "admin";
        } else {
          currentStaffRole = "reception";
        }
        applyRolePermissionsUI();
      })
      .catch(function () {
        applyRolePermissionsUI();
      });
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toAsciiDigits(val) {
    return String(val || "").replace(/[০-৯]/g, function (d) {
      return String(BN_DIGITS.indexOf(d));
    });
  }

  function normalizePhone(raw) {
    var s = toAsciiDigits(raw).replace(/[\s\-().]/g, "");
    if (s.indexOf("+880") === 0) s = "0" + s.slice(4);
    else if (s.indexOf("880") === 0 && s.length === 13) s = "0" + s.slice(3);
    return s;
  }

  function todayIso() {
    return new Date().toLocaleDateString("en-CA");
  }

  function addDaysIso(baseIso, deltaDays) {
    var parts = String(baseIso || todayIso()).split("-");
    var dt = new Date(+parts[0], +parts[1] - 1, +parts[2] + deltaDays);
    return dt.toLocaleDateString("en-CA");
  }

  function getRecentWindowStartIso() {
    return addDaysIso(todayIso(), -RECENT_WINDOW_DAYS);
  }

  function sanitizePostgrestLike(raw) {
    return String(raw || "")
      .replace(/[,()*%]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function formatSerialCode(serialNo) {
    var n = parseInt(serialNo, 10);
    if (isNaN(n) || n <= 0) return "—";
    return "SL-" + String(n).padStart(2, "0");
  }

  function getRowSerialCode(row, fallbackIdx) {
    var raw = row && row.serial_no != null ? parseInt(row.serial_no, 10) : NaN;
    if (!isNaN(raw) && raw > 0) return formatSerialCode(raw);
    return formatSerialCode((fallbackIdx || 0) + 1);
  }

  function normalizeWaPhone(rawPhone) {
    var digits = toAsciiDigits(rawPhone || "").replace(/\D/g, "");
    if (!digits) return "";
    return digits.startsWith("880")
      ? digits
      : digits.startsWith("0")
        ? "88" + digits
        : "880" + digits;
  }

  function formatDateBadge(isoDate) {
    if (!isoDate) return { label: "—", sub: "", pill: "" };
    var parts = String(isoDate).slice(0, 10).split("-");
    if (parts.length !== 3) return { label: String(isoDate), sub: "", pill: "" };

    var dt = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    var weekday = isNaN(dt.getTime())
      ? ""
      : dt.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });

    var today = todayIso();
    var pill = "";
    if (isoDate === today) {
      pill = '<span class="no-print inline-block rounded-md bg-teal-50 border border-teal-200/80 text-teal-800 text-[10px] font-bold px-1.5 py-0.5 ml-1.5">TODAY</span>';
    } else if (isoDate < today) {
      pill = '<span class="no-print inline-block rounded-md bg-slate-100 text-slate-500 text-[10px] font-semibold px-1.5 py-0.5 ml-1.5">Past</span>';
    }

    return {
      label: isoDate,
      sub: weekday,
      pill: pill
    };
  }

  function formatCreatedAt(ts) {
    if (!ts) return "";
    var dt = new Date(ts);
    if (isNaN(dt.getTime())) return "";
    return dt.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  }

  function findRowById(idStr) {
    return appointments.find(function (r) {
      return String(r.id) === String(idStr);
    });
  }

  function lookupBanglaDoctorName(enOrBnName) {
    if (!enOrBnName) return "";
    var target = String(enOrBnName).trim().toLowerCase();

    if (doctorsList.length) {
      var dbMatch = doctorsList.find(function (d) {
        return (
          (d.name_en && d.name_en.trim().toLowerCase() === target) ||
          (d.name_bn && d.name_bn.trim() === enOrBnName)
        );
      });
      if (dbMatch && dbMatch.name_bn && dbMatch.name_bn !== enOrBnName) {
        return dbMatch.name_bn;
      }
    }

    if (Array.isArray(window.DOCTORS)) {
      var match = window.DOCTORS.find(function (d) {
        return (
          (d.name.en && d.name.en.toLowerCase() === target) ||
          (d.name.bn && d.name.bn === enOrBnName)
        );
      });
      if (match && match.name.bn && match.name.bn !== enOrBnName) {
        return match.name.bn;
      }
    }
    return "";
  }

  function buildPatientWhatsAppLink(row, serialCode) {
    var waPhone = normalizeWaPhone(row.patient_phone);
    if (!waPhone || waPhone.length < 11) return "";
    var sl = serialCode || getRowSerialCode(row, 0);
    var bnDoc = lookupBanglaDoctorName(row.doctor_name);
    var docDisplay = bnDoc ? bnDoc + " (" + row.doctor_name + ")" : (row.doctor_name || "Duty Doctor");
    var msg =
      "আসসালামু আলাইকুম " + (row.patient_name || "সম্মানিত রোগী") + ",\n" +
      "ডেলটা মেডিকেল সেন্টার এন্ড মা ও শিশু হাসপাতাল (শিবগঞ্জ) থেকে আপনার ডিজিটাল সিরিয়াল নিশ্চিত করা হয়েছে:\n\n" +
      "• সিরিয়াল নম্বর: " + sl + "\n" +
      "• রোগীর নাম: " + (row.patient_name || "") + "\n" +
      "• ডাক্তার: " + docDisplay + "\n" +
      (row.department ? "• বিভাগ: " + row.department + "\n" : "") +
      "• তারিখ: " + (row.appointment_date || "") + "\n" +
      (row.notes ? "• নোট: " + row.notes + "\n" : "") +
      "\nচেম্বারে আসার সময় এই মেসেজটি রিসেপশনে দেখাবেন। প্রয়োজনে কল করুন: ০১৭২৪-৩৬৩৮৩৮। ধন্যবাদ।";
    return "https://wa.me/" + waPhone + "?text=" + encodeURIComponent(msg);
  }

  /* ------------ Toast, Sound Alert & New Booking Badge Helpers ------------ */
  function showToast(msg, variantOrError, durationMs) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    var colorCls = "bg-slate-900 text-white border-slate-700";
    if (variantOrError === true || variantOrError === "error") {
      colorCls = "bg-rose-700 text-white border-rose-500";
    } else if (variantOrError === "success" || variantOrError === "incoming") {
      colorCls = "bg-teal-800 text-white border-teal-600";
    }
    el.className =
      "fixed bottom-4 left-3 right-3 sm:left-auto sm:right-5 z-50 sm:max-w-sm rounded-2xl px-4 py-3 text-sm font-semibold shadow-xl border " +
      colorCls;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add("hidden");
    }, durationMs || 3400);
  }

  function ensureAlertAudioContext() {
    if (alertAudioCtx) return alertAudioCtx;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      alertAudioCtx = new Ctx();
    } catch (e) {
      alertAudioCtx = null;
    }
    return alertAudioCtx;
  }

  function unlockAlertAudio(playTest) {
    var ctx = ensureAlertAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      ctx.resume()
        .then(function () {
          if (playTest && soundAlertEnabled) playNewBookingChime();
        })
        .catch(function () { /* ignore */ });
    } else if (playTest && soundAlertEnabled) {
      playNewBookingChime();
    }
  }

  function playNewBookingChime() {
    if (!soundAlertEnabled) return;
    var ctx = ensureAlertAudioContext();
    if (!ctx || ctx.state === "suspended") return;
    try {
      var now = ctx.currentTime + 0.02;
      // Pleasant 2-note reception ding-dong: A5 -> D6
      var notes = [
        { freq: 880.0,   start: 0.0,  dur: 0.34, vol: 0.14 },
        { freq: 1174.66, start: 0.15, dur: 0.52, vol: 0.16 }
      ];
      notes.forEach(function (n) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.0001, now + n.start);
        gain.gain.linearRampToValueAtTime(n.vol, now + n.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.04);
      });
    } catch (e) {
      /* ignore audio playback errors */
    }
  }

  function updateSoundAlertUI() {
    var btn = $("soundAlertToggleBtn");
    var icon = $("soundAlertIcon");
    var label = $("soundAlertLabel");
    if (!btn) return;
    if (soundAlertEnabled) {
      btn.className =
        "inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 font-semibold text-xs px-2.5 py-2 sm:py-2.5 transition whitespace-nowrap cursor-pointer";
      if (icon) icon.innerHTML = '<use href="#i-bell"/>';
      if (label) label.textContent = "Alert On";
    } else {
      btn.className =
        "inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-500 font-semibold text-xs px-2.5 py-2 sm:py-2.5 transition whitespace-nowrap cursor-pointer";
      if (icon) icon.innerHTML = '<use href="#i-bell-off"/>';
      if (label) label.textContent = "Muted";
    }
  }

  function updateNewBookingBadgeUI() {
    var badge = $("newBookingBadge");
    if (!badge) return;
    if (unseenNewBookings > 0) {
      badge.textContent = "+" + unseenNewBookings + " New";
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }

  function clearNewBookingAlerts() {
    unseenNewBookings = 0;
    updateNewBookingBadgeUI();
    var banner = $("incomingBookingBanner");
    if (banner) banner.classList.add("hidden");
  }

  function isSelfCreatedAppointment(row) {
    if (row && row.id != null && selfCreatedIds[String(row.id)]) {
      delete selfCreatedIds[String(row.id)];
      return true;
    }
    if (Date.now() - lastSelfBookingAt < 3500) {
      return true;
    }
    return false;
  }

  function handleIncomingRealtimeBooking(newRow) {
    if (isSelfCreatedAppointment(newRow)) return;

    unseenNewBookings += 1;
    updateNewBookingBadgeUI();
    playNewBookingChime();

    var slCode = newRow && newRow.serial_no ? formatSerialCode(newRow.serial_no) : "";
    var pName = (newRow && newRow.patient_name) || "নতুন রোগী";
    var docName = (newRow && newRow.doctor_name) || "";
    var apptDate = (newRow && newRow.appointment_date) || "";

    var summaryParts = [];
    if (slCode) summaryParts.push(slCode);
    summaryParts.push(pName);
    if (docName) summaryParts.push(docName);
    if (apptDate) summaryParts.push(apptDate);

    var banner = $("incomingBookingBanner");
    var titleEl = $("incomingBookingTitle");
    var metaEl = $("incomingBookingMeta");
    if (banner && titleEl && metaEl) {
      titleEl.textContent =
        unseenNewBookings > 1
          ? unseenNewBookings + "টি নতুন অনলাইন সিরিয়াল এসেছে!"
          : "নতুন অনলাইন সিরিয়াল এসেছে!" + (slCode ? " (" + slCode + ")" : "");
      metaEl.textContent = summaryParts.join(" · ");
      banner.classList.remove("hidden");
    }

    showToast(
      "নতুন সিরিয়াল: " + (slCode ? slCode + " — " : "") + pName + (docName ? " (" + docName + ")" : ""),
      "incoming",
      5500
    );
  }

  function setDbError(message) {
    var banner = $("dbErrorBanner");
    if (!banner) return;
    if (!message) {
      banner.textContent = "";
      banner.classList.add("hidden");
    } else {
      banner.innerHTML =
        '<strong class="font-bold">Database Error:</strong> ' + escapeHtml(message);
      banner.classList.remove("hidden");
    }
  }

  /* ------------ Populate Modal Presets & Datalists ------------ */
  function getEffectiveDoctorPresets() {
    var specs = window.SPECIALTIES || {};
    if (doctorsList.length) {
      return doctorsList.map(function (d) {
        return {
          en: d.name_en || d.name_bn || "",
          bn: d.name_bn || d.name_en || "",
          dept: d.specialty_en || d.specialty_bn || "Outpatient",
          active: d.is_active !== false
        };
      });
    }
    return (window.DOCTORS || []).map(function (doc) {
      var firstSpec = (doc.specialties && doc.specialties[0]) || "medicine";
      var deptEn = specs[firstSpec] ? specs[firstSpec].en : "Outpatient";
      return {
        en: doc.name.en,
        bn: doc.name.bn,
        dept: deptEn,
        active: true
      };
    });
  }

  function populateModalPresets() {
    var docs = getEffectiveDoctorPresets();
    var specs = window.SPECIALTIES || {};
    var presetSelect = $("mQuickPreset");
    var docDatalist = $("doctorsDatalist");
    var deptDatalist = $("departmentsDatalist");
    var specBnDatalist = $("specBnDatalist");
    var specEnDatalist = $("specEnDatalist");

    if (presetSelect) {
      var html = '<option value="">— Select to auto-fill Doctor & Department —</option>';
      if (docs.length) {
        html += '<optgroup label="Specialist Doctors">';
        docs.forEach(function (doc) {
          var val = JSON.stringify({ doctor: doc.en, dept: doc.dept });
          var statusTag = doc.active ? "" : " [Off-Duty]";
          html +=
            '<option value="' + escapeHtml(val) + '">' +
            escapeHtml(doc.en + (doc.bn && doc.bn !== doc.en ? " (" + doc.bn + ")" : "") + " — " + doc.dept + statusTag) +
            "</option>";
        });
        html += "</optgroup>";
      }
      html += '<optgroup label="Departments & Diagnostic Services">';
      EXTRA_DEPARTMENTS.forEach(function (item) {
        var val = JSON.stringify({ doctor: item.doctor, dept: item.dept });
        html += '<option value="' + escapeHtml(val) + '">' + escapeHtml(item.label) + "</option>";
      });
      html += "</optgroup>";
      presetSelect.innerHTML = html;
    }

    if (docDatalist) {
      var docNames = docs.map(function (d) { return d.en; }).concat(["Duty Doctor", "Diagnostic Unit"]);
      docDatalist.innerHTML = docNames.map(function (n) {
        return '<option value="' + escapeHtml(n) + '"></option>';
      }).join("");
    }

    if (deptDatalist) {
      var deptSet = [];
      docs.forEach(function (d) {
        if (d.dept && deptSet.indexOf(d.dept) === -1) deptSet.push(d.dept);
      });
      Object.keys(specs).forEach(function (k) {
        if (deptSet.indexOf(specs[k].en) === -1) deptSet.push(specs[k].en);
      });
      EXTRA_DEPARTMENTS.forEach(function (d) {
        if (deptSet.indexOf(d.dept) === -1) deptSet.push(d.dept);
      });
      deptDatalist.innerHTML = deptSet.map(function (n) {
        return '<option value="' + escapeHtml(n) + '"></option>';
      }).join("");
    }

    if (specBnDatalist) {
      var bnSet = [];
      Object.keys(specs).forEach(function (k) {
        if (specs[k].bn && bnSet.indexOf(specs[k].bn) === -1) bnSet.push(specs[k].bn);
      });
      doctorsList.forEach(function (d) {
        if (d.specialty_bn && bnSet.indexOf(d.specialty_bn) === -1) bnSet.push(d.specialty_bn);
      });
      specBnDatalist.innerHTML = bnSet.map(function (n) {
        return '<option value="' + escapeHtml(n) + '"></option>';
      }).join("");
    }

    if (specEnDatalist) {
      var enSet = [];
      Object.keys(specs).forEach(function (k) {
        if (specs[k].en && enSet.indexOf(specs[k].en) === -1) enSet.push(specs[k].en);
      });
      doctorsList.forEach(function (d) {
        if (d.specialty_en && enSet.indexOf(d.specialty_en) === -1) enSet.push(d.specialty_en);
      });
      specEnDatalist.innerHTML = enSet.map(function (n) {
        return '<option value="' + escapeHtml(n) + '"></option>';
      }).join("");
    }
  }

  /* ------------ Summary Counters & Filtering ------------ */
  function updateCounters() {
    var today = todayIso();
    var total = appointments.length;
    var todayCount = 0;
    var pendingCount = 0;
    var confirmedCount = 0;

    appointments.forEach(function (r) {
      if (r.status === "Pending") pendingCount++;
      if (r.status === "Confirmed") confirmedCount++;
    });

    // Always count today's bookings from the dedicated today cache so Archive browsing stays accurate
    var todaySource = dataWindow.mode === "recent" ? appointments : todayQueueAppointments;
    todaySource.forEach(function (r) {
      if (String(r.appointment_date || "").slice(0, 10) === today) todayCount++;
    });

    $("countTotal").textContent = String(total);
    $("countToday").textContent = String(todayCount);
    $("countPending").textContent = String(pendingCount);
    $("countConfirmed").textContent = String(confirmedCount);

    var totalLbl = $("totalWindowLabel");
    if (totalLbl) {
      totalLbl.textContent =
        dataWindow.mode === "archive"
          ? "Archive results" + (dataWindow.hitLimit ? " (first " + ARCHIVE_ROW_LIMIT + ")" : "")
          : "Last " + RECENT_WINDOW_DAYS + " days + upcoming";
    }

    var tabApptBadge = $("tabAppointmentsCount");
    if (tabApptBadge) tabApptBadge.textContent = String(total);

    var todayLbl = $("todayDateLabel");
    if (todayLbl) todayLbl.textContent = "Date: " + today;
  }

  function populateDoctorFilter() {
    var docSelect = $("filterDoctor");
    if (!docSelect) return;
    var prev = filters.doctor || "All";
    var names = [];

    getEffectiveDoctorPresets().forEach(function (d) {
      if (d.en && names.indexOf(d.en) === -1) {
        names.push(d.en);
      }
    });
    ["Duty Doctor", "Diagnostic Unit"].forEach(function (n) {
      if (names.indexOf(n) === -1) names.push(n);
    });
    appointments.forEach(function (r) {
      var dn = (r.doctor_name || "").trim();
      if (dn && names.indexOf(dn) === -1) names.push(dn);
    });

    var html = '<option value="All">Doctor: All</option>';
    names.forEach(function (name) {
      var bn = lookupBanglaDoctorName(name);
      var label = bn ? name + " (" + bn + ")" : name;
      var sel = name === prev ? " selected" : "";
      html += '<option value="' + escapeHtml(name) + '"' + sel + ">" + escapeHtml(label) + "</option>";
    });
    docSelect.innerHTML = html;
  }

  function getFilteredAppointments() {
    var qRaw = filters.search.trim().toLowerCase();
    var qDigits = toAsciiDigits(qRaw);

    return appointments.filter(function (row) {
      if (filters.doctor !== "All" && (row.doctor_name || "") !== filters.doctor) {
        return false;
      }
      if (filters.status !== "All" && row.status !== filters.status) {
        return false;
      }
      if (filters.date && row.appointment_date !== filters.date) {
        return false;
      }
      if (qRaw) {
        var pName = String(row.patient_name || "").toLowerCase();
        var pPhone = toAsciiDigits(String(row.patient_phone || "")).toLowerCase();
        var docName = String(row.doctor_name || "").toLowerCase();
        var matchName = pName.indexOf(qRaw) !== -1;
        var matchPhone = pPhone.indexOf(qDigits) !== -1;
        var matchDoc = docName.indexOf(qRaw) !== -1;
        if (!matchName && !matchPhone && !matchDoc) return false;
      }
      return true;
    });
  }

  function syncClearButtonVisibility() {
    var hasFilter =
      filters.search.trim() !== "" ||
      filters.doctor !== "All" ||
      filters.status !== "All" ||
      filters.date !== "" ||
      dataWindow.mode === "archive";
    var clearBtn = $("clearFiltersBtn");
    if (clearBtn) clearBtn.classList.toggle("hidden", !hasFilter);
  }

  function updatePrintHeaderMeta(list) {
    var metaEl = $("printMetaLine");
    if (!metaEl) return;
    var parts = [];
    var dateSummary = filters.date;
    if (!dateSummary) {
      if (dataWindow.mode === "archive") {
        if (dataWindow.from && dataWindow.to) dateSummary = dataWindow.from + " → " + dataWindow.to;
        else if (dataWindow.from) dateSummary = "From " + dataWindow.from;
        else if (dataWindow.to) dateSummary = "Up to " + dataWindow.to;
        else dateSummary = "আর্কাইভ / Archive";
      } else {
        dateSummary = "গত ৭ দিন ও আসন্ন (Last 7d + Upcoming)";
      }
    }
    parts.push("তারিখ (Date): " + dateSummary);
    if (filters.doctor !== "All") {
      var bnDoc = lookupBanglaDoctorName(filters.doctor);
      parts.push("ডাক্তার: " + (bnDoc ? bnDoc + " (" + filters.doctor + ")" : filters.doctor));
    }
    if (filters.status !== "All") {
      parts.push("স্ট্যাটাস: " + filters.status);
    }
    parts.push("মোট রোগী (Total): " + list.length);
    parts.push("প্রিন্ট সময়: " + new Date().toLocaleString("en-GB"));
    metaEl.textContent = parts.join("  |  ");
  }

  function renderTable() {
    var tbody = $("appointmentsTbody");
    var cardsWrap = $("appointmentsCards");
    var empty = $("emptyState");
    var meta = $("resultsMeta");
    if (!tbody && !cardsWrap) return;

    syncClearButtonVisibility();
    var list = getFilteredAppointments();
    updatePrintHeaderMeta(list);

    if (meta) {
      var scopeNoun = dataWindow.mode === "archive" ? "archived" : "recent";
      var limitNote = dataWindow.hitLimit
        ? " (capped at " + (dataWindow.mode === "archive" ? ARCHIVE_ROW_LIMIT : RECENT_ROW_LIMIT) + " — narrow dates/search for older)"
        : "";
      meta.textContent =
        "Showing " + list.length + " of " + appointments.length + " " + scopeNoun +
        " appointment" + (appointments.length === 1 ? "" : "s") + limitNote;
    }

    if (!list.length) {
      if (tbody) tbody.innerHTML = "";
      if (cardsWrap) cardsWrap.innerHTML = "";
      if (empty) empty.classList.remove("hidden");
      return;
    }

    if (empty) empty.classList.add("hidden");

    if (tbody) {
      tbody.innerHTML = list.map(function (row, idx) {
        var serialCode = getRowSerialCode(row, idx);
        var dateInfo = formatDateBadge(row.appointment_date);
        var createdStr = formatCreatedAt(row.created_at);
        var bnSub = lookupBanglaDoctorName(row.doctor_name);
        var waLink = buildPatientWhatsAppLink(row, serialCode);
        var currentStatus = STATUSES.indexOf(row.status) !== -1 ? row.status : "Pending";

        var statusOptions = STATUSES.map(function (st) {
          var sel = st === currentStatus ? " selected" : "";
          return '<option value="' + st + '"' + sel + ">" + st + "</option>";
        }).join("");

        return (
          '<tr class="hover:bg-slate-50/70 transition align-top">' +
            // 0. Serial No (SL-XX Badge)
            '<td class="py-3.5 px-3 text-center whitespace-nowrap">' +
              '<span class="inline-flex items-center justify-center rounded-lg bg-teal-50 border border-teal-200 px-2.5 py-1 text-xs font-bold text-teal-900 tabular-nums whitespace-nowrap">' +
                escapeHtml(serialCode) +
              "</span>" +
            "</td>" +

            // 1. Patient & Phone
            '<td class="py-3.5 px-4">' +
              '<p class="font-bold text-slate-900 leading-snug">' + escapeHtml(row.patient_name || "—") + "</p>" +
              '<div class="mt-1 flex items-center gap-2 text-xs">' +
                '<a href="tel:' + escapeHtml(normalizePhone(row.patient_phone)) + '" class="inline-flex items-center gap-1 font-semibold text-teal-700 hover:text-teal-800 hover:underline tabular-nums whitespace-nowrap">' +
                  '<svg class="no-print w-3.5 h-3.5"><use href="#i-phone"/></svg>' +
                  "<span>" + escapeHtml(row.patient_phone || "—") + "</span>" +
                "</a>" +
              "</div>" +
            "</td>" +

            // 2. Doctor & Department
            '<td class="py-3.5 px-4">' +
              '<p class="font-semibold text-slate-900 leading-snug">' + escapeHtml(row.doctor_name || "Duty Doctor") + "</p>" +
              (bnSub ? '<p class="text-xs text-slate-500">' + escapeHtml(bnSub) + "</p>" : "") +
              (row.department
                ? '<span class="mt-1 inline-block rounded-full bg-teal-50 text-teal-800 border border-teal-100 px-2.5 py-0.5 text-[11px] font-semibold">' +
                    escapeHtml(row.department) +
                  "</span>"
                : "") +
            "</td>" +

            // 3. Appointment Date & Booked Time
            '<td class="py-3.5 px-4 whitespace-nowrap">' +
              '<div class="font-bold text-slate-900 tabular-nums">' +
                escapeHtml(dateInfo.label) + dateInfo.pill +
              "</div>" +
              (dateInfo.sub ? '<p class="text-xs text-slate-500 mt-0.5">' + escapeHtml(dateInfo.sub) + "</p>" : "") +
              (createdStr ? '<p class="no-print text-[11px] text-slate-400 tabular-nums mt-0.5">Booked: ' + escapeHtml(createdStr) + "</p>" : "") +
            "</td>" +

            // 4. Reception Notes
            '<td class="py-3.5 px-4 max-w-[220px]">' +
              (row.notes
                ? '<p class="text-xs text-slate-700 leading-relaxed break-words">' + escapeHtml(row.notes) + "</p>"
                : '<span class="no-print text-xs text-slate-300 italic">No notes</span>') +
            "</td>" +

            // 5. Inline Status Select (Screen) + Plain Text Status (Print)
            '<td class="py-3.5 px-4">' +
              '<span class="print-only font-semibold">' + escapeHtml(currentStatus) + "</span>" +
              '<select data-inline-status="' + escapeHtml(row.id) + '" ' +
                      'aria-label="Update status for ' + escapeHtml(row.patient_name) + '" ' +
                      'class="no-print status-select-' + currentStatus + ' w-full rounded-xl border px-2.5 py-1.5 text-base sm:text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-teal-600/30 cursor-pointer transition">' +
                statusOptions +
              "</select>" +
            "</td>" +

            // 6. Send Slip on WhatsApp + Edit + Delete Actions (Hidden on Print)
            '<td class="no-print py-3.5 px-4 text-right whitespace-nowrap">' +
              '<div class="inline-flex items-center gap-1.5">' +
                (waLink
                  ? '<a href="' + escapeHtml(waLink) + '" target="_blank" rel="noopener" title="Send Slip on WhatsApp" ' +
                      'class="inline-flex items-center gap-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-600 hover:text-white text-xs font-semibold px-2.5 py-1.5 transition whitespace-nowrap">' +
                      '<svg class="w-3.5 h-3.5"><use href="#i-wa"/></svg>' +
                      '<span>Send Slip</span>' +
                    "</a>"
                  : "") +
                '<button type="button" data-edit-id="' + escapeHtml(row.id) + '" title="Edit serial" ' +
                        'class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-200 text-slate-600 hover:text-teal-700 transition cursor-pointer">' +
                  '<svg class="w-4 h-4"><use href="#i-edit"/></svg>' +
                "</button>" +
                (isAdminRole()
                  ? '<button type="button" data-delete-id="' + escapeHtml(row.id) + '" title="Delete serial" ' +
                            'class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-600 transition cursor-pointer">' +
                      '<svg class="w-4 h-4"><use href="#i-trash"/></svg>' +
                    "</button>"
                  : "") +
              "</div>" +
            "</td>" +
          "</tr>"
        );
      }).join("");
    }

    if (cardsWrap) {
      cardsWrap.innerHTML = list.map(function (row, idx) {
        var serialCode = getRowSerialCode(row, idx);
        var dateInfo = formatDateBadge(row.appointment_date);
        var createdStr = formatCreatedAt(row.created_at);
        var bnSub = lookupBanglaDoctorName(row.doctor_name);
        var phoneNorm = normalizePhone(row.patient_phone);
        var waLink = buildPatientWhatsAppLink(row, serialCode);
        var currentStatus = STATUSES.indexOf(row.status) !== -1 ? row.status : "Pending";

        var statusOptions = STATUSES.map(function (st) {
          var sel = st === currentStatus ? " selected" : "";
          return '<option value="' + st + '"' + sel + ">" + st + "</option>";
        }).join("");

        var quickActionHtml = "";
        if (currentStatus === "Pending") {
          quickActionHtml =
            '<button type="button" data-quick-status-id="' + escapeHtml(row.id) + '" data-quick-status="Confirmed" ' +
                    'class="inline-flex items-center justify-center gap-1 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-xs px-3 py-2 shadow-sm transition-transform duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer">' +
              '<svg class="w-3.5 h-3.5"><use href="#i-check"/></svg>' +
              "<span>Confirm</span>" +
            "</button>";
        } else if (currentStatus === "Confirmed") {
          quickActionHtml =
            '<button type="button" data-quick-status-id="' + escapeHtml(row.id) + '" data-quick-status="Completed" ' +
                    'class="inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs px-3 py-2 shadow-sm transition-transform duration-150 active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer">' +
              '<svg class="w-3.5 h-3.5"><use href="#i-check"/></svg>' +
              "<span>Complete</span>" +
            "</button>";
        }

        var hasPhone = !!phoneNorm;
        var actionGridCls = hasPhone && waLink ? "grid-cols-2" : "grid-cols-1";

        return (
          '<article class="w-full max-w-full min-w-0 overflow-hidden bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_10px_-3px_rgba(15,23,42,0.06)] p-3.5 space-y-3">' +
            // Top Row: SL-XX Badge + Patient Name + Edit/Delete
            '<div class="flex items-start justify-between gap-2 min-w-0">' +
              '<div class="flex items-start gap-2.5 min-w-0 flex-1">' +
                '<span class="inline-flex items-center justify-center rounded-xl bg-teal-50 border border-teal-200 text-teal-900 px-2.5 py-1 text-xs font-bold tracking-wide tabular-nums whitespace-nowrap shrink-0 mt-0.5">' +
                  escapeHtml(serialCode) +
                "</span>" +
                '<div class="min-w-0 flex-1">' +
                  '<p class="font-bold text-slate-900 text-[15px] leading-snug break-words">' +
                    escapeHtml(row.patient_name || "—") +
                  "</p>" +
                  '<p class="text-xs font-semibold text-teal-700 tabular-nums mt-0.5 truncate">' +
                    escapeHtml(row.patient_phone || "—") +
                  "</p>" +
                "</div>" +
              "</div>" +
              '<div class="inline-flex items-center gap-1 shrink-0">' +
                '<button type="button" data-edit-id="' + escapeHtml(row.id) + '" title="Edit serial" aria-label="Edit serial for ' + escapeHtml(row.patient_name) + '" ' +
                        'class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-200 text-slate-600 hover:text-teal-700 transition cursor-pointer">' +
                  '<svg class="w-4 h-4"><use href="#i-edit"/></svg>' +
                "</button>" +
                (isAdminRole()
                  ? '<button type="button" data-delete-id="' + escapeHtml(row.id) + '" title="Delete serial" aria-label="Delete serial for ' + escapeHtml(row.patient_name) + '" ' +
                            'class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-600 transition cursor-pointer">' +
                      '<svg class="w-4 h-4"><use href="#i-trash"/></svg>' +
                    "</button>"
                  : "") +
              "</div>" +
            "</div>" +

            // Middle Info Block: Doctor, Department, Date & Notes
            '<div class="rounded-xl bg-slate-50/90 border border-slate-100 px-3 py-2.5 space-y-1.5 min-w-0">' +
              '<div class="flex flex-wrap items-center justify-between gap-1.5 min-w-0">' +
                '<div class="min-w-0 flex-1">' +
                  '<p class="font-semibold text-slate-900 text-xs leading-snug break-words">' +
                    escapeHtml(row.doctor_name || "Duty Doctor") +
                  "</p>" +
                  (bnSub ? '<p class="text-[11px] text-slate-500 break-words">' + escapeHtml(bnSub) + "</p>" : "") +
                "</div>" +
                (row.department
                  ? '<span class="inline-block rounded-full bg-teal-50 text-teal-800 border border-teal-100 px-2 py-0.5 text-[11px] font-semibold max-w-full truncate">' +
                      escapeHtml(row.department) +
                    "</span>"
                  : "") +
              "</div>" +

              '<div class="pt-1.5 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">' +
                '<span class="font-bold text-slate-800 tabular-nums">' +
                  escapeHtml(dateInfo.label) + dateInfo.pill +
                "</span>" +
                (createdStr
                  ? '<span class="text-[11px] text-slate-400 tabular-nums">Booked: ' + escapeHtml(createdStr) + "</span>"
                  : "") +
              "</div>" +

              (row.notes
                ? '<p class="pt-1.5 border-t border-slate-200/70 text-xs text-slate-700 leading-relaxed break-words">' +
                    '<strong class="text-slate-500 font-semibold">Note:</strong> ' + escapeHtml(row.notes) +
                  "</p>"
                : "") +
            "</div>" +

            // Status Selector + One-Tap Confirm / Complete Shortcut
            '<div class="flex items-center gap-2 min-w-0">' +
              '<select data-inline-status="' + escapeHtml(row.id) + '" ' +
                      'aria-label="Update status for ' + escapeHtml(row.patient_name) + '" ' +
                      'class="status-select-' + currentStatus + ' flex-1 min-w-0 rounded-xl border px-3 py-2 text-base font-semibold focus:outline-none focus:ring-2 focus:ring-teal-600/30 cursor-pointer transition">' +
                statusOptions +
              "</select>" +
              quickActionHtml +
            "</div>" +

            // Primary One-Tap Call & WhatsApp Send Slip Buttons
            (hasPhone || waLink
              ? '<div class="grid ' + actionGridCls + ' gap-2 pt-1 border-t border-slate-100">' +
                  (hasPhone
                    ? '<a href="tel:' + escapeHtml(phoneNorm) + '" ' +
                        'class="inline-flex items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-800 font-semibold text-xs py-2.5 px-3 transition whitespace-nowrap">' +
                        '<svg class="w-4 h-4 shrink-0"><use href="#i-phone"/></svg>' +
                        "<span>Call Patient</span>" +
                      "</a>"
                    : "") +
                  (waLink
                    ? '<a href="' + escapeHtml(waLink) + '" target="_blank" rel="noopener" ' +
                        'class="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-600 hover:text-white font-semibold text-xs py-2.5 px-3 transition whitespace-nowrap">' +
                        '<svg class="w-4 h-4 shrink-0"><use href="#i-wa"/></svg>' +
                        "<span>Send Slip</span>" +
                      "</a>"
                    : "") +
                "</div>"
              : "") +
          "</article>"
        );
      }).join("");
    }
  }

  /* ------------ CSV / Excel Export & Print Sheet ------------ */
  function csvCell(val) {
    var s = String(val == null ? "" : val).replace(/\r?\n/g, " ").trim();
    // Prevent accidental Excel formula execution on user-supplied text
    if (/^[=+\-@]/.test(s)) {
      s = " " + s;
    }
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function csvPhoneFormula(rawPhone) {
    var normalized = normalizePhone(rawPhone);
    var safe = (normalized || String(rawPhone || "")).replace(/["\r\n,]/g, "").trim();
    if (!safe) return '""';
    // Excel formula literal ="017XXXXXXXX" preserves the leading zero cleanly
    return '="' + safe + '"';
  }

  function exportFilteredToCsv() {
    var list = getFilteredAppointments();
    if (!list.length) {
      window.alert("ডাউনলোড করার মতো কোনো সিরিয়াল পাওয়া যায়নি।");
      return;
    }

    var headers = [
      "Serial No",
      "Patient Name",
      "Phone Number",
      "Doctor",
      "Department",
      "Date",
      "Status",
      "Notes"
    ];

    var lines = [headers.join(",")];

    list.forEach(function (row, idx) {
      var bnDoc = lookupBanglaDoctorName(row.doctor_name);
      var doctorDisplay = bnDoc
        ? row.doctor_name + " (" + bnDoc + ")"
        : (row.doctor_name || "");

      lines.push([
        csvCell(getRowSerialCode(row, idx)),
        csvCell(row.patient_name),
        csvPhoneFormula(row.patient_phone),
        csvCell(doctorDisplay),
        csvCell(row.department),
        csvCell(row.appointment_date),
        csvCell(row.status || "Pending"),
        csvCell(row.notes || "")
      ].join(","));
    });

    // Prepend UTF-8 BOM (\uFEFF) so Bangla names open cleanly in Microsoft Excel
    var csvContent = "\uFEFF" + lines.join("\r\n");
    var blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    var url = URL.createObjectURL(blob);

    var fileDate = filters.date || todayIso();
    var filename = "Delta-Medical-Serials-" + fileDate + ".csv";

    var link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);

    showToast("Downloaded " + list.length + " serial(s) to " + filename);
  }

  function handlePrintList() {
    var list = getFilteredAppointments();
    updatePrintHeaderMeta(list);
    window.print();
  }

  /* ------------ Supabase CRUD Operations (Windowed Recent + Server-Side Archive) ------------ */
  function updateDataWindowUI() {
    var badge = $("windowScopeBadge");
    var backBtn = $("backToRecentBtn");
    var hint = $("archiveHint");
    var isArchive = dataWindow.mode === "archive";

    if (backBtn) backBtn.classList.toggle("hidden", !isArchive);

    if (badge) {
      if (isArchive) {
        var bits = [];
        if (dataWindow.from && dataWindow.to) {
          bits.push(dataWindow.from === dataWindow.to ? dataWindow.from : dataWindow.from + " → " + dataWindow.to);
        } else if (dataWindow.from) {
          bits.push("From " + dataWindow.from);
        } else if (dataWindow.to) {
          bits.push("Up to " + dataWindow.to);
        } else {
          bits.push("All Dates");
        }
        if (dataWindow.query) bits.push('"' + dataWindow.query + '"');
        badge.innerHTML =
          '<svg class="w-3.5 h-3.5 shrink-0"><use href="#i-archive"/></svg><span>Archive: ' +
          escapeHtml(bits.join(" · ")) +
          "</span>";
        badge.className =
          "inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums max-w-full truncate";
      } else {
        badge.innerHTML =
          '<svg class="w-3.5 h-3.5 shrink-0"><use href="#i-cal"/></svg><span>Last ' +
          RECENT_WINDOW_DAYS +
          " Days + Upcoming</span>";
        badge.className =
          "inline-flex items-center gap-1.5 rounded-full bg-teal-50 border border-teal-200/80 text-teal-800 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap";
      }
    }

    if (hint) {
      hint.textContent = dataWindow.hitLimit
        ? "Reached " + (isArchive ? ARCHIVE_ROW_LIMIT : RECENT_ROW_LIMIT) + "-row cap — narrow the date range or enter a phone/name to pinpoint older serials."
        : "Queries Supabase directly (up to " + ARCHIVE_ROW_LIMIT + " rows) without slowing down daily loads. Live Queue stays synced to today.";
    }
  }

  function setArchivePanelOpen(open) {
    var panel = $("archivePanel");
    var btn = $("toggleArchiveBtn");
    if (!panel || !btn) return;
    panel.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      var fromInput = $("archiveFromDate");
      var toInput = $("archiveToDate");
      if (fromInput && !fromInput.value && !dataWindow.from) {
        fromInput.value = addDaysIso(todayIso(), -30);
      }
      if (toInput && !toInput.value && !dataWindow.to) {
        toInput.value = todayIso();
      }
    }
  }

  function loadTodayQueueOnly() {
    if (!window.supabaseClient) return Promise.resolve();
    var today = todayIso();
    return window.supabaseClient
      .from("appointments")
      .select("*")
      .eq("appointment_date", today)
      .order("serial_no", { ascending: true })
      .order("created_at", { ascending: true })
      .then(function (res) {
        if (res.error) return;
        todayQueueAppointments = Array.isArray(res.data) ? res.data : [];
        updateCounters();
        renderLiveQueueControls();
      })
      .catch(function () { /* silent background sync */ });
  }

  function loadAppointments(silent) {
    if (!window.supabaseClient) return Promise.resolve();
    var icon = $("refreshIcon");
    var searchBtn = $("archiveSearchBtn");
    if (icon && !silent) icon.classList.add("animate-spin");
    if (searchBtn && dataWindow.mode === "archive" && !silent) {
      searchBtn.disabled = true;
      searchBtn.textContent = "Searching…";
    }

    var today = todayIso();
    var query;
    var rowLimit = RECENT_ROW_LIMIT;

    if (dataWindow.mode === "archive") {
      rowLimit = ARCHIVE_ROW_LIMIT;
      query = window.supabaseClient.from("appointments").select("*");
      if (dataWindow.from) query = query.gte("appointment_date", dataWindow.from);
      if (dataWindow.to) query = query.lte("appointment_date", dataWindow.to);

      var cleanRaw = sanitizePostgrestLike(dataWindow.query);
      var cleanDigits = sanitizePostgrestLike(toAsciiDigits(dataWindow.query));
      if (cleanRaw) {
        var orClauses = [
          "patient_name.ilike.*" + cleanRaw + "*",
          "doctor_name.ilike.*" + cleanRaw + "*"
        ];
        if (cleanDigits) {
          orClauses.push("patient_phone.ilike.*" + cleanDigits + "*");
        }
        query = query.or(orClauses.join(","));
      }

      query = query
        .order("appointment_date", { ascending: false })
        .order("created_at", { ascending: false })
        .limit(rowLimit);
    } else {
      var windowStart = getRecentWindowStartIso();
      query = window.supabaseClient
        .from("appointments")
        .select("*")
        .gte("appointment_date", windowStart)
        .order("appointment_date", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(rowLimit);
    }

    return query
      .then(function (res) {
        if (res.error) {
          setDbError(res.error.message);
          return;
        }
        setDbError("");
        var rows = Array.isArray(res.data) ? res.data : [];
        appointments = rows;
        dataWindow.hitLimit = rows.length >= rowLimit;

        if (dataWindow.mode === "recent") {
          todayQueueAppointments = rows.filter(function (r) {
            return String(r.appointment_date || "").slice(0, 10) === today;
          });
        }

        updateDataWindowUI();
        populateDoctorFilter();
        updateCounters();
        renderTable();
        renderLiveQueueControls();
      })
      .catch(function (err) {
        setDbError((err && err.message) || "Failed to load appointments.");
      })
      .finally(function () {
        if (icon) icon.classList.remove("animate-spin");
        if (searchBtn) {
          searchBtn.disabled = false;
          searchBtn.innerHTML = '<svg class="w-3.5 h-3.5 shrink-0"><use href="#i-search"/></svg><span>Search History</span>';
        }
      });
  }

  function switchToRecentWindow(silentToast) {
    dataWindow.mode = "recent";
    dataWindow.from = "";
    dataWindow.to = "";
    dataWindow.query = "";
    dataWindow.hitLimit = false;
    setArchivePanelOpen(false);
    updateDataWindowUI();
    return loadAppointments(false).then(function () {
      if (!silentToast) showToast("Switched back to Last " + RECENT_WINDOW_DAYS + " Days + Upcoming");
    });
  }

  function runArchiveSearch(fromDate, toDate, queryText, toastLabel) {
    var fromVal = String(fromDate || "").trim();
    var toVal = String(toDate || "").trim();
    var qVal = String(queryText || "").trim();

    if (fromVal && toVal && fromVal > toVal) {
      var swap = fromVal;
      fromVal = toVal;
      toVal = swap;
      if ($("archiveFromDate")) $("archiveFromDate").value = fromVal;
      if ($("archiveToDate")) $("archiveToDate").value = toVal;
    }

    dataWindow.mode = "archive";
    dataWindow.from = fromVal;
    dataWindow.to = toVal;
    dataWindow.query = qVal;
    dataWindow.hitLimit = false;

    // Clear conflicting single-date client filter unless searching that exact date
    if (filters.date && !(fromVal === filters.date && toVal === filters.date)) {
      filters.date = "";
      if ($("filterDate")) $("filterDate").value = "";
    }

    updateDataWindowUI();
    return loadAppointments(false).then(function () {
      if (toastLabel) showToast(toastLabel);
    });
  }

  function scheduleRealtimeAppointmentsReload() {
    if (realtimeReloadTimer) clearTimeout(realtimeReloadTimer);
    realtimeReloadTimer = setTimeout(function () {
      realtimeReloadTimer = null;
      if (dataWindow.mode === "recent") {
        loadAppointments(true);
      } else {
        // Preserve active Archive view while keeping Today's Live Queue & counters fresh
        loadTodayQueueOnly();
      }
      invalidateReportCache();
    }, 200);
  }

  function updateAppointmentStatus(idStr, nextStatus, controlEl) {
    var row = findRowById(idStr);
    if (!row) return;

    var prevStatus = row.status;
    if (prevStatus === nextStatus) return;

    if (controlEl) controlEl.disabled = true;
    window.supabaseClient
      .from("appointments")
      .update({ status: nextStatus })
      .eq("id", row.id)
      .then(function (res) {
        if (res.error) {
          if (controlEl && controlEl.tagName === "SELECT") controlEl.value = prevStatus;
          showToast("Failed to update status: " + res.error.message, true);
          return;
        }
        row.status = nextStatus;
        todayQueueAppointments.forEach(function (tRow) {
          if (String(tRow.id) === String(row.id)) tRow.status = nextStatus;
        });
        updateCounters();
        renderTable();
        renderLiveQueueControls();
        invalidateReportCache();
        showToast("Status updated to " + nextStatus);
      })
      .catch(function (err) {
        if (controlEl && controlEl.tagName === "SELECT") controlEl.value = prevStatus;
        showToast((err && err.message) || "Network error", true);
      })
      .finally(function () {
        if (controlEl) controlEl.disabled = false;
      });
  }

  function handleInlineStatusChange(selectEl) {
    var idStr = selectEl.getAttribute("data-inline-status");
    updateAppointmentStatus(idStr, selectEl.value, selectEl);
  }

  /* ------------ Create & Edit Modal Logic ------------ */
  function showModalError(msg) {
    var errEl = $("modalError");
    if (!errEl) return;
    if (!msg) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    } else {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
  }

  function openCreateModal() {
    $("mId").value = "";
    $("mPatientName").value = "";
    $("mPatientPhone").value = "";
    $("mQuickPreset").value = "";
    $("mDoctorName").value = "";
    $("mDepartment").value = "";
    $("mDate").value = filters.date || todayIso();
    $("mStatus").value = "Pending";
    $("mNotes").value = "";

    $("modalTitle").textContent = "+ New Serial Booking";
    $("modalSubtitle").textContent = "Log walk-in or phone call booking directly into Supabase";
    $("modalSaveBtn").textContent = "Create Serial";
    showModalError("");

    var dlg = $("serialModal");
    if (dlg && typeof dlg.showModal === "function") dlg.showModal();
    // Auto-focus only on desktop; on mobile it triggers the virtual keyboard during dialog mount and distorts viewport scale
    if (window.innerWidth >= 768) {
      setTimeout(function () { $("mPatientName").focus(); }, 60);
    }
  }

  function openEditModal(idStr) {
    var row = findRowById(idStr);
    if (!row) return;

    $("mId").value = String(row.id);
    $("mPatientName").value = row.patient_name || "";
    $("mPatientPhone").value = row.patient_phone || "";
    $("mQuickPreset").value = "";
    $("mDoctorName").value = row.doctor_name || "";
    $("mDepartment").value = row.department || "";
    $("mDate").value = row.appointment_date || todayIso();
    $("mStatus").value = STATUSES.indexOf(row.status) !== -1 ? row.status : "Pending";
    $("mNotes").value = row.notes || "";

    $("modalTitle").textContent = "Edit Serial Booking";
    $("modalSubtitle").textContent = "Modify patient details, doctor, date, status, or reception notes";
    $("modalSaveBtn").textContent = "Save Changes";
    showModalError("");

    var dlg = $("serialModal");
    if (dlg && typeof dlg.showModal === "function") dlg.showModal();
  }

  function closeSerialModal() {
    var dlg = $("serialModal");
    if (dlg && dlg.open) dlg.close();
  }

  function handleModalSubmit(e) {
    e.preventDefault();
    var editingIdStr = $("mId").value;
    var patient_name = ($("mPatientName").value || "").trim();
    var patient_phone = normalizePhone($("mPatientPhone").value);
    var doctor_name = ($("mDoctorName").value || "").trim();
    var department = ($("mDepartment").value || "").trim();
    var appointment_date = $("mDate").value || "";
    var status = $("mStatus").value || "Pending";
    var notes = ($("mNotes").value || "").trim();

    if (patient_name.length < 2) {
      showModalError("Please enter the patient's name.");
      $("mPatientName").focus();
      return;
    }
    if (!/^01[3-9]\d{8}$/.test(patient_phone) && patient_phone.length < 7) {
      showModalError("Please enter a valid mobile number (e.g. 017XXXXXXXX).");
      $("mPatientPhone").focus();
      return;
    }
    if (!doctor_name) {
      showModalError("Please specify a doctor name (or select a preset).");
      $("mDoctorName").focus();
      return;
    }
    if (!department) {
      showModalError("Please specify a department.");
      $("mDepartment").focus();
      return;
    }
    if (!appointment_date) {
      showModalError("Please choose an appointment date.");
      $("mDate").focus();
      return;
    }

    var payload = {
      patient_name: patient_name,
      patient_phone: patient_phone,
      doctor_name: doctor_name,
      department: department,
      appointment_date: appointment_date,
      status: status,
      notes: notes || null
    };

    var saveBtn = $("modalSaveBtn");
    saveBtn.disabled = true;
    var originalText = saveBtn.textContent;
    saveBtn.textContent = "Saving…";
    showModalError("");

    var req;
    if (editingIdStr) {
      var existing = findRowById(editingIdStr);
      var targetId = existing ? existing.id : editingIdStr;
      req = window.supabaseClient
        .from("appointments")
        .update(payload)
        .eq("id", targetId);
    } else {
      // Suppress false "incoming online booking" chime for reception's own walk-in entry
      lastSelfBookingAt = Date.now();
      // Prefer atomic server-side RPC (shares advisory lock with public bookings)
      req = window.supabaseClient
        .rpc("create_admin_booking", {
          p_patient_name: patient_name,
          p_patient_phone: patient_phone,
          p_doctor_name: doctor_name,
          p_department: department,
          p_appointment_date: appointment_date,
          p_status: status,
          p_notes: notes || null
        })
        .then(function (res) {
          var errMsg = (res && res.error && res.error.message) || "";
          var errCode = (res && res.error && res.error.code) || "";
          // Graceful fallback if the SQL migration hasn't been executed yet
          if (res && res.error && (errCode === "42883" || errCode === "PGRST202" || /create_admin_booking/i.test(errMsg))) {
            var maxSerial = 0;
            appointments.forEach(function (r) {
              if (
                r.appointment_date === appointment_date &&
                String(r.doctor_name || "").trim().toLowerCase() === doctor_name.toLowerCase()
              ) {
                var sn = parseInt(r.serial_no, 10);
                if (!isNaN(sn) && sn > maxSerial) maxSerial = sn;
              }
            });
            var insertPayload = Object.assign({}, payload, { serial_no: maxSerial + 1 });
            return window.supabaseClient
              .from("appointments")
              .insert([insertPayload])
              .then(function (fallbackRes) {
                if (fallbackRes.error && /serial_no/i.test(fallbackRes.error.message || "")) {
                  return window.supabaseClient.from("appointments").insert([payload]);
                }
                if (!fallbackRes.error) {
                  fallbackRes._assignedSerial = maxSerial + 1;
                }
                return fallbackRes;
              });
          }
          if (!res.error && res.data && typeof res.data === "object") {
            if (res.data.serial_no != null) {
              res._assignedSerial = parseInt(res.data.serial_no, 10);
            }
            if (res.data.id != null) {
              selfCreatedIds[String(res.data.id)] = true;
            }
          }
          return res;
        });
    }

    req
      .then(function (res) {
        if (res.error) {
          showModalError(res.error.message || "Could not save appointment.");
          return;
        }
        closeSerialModal();
        var createdCode = !editingIdStr && res._assignedSerial ? formatSerialCode(res._assignedSerial) : "";
        showToast(
          editingIdStr
            ? "Appointment updated"
            : (createdCode ? "New serial " + createdCode + " created" : "New serial created")
        );
        if (!editingIdStr && dataWindow.mode === "archive" && appointment_date >= getRecentWindowStartIso()) {
          invalidateReportCache();
          return switchToRecentWindow(true);
        }
        if (dataWindow.mode === "archive" && appointment_date === todayIso()) {
          loadTodayQueueOnly();
        }
        invalidateReportCache();
        return loadAppointments(true);
      })
      .catch(function (err) {
        showModalError((err && err.message) || "Network error while saving.");
      })
      .finally(function () {
        saveBtn.disabled = false;
        saveBtn.textContent = originalText;
      });
  }

  /* ------------ Tab Switcher (Appointments vs Manage Doctors vs Reports) ------------ */
  function switchTab(tabName) {
    if (tabName === "doctors") activeTab = "doctors";
    else if (tabName === "reports" && isAdminRole()) activeTab = "reports";
    else activeTab = "appointments";

    var isAppt = activeTab === "appointments";
    var isDoc = activeTab === "doctors";
    var isRep = activeTab === "reports";

    var apptBtn = $("tabAppointmentsBtn");
    var docBtn = $("tabDoctorsBtn");
    var repBtn = $("tabReportsBtn");
    var apptPanel = $("appointmentsPanel");
    var docPanel = $("doctorsPanel");
    var repPanel = $("reportsPanel");
    var apptBadge = $("tabAppointmentsCount");
    var docBadge = $("tabDoctorsCount");

    if (apptPanel) apptPanel.classList.toggle("hidden", !isAppt);
    if (docPanel) docPanel.classList.toggle("hidden", !isDoc);
    if (repPanel) repPanel.classList.toggle("hidden", !isRep);

    var baseTabCls =
      "w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg px-3.5 sm:px-4 py-2 text-sm transition-colors duration-200 cursor-pointer ";
    var activeTabCls = "bg-white text-teal-800 shadow-sm font-semibold";
    var idleTabCls = "text-slate-600 hover:text-slate-900 font-medium";

    if (apptBtn) {
      apptBtn.setAttribute("aria-selected", isAppt ? "true" : "false");
      apptBtn.className = baseTabCls + (isAppt ? activeTabCls : idleTabCls);
    }
    if (docBtn) {
      docBtn.setAttribute("aria-selected", isDoc ? "true" : "false");
      docBtn.className = baseTabCls + (isDoc ? activeTabCls : idleTabCls);
    }
    if (repBtn) {
      repBtn.setAttribute("aria-selected", isRep ? "true" : "false");
      repBtn.className = baseTabCls + (isRep ? activeTabCls : idleTabCls);
    }
    if (apptBadge) {
      apptBadge.className =
        "rounded-full px-2 py-0.5 text-xs font-bold tabular-nums shrink-0 " +
        (isAppt ? "bg-teal-50 text-teal-800" : "bg-slate-300/60 text-slate-700");
    }
    if (docBadge) {
      docBadge.className =
        "rounded-full px-2 py-0.5 text-xs font-bold tabular-nums shrink-0 " +
        (isDoc ? "bg-teal-50 text-teal-800" : "bg-slate-300/60 text-slate-700");
    }
  }

  /* ------------ Manage Doctors CRUD (`doctors` table) ------------ */
  function findDoctorById(idStr) {
    return doctorsList.find(function (d) {
      return String(d.id) === String(idStr);
    });
  }

  function updateDoctorCounters() {
    var total = doctorsList.length;
    var active = 0;
    var offDuty = 0;
    doctorsList.forEach(function (d) {
      if (d.is_active) active++;
      else offDuty++;
    });

    if ($("docCountTotal")) $("docCountTotal").textContent = String(total);
    if ($("docCountActive")) $("docCountActive").textContent = String(active);
    if ($("docCountOffDuty")) $("docCountOffDuty").textContent = String(offDuty);
    if ($("tabDoctorsCount")) $("tabDoctorsCount").textContent = String(total);
  }

  function getFilteredDoctors() {
    var q = docFilters.search.trim().toLowerCase();
    return doctorsList.filter(function (doc) {
      if (docFilters.active === "active" && !doc.is_active) return false;
      if (docFilters.active === "inactive" && doc.is_active) return false;
      if (q) {
        var hay = [
          doc.name_bn, doc.name_en,
          doc.qualifications,
          doc.specialty_bn, doc.specialty_en,
          doc.visiting_days, doc.visiting_hours,
          doc.room_no
        ].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  var isReorderingDoctors = false;

  function renderDoctorsTable() {
    var tbody = $("doctorsTbody");
    var empty = $("doctorsEmptyState");
    var meta = $("doctorsResultsMeta");
    var seedBtn = $("seedDoctorsBtn");
    if (!tbody) return;

    var list = getFilteredDoctors();
    if (meta) {
      meta.textContent =
        "Showing " + list.length + " of " + doctorsList.length + " doctor" + (doctorsList.length === 1 ? "" : "s");
    }

    if (!list.length) {
      tbody.innerHTML = "";
      if (empty) empty.classList.remove("hidden");
      if (seedBtn) {
        var showSeed = doctorsList.length === 0 && Array.isArray(window.DOCTORS) && window.DOCTORS.length > 0;
        seedBtn.classList.toggle("hidden", !showSeed);
      }
      return;
    }

    if (empty) empty.classList.add("hidden");

    tbody.innerHTML = list.map(function (doc, idx) {
      var fullIdx = doctorsList.indexOf(doc);
      var positionLabel =
        doc.display_order != null && doc.display_order !== ""
          ? doc.display_order
          : (fullIdx !== -1 ? fullIdx + 1 : idx + 1);
      var isFirst = fullIdx <= 0 || isReorderingDoctors;
      var isLast = fullIdx === -1 || fullIdx >= doctorsList.length - 1 || isReorderingDoctors;

      var isActive = doc.is_active !== false;
      var switchTrack = isActive ? "bg-teal-700" : "bg-slate-300";
      var switchKnob = isActive ? "translate-x-5" : "translate-x-0.5";
      var statusBadge = isActive
        ? '<span class="inline-flex items-center rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 px-2 py-0.5 text-[11px] font-semibold">Active</span>'
        : '<span class="inline-flex items-center rounded-full bg-slate-100 text-slate-500 border border-slate-200/80 px-2 py-0.5 text-[11px] font-semibold">Off-Duty</span>';
      var photoInfo = resolveDoctorDisplayPhoto(doc);
      var thumbHtml = photoInfo.url
        ? '<img src="' + escapeHtml(photoInfo.url) + '" loading="lazy" decoding="async" alt="" ' +
            'class="w-10 h-10 rounded-xl object-cover ring-2 ' +
            (photoInfo.isUploaded ? "ring-teal-200" : "ring-slate-200") + ' shrink-0 bg-teal-50" />'
        : '<div class="w-10 h-10 rounded-xl bg-teal-50 border border-teal-100 text-teal-700 grid place-items-center shrink-0" aria-hidden="true"><svg class="w-5 h-5"><use href="#i-steth"/></svg></div>';

      return (
        '<tr class="hover:bg-slate-50/70 transition align-top">' +
          // ক্রম (Order) with position number + Up / Down controls
          '<td class="py-3.5 px-3 whitespace-nowrap">' +
            '<div class="inline-flex items-center justify-center gap-1.5 w-full">' +
              '<span class="inline-flex items-center justify-center min-w-[1.75rem] h-7 rounded-lg bg-teal-50 text-teal-900 font-bold text-xs tabular-nums px-1.5 border border-teal-200/80">' +
                escapeHtml(positionLabel) +
              "</span>" +
              '<div class="inline-flex items-center gap-0.5">' +
                '<button type="button" data-move-doctor="' + escapeHtml(doc.id) + '" data-move-dir="up"' +
                        (isFirst ? " disabled" : "") +
                        ' title="Move up" aria-label="Move ' + escapeHtml(doc.name_en || doc.name_bn) + ' up"' +
                        ' class="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-200 hover:text-teal-700 text-slate-600 text-xs font-bold transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-white disabled:hover:border-slate-200 disabled:hover:text-slate-600">↑</button>' +
                '<button type="button" data-move-doctor="' + escapeHtml(doc.id) + '" data-move-dir="down"' +
                        (isLast ? " disabled" : "") +
                        ' title="Move down" aria-label="Move ' + escapeHtml(doc.name_en || doc.name_bn) + ' down"' +
                        ' class="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-200 hover:text-teal-700 text-slate-600 text-xs font-bold transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-white disabled:hover:border-slate-200 disabled:hover:text-slate-600">↓</button>' +
              "</div>" +
            "</div>" +
          "</td>" +

          // Doctor Name, Photo Thumbnail & Qualifications
          '<td class="py-3.5 px-4">' +
            '<div class="flex items-start gap-2.5">' +
              thumbHtml +
              '<div class="min-w-0">' +
                '<p class="font-bold text-slate-900 leading-snug">' + escapeHtml(doc.name_bn || doc.name_en || "—") + "</p>" +
                (doc.name_en && doc.name_en !== doc.name_bn
                  ? '<p class="text-xs font-semibold text-teal-700 mt-0.5">' + escapeHtml(doc.name_en) + "</p>"
                  : "") +
                (doc.qualifications
                  ? '<p class="text-xs text-slate-500 mt-1 leading-relaxed max-w-xs">' + escapeHtml(doc.qualifications) + "</p>"
                  : "") +
              "</div>" +
            "</div>" +
          "</td>" +

          // Specialty (BN & EN)
          '<td class="py-3.5 px-4">' +
            (doc.specialty_bn
              ? '<span class="inline-block rounded-full bg-teal-50 text-teal-800 border border-teal-100 px-2.5 py-0.5 text-xs font-semibold">' +
                  escapeHtml(doc.specialty_bn) +
                "</span>"
              : "") +
            (doc.specialty_en
              ? '<p class="text-xs text-slate-500 mt-1">' + escapeHtml(doc.specialty_en) + "</p>"
              : "") +
          "</td>" +

          // Visiting Days & Hours
          '<td class="py-3.5 px-4">' +
            '<span class="inline-block rounded-md bg-slate-100 text-slate-700 px-2 py-0.5 text-xs font-semibold">' +
              escapeHtml(doc.visiting_days || "—") +
            "</span>" +
            (doc.visiting_hours
              ? '<p class="text-xs font-medium text-slate-600 mt-1">' + escapeHtml(doc.visiting_hours) + "</p>"
              : "") +
          "</td>" +

          // Room No
          '<td class="py-3.5 px-4 whitespace-nowrap">' +
            (doc.room_no
              ? '<span class="inline-block rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">' +
                  escapeHtml(doc.room_no) +
                "</span>"
              : '<span class="text-xs text-slate-300 italic">—</span>') +
          "</td>" +

          // Quick Active / Off-Duty Toggle Switch
          '<td class="py-3.5 px-4 whitespace-nowrap">' +
            '<div class="inline-flex items-center gap-2.5">' +
              '<button type="button" role="switch" aria-checked="' + (isActive ? "true" : "false") + '" ' +
                      'data-toggle-doctor="' + escapeHtml(doc.id) + '" ' +
                      'title="Toggle Active / Off-Duty status" ' +
                      'class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-teal-600 focus:ring-offset-1 ' + switchTrack + '">' +
                '<span class="sr-only">Toggle duty status for ' + escapeHtml(doc.name_en || doc.name_bn) + "</span>" +
                '<span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ' + switchKnob + '"></span>' +
              "</button>" +
              statusBadge +
            "</div>" +
          "</td>" +

          // Edit & Delete Actions
          '<td class="py-3.5 px-4 text-right whitespace-nowrap">' +
            '<div class="inline-flex items-center gap-1.5">' +
              '<button type="button" data-edit-doctor="' + escapeHtml(doc.id) + '" title="Edit doctor" ' +
                      'class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-teal-50 hover:border-teal-200 text-slate-600 hover:text-teal-700 transition cursor-pointer">' +
                '<svg class="w-4 h-4"><use href="#i-edit"/></svg>' +
              "</button>" +
              (isAdminRole()
                ? '<button type="button" data-delete-doctor="' + escapeHtml(doc.id) + '" title="Delete doctor" ' +
                          'class="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 text-slate-600 hover:text-rose-600 transition cursor-pointer">' +
                    '<svg class="w-4 h-4"><use href="#i-trash"/></svg>' +
                  "</button>"
                : "") +
            "</div>" +
          "</td>" +
        "</tr>"
      );
    }).join("");
  }

  function moveDoctorOrder(idStr, direction) {
    if (!window.supabaseClient || isReorderingDoctors) return;
    var idx = doctorsList.findIndex(function (d) {
      return String(d.id) === String(idStr);
    });
    if (idx === -1) return;

    var swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= doctorsList.length) return;

    isReorderingDoctors = true;
    renderDoctorsTable();

    // Normalize all rows to sequential display_order (1, 2, 3...) and swap the two neighbors
    var reordered = doctorsList.slice();
    var temp = reordered[idx];
    reordered[idx] = reordered[swapIdx];
    reordered[swapIdx] = temp;

    var updates = [];
    reordered.forEach(function (doc, positionIdx) {
      var targetOrder = positionIdx + 1;
      var isSwappedRow = positionIdx === idx || positionIdx === swapIdx;
      var currentOrder = doc.display_order != null ? Number(doc.display_order) : null;
      if (isSwappedRow || currentOrder !== targetOrder) {
        updates.push({ id: doc.id, display_order: targetOrder });
      }
    });

    Promise.all(
      updates.map(function (item) {
        return window.supabaseClient
          .from("doctors")
          .update({ display_order: item.display_order })
          .eq("id", item.id);
      })
    )
      .then(function (results) {
        var failed = results.find(function (r) { return r && r.error; });
        if (failed) {
          showToast("Order update failed: " + failed.error.message, true);
          return;
        }
        showToast("Doctor order updated");
        return loadDoctors(true);
      })
      .catch(function (err) {
        showToast((err && err.message) || "Failed to update doctor order", true);
      })
      .finally(function () {
        isReorderingDoctors = false;
        renderDoctorsTable();
      });
  }

  // Expose helper on window for standard script compatibility
  window.moveDoctorOrder = moveDoctorOrder;

  /* ------------ Live Chamber Queue ("Now Serving") Controls ------------ */
  var queueUpdatingIds = {};
  var lastKnownAdminSerials = {};
  var hasSeededAdminSerials = false;
  var poppingAdminQueueIds = {};
  var poppingAdminQueueTimers = {};

  function markAdminQueueSerialPop(docId) {
    var key = String(docId);
    poppingAdminQueueIds[key] = true;
    if (poppingAdminQueueTimers[key]) {
      clearTimeout(poppingAdminQueueTimers[key]);
    }
    poppingAdminQueueTimers[key] = setTimeout(function () {
      delete poppingAdminQueueIds[key];
      delete poppingAdminQueueTimers[key];
    }, 450);
  }

  function appointmentMatchesDoctor(row, doc) {
    if (!row || !doc) return false;
    var rDoc = String(row.doctor_name || "").trim().toLowerCase();
    if (!rDoc) return false;
    var en = String(doc.name_en || "").trim().toLowerCase();
    var bn = String(doc.name_bn || "").trim().toLowerCase();
    return (en && rDoc === en) || (bn && rDoc === bn);
  }

  function getDoctorTodayQueueContext(doc, today, currentNum) {
    var todayRows = todayQueueAppointments
      .filter(function (row) {
        return (
          String(row.appointment_date || "").slice(0, 10) === today &&
          row.status !== "Cancelled" &&
          appointmentMatchesDoctor(row, doc)
        );
      })
      .sort(function (a, b) {
        return (Number(a.serial_no) || 0) - (Number(b.serial_no) || 0);
      });

    var currentRow = null;
    var nextRow = null;
    var remainingCount = 0;

    todayRows.forEach(function (row) {
      var sn = Number(row.serial_no) || 0;
      if (currentNum > 0 && sn === currentNum && !currentRow) {
        currentRow = row;
      }
      if (sn > currentNum && row.status !== "Completed") {
        remainingCount += 1;
        if (!nextRow) nextRow = row;
      }
    });

    return {
      todayTotal: todayRows.length,
      currentRow: currentRow,
      nextRow: nextRow,
      remainingCount: remainingCount
    };
  }

  function renderLiveQueueControls() {
    var grid = $("liveQueueControlGrid");
    var datePill = $("liveQueueDatePill");
    var activeCountEl = $("liveQueueActiveCount");
    if (!grid) return;

    var today = todayIso();
    if (datePill) datePill.textContent = today;

    var activeDocs = doctorsList.filter(function (d) {
      return d.is_active !== false;
    });

    var runningCount = activeDocs.filter(function (doc) {
      return String(doc.queue_updated_date || "").slice(0, 10) === today && Number(doc.current_serial) > 0;
    }).length;

    if (activeCountEl) {
      if (runningCount > 0) {
        activeCountEl.textContent = runningCount + " Live";
        activeCountEl.className =
          "inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap";
      } else {
        activeCountEl.textContent = "Standby";
        activeCountEl.className =
          "inline-flex items-center rounded-full bg-slate-100 text-slate-500 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap";
      }
    }

    if (!activeDocs.length) {
      grid.innerHTML =
        '<p class="text-xs text-slate-500 col-span-full">No active doctors found in the <code>doctors</code> table yet. Add or activate doctors under the Manage Doctors tab.</p>';
      return;
    }

    grid.innerHTML = activeDocs.map(function (doc) {
      var isToday = String(doc.queue_updated_date || "").slice(0, 10) === today;
      var currentNum = isToday && Number(doc.current_serial) > 0 ? Number(doc.current_serial) : 0;
      var isBusy = !!queueUpdatingIds[String(doc.id)];
      var isLive = currentNum > 0;
      var isPopping = !!poppingAdminQueueIds[String(doc.id)];
      var slLabel = isLive ? formatSerialCode(currentNum) : "শুরু হয়নি";

      var badgeHtml = isLive
        ? '<span class="inline-flex items-center gap-1.5 rounded-full bg-teal-50 border border-teal-200 text-teal-900 px-2.5 py-0.5 text-xs font-bold tabular-nums whitespace-nowrap shrink-0' + (isPopping ? " serial-pop" : "") + '">' +
            '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>' +
            "<span>" + escapeHtml(slLabel) + "</span>" +
          "</span>"
        : '<span class="inline-flex items-center rounded-full bg-slate-100 text-slate-500 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap shrink-0">' +
            escapeHtml(slLabel) +
          "</span>";

      var subParts = [];
      if (doc.name_en && doc.name_en !== doc.name_bn) subParts.push(doc.name_en);
      if (doc.room_no) subParts.push(doc.room_no);
      var subText = subParts.join(" · ");

      var qCtx = getDoctorTodayQueueContext(doc, today, currentNum);
      var patientStripHtml = "";
      if (qCtx.nextRow) {
        var nextSl = formatSerialCode(qCtx.nextRow.serial_no);
        patientStripHtml =
          '<div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] min-w-0">' +
            '<span class="truncate min-w-0 flex-1 text-slate-600 tabular-nums" title="Next: ' + escapeHtml((nextSl ? nextSl + " · " : "") + (qCtx.nextRow.patient_name || "")) + '">' +
              '<strong class="text-teal-800">Next' + (nextSl ? ": " + escapeHtml(nextSl) : "") + "</strong> · " +
              escapeHtml(qCtx.nextRow.patient_name || "—") +
            "</span>" +
            '<span class="text-[10px] font-semibold text-slate-400 tabular-nums whitespace-nowrap shrink-0">' +
              qCtx.remainingCount + " left" +
            "</span>" +
          "</div>";
      } else if (qCtx.todayTotal > 0) {
        if (qCtx.currentRow) {
          patientStripHtml =
            '<div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] min-w-0">' +
              '<span class="truncate min-w-0 flex-1 text-slate-600 tabular-nums">' +
                '<strong class="text-teal-800">Now: ' + escapeHtml(formatSerialCode(qCtx.currentRow.serial_no)) + "</strong> · " +
                escapeHtml(qCtx.currentRow.patient_name || "—") +
              "</span>" +
              '<span class="text-[10px] font-semibold text-emerald-600 whitespace-nowrap shrink-0">Last</span>' +
            "</div>";
        } else {
          patientStripHtml =
            '<div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500 min-w-0">' +
              '<span class="truncate tabular-nums">✓ All ' + qCtx.todayTotal + " booked serial(s) served</span>" +
            "</div>";
        }
      }

      return (
        '<div class="min-w-0 rounded-xl border ' +
          (isLive
            ? "bg-white border-slate-200/90 border-l-4 border-l-emerald-500 shadow-[0_2px_10px_-3px_rgba(15,23,42,0.06)]"
            : "bg-slate-50/50 border-slate-200/80 hover:bg-white") +
          ' px-3.5 py-3 flex flex-col gap-2 transition">' +
          '<div class="flex items-center justify-between gap-2 min-w-0">' +
            '<p class="font-bold text-slate-900 text-sm sm:text-[15px] leading-snug truncate min-w-0 flex-1" title="' + escapeHtml(doc.name_bn || doc.name_en || "") + '">' +
              escapeHtml(doc.name_bn || doc.name_en || "—") +
            "</p>" +
            badgeHtml +
          "</div>" +

          '<div class="flex items-center justify-between gap-2 min-w-0">' +
            '<p class="text-[11px] text-slate-500 truncate min-w-0 flex-1">' +
              (subText ? escapeHtml(subText) : "&nbsp;") +
            "</p>" +
            '<div class="inline-flex items-center gap-1 shrink-0">' +
              '<button type="button" data-queue-doctor="' + escapeHtml(doc.id) + '" data-queue-action="prev"' +
                      ((currentNum <= 0 || isBusy) ? " disabled" : "") +
                      ' class="h-7 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-[11px] tabular-nums leading-none transition-transform duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">-1</button>' +
              '<button type="button" data-queue-doctor="' + escapeHtml(doc.id) + '" data-queue-action="next"' +
                      (isBusy ? " disabled" : "") +
                      ' class="h-7 px-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-[11px] tabular-nums leading-none shadow-sm transition-transform duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed">+1 Next</button>' +
              '<button type="button" data-queue-doctor="' + escapeHtml(doc.id) + '" data-queue-action="reset"' +
                      ((currentNum <= 0 || isBusy) ? " disabled" : "") +
                      ' class="h-7 px-2 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 font-medium text-[11px] leading-none transition-colors duration-150 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed">Reset</button>' +
            "</div>" +
          "</div>" +

          patientStripHtml +
        "</div>"
      );
    }).join("");
  }

  function updateDoctorQueue(doctorId, action) {
    if (!window.supabaseClient) return;
    var key = String(doctorId);
    if (queueUpdatingIds[key]) return;
    var doc = findDoctorById(doctorId);
    if (!doc) return;

    var today = todayIso();
    var isToday = String(doc.queue_updated_date || "").slice(0, 10) === today;
    var currentNum = isToday && Number(doc.current_serial) > 0 ? Number(doc.current_serial) : 0;

    var nextSerial = currentNum;
    if (action === "next") nextSerial = currentNum + 1;
    else if (action === "prev") nextSerial = Math.max(0, currentNum - 1);
    else if (action === "reset") nextSerial = 0;

    // Identify previous serial's active appointment(s) to auto-mark Completed when advancing
    var prevRowsToComplete = [];
    if (action === "next" && autoCompleteOnNext && currentNum > 0) {
      prevRowsToComplete = todayQueueAppointments.filter(function (row) {
        return (
          String(row.appointment_date || "").slice(0, 10) === today &&
          Number(row.serial_no) === currentNum &&
          (row.status === "Pending" || row.status === "Confirmed") &&
          appointmentMatchesDoctor(row, doc)
        );
      });
    }

    queueUpdatingIds[key] = true;
    renderLiveQueueControls();

    window.supabaseClient
      .from("doctors")
      .update({
        current_serial: nextSerial,
        queue_updated_date: today
      })
      .eq("id", doc.id)
      .then(function (res) {
        if (res.error) {
          showToast("Queue update failed: " + res.error.message, true);
          return;
        }
        doc.current_serial = nextSerial;
        doc.queue_updated_date = today;
        lastKnownAdminSerials[key] = nextSerial;
        if (nextSerial > 0 && nextSerial !== currentNum) {
          markAdminQueueSerialPop(doc.id);
        }

        if (prevRowsToComplete.length > 0) {
          var prevIds = prevRowsToComplete.map(function (r) { return r.id; });
          return window.supabaseClient
            .from("appointments")
            .update({ status: "Completed" })
            .in("id", prevIds)
            .then(function (compRes) {
              var prevCode = formatSerialCode(currentNum);
              if (!compRes.error) {
                prevRowsToComplete.forEach(function (r) { r.status = "Completed"; });
                var completedIdSet = {};
                prevIds.forEach(function (cid) { completedIdSet[String(cid)] = true; });
                appointments.forEach(function (r) {
                  if (completedIdSet[String(r.id)]) r.status = "Completed";
                });
                updateCounters();
                renderTable();
                invalidateReportCache();
                showToast(
                  (doc.name_en || doc.name_bn) +
                    " — Now Serving " + formatSerialCode(nextSerial) +
                    " (" + prevCode + " Completed ✓)"
                );
              } else {
                showToast((doc.name_en || doc.name_bn) + " — Now Serving " + formatSerialCode(nextSerial));
              }
            });
        }

        var label = nextSerial > 0
          ? "Now Serving " + formatSerialCode(nextSerial)
          : "Queue Reset";
        showToast((doc.name_en || doc.name_bn) + " — " + label);
      })
      .catch(function (err) {
        showToast((err && err.message) || "Failed to update live queue", true);
      })
      .finally(function () {
        delete queueUpdatingIds[key];
        renderLiveQueueControls();
      });
  }

  window.updateDoctorQueue = updateDoctorQueue;

  function loadDoctors(silent) {
    if (!window.supabaseClient) return Promise.resolve();
    var icon = $("refreshIcon");
    if (icon && !silent) icon.classList.add("animate-spin");

    return window.supabaseClient
      .from("doctors")
      .select("*")
      .order("display_order", { ascending: true })
      .order("id", { ascending: true })
      .then(function (res) {
        if (res.error) {
          if (activeTab === "doctors") {
            setDbError("Doctors table: " + res.error.message);
          }
          return;
        }
        if (activeTab === "doctors") setDbError("");
        var nextDocs = Array.isArray(res.data) ? res.data : [];
        var todayStr = todayIso();
        var nextSerialMap = {};
        nextDocs.forEach(function (d) {
          var dKey = String(d.id);
          var isToday = String(d.queue_updated_date || "").slice(0, 10) === todayStr;
          var serialNow = isToday && Number(d.current_serial) > 0 ? Number(d.current_serial) : 0;
          nextSerialMap[dKey] = serialNow;
          if (hasSeededAdminSerials && serialNow > 0 && serialNow !== (lastKnownAdminSerials[dKey] || 0)) {
            markAdminQueueSerialPop(d.id);
          }
        });
        lastKnownAdminSerials = nextSerialMap;
        hasSeededAdminSerials = true;

        doctorsList = nextDocs;
        updateDoctorCounters();
        renderLiveQueueControls();
        renderDoctorsTable();
        populateModalPresets();
        populateDoctorFilter();
      })
      .catch(function (err) {
        if (activeTab === "doctors") {
          setDbError((err && err.message) || "Failed to load doctors.");
        }
      })
      .finally(function () {
        if (icon) icon.classList.remove("animate-spin");
      });
  }

  function handleToggleDoctorActive(btn) {
    var idStr = btn.getAttribute("data-toggle-doctor");
    var doc = findDoctorById(idStr);
    if (!doc) return;

    var prevState = doc.is_active !== false;
    var nextState = !prevState;
    btn.disabled = true;

    window.supabaseClient
      .from("doctors")
      .update({ is_active: nextState })
      .eq("id", doc.id)
      .then(function (res) {
        if (res.error) {
          showToast("Failed to update status: " + res.error.message, true);
          return;
        }
        doc.is_active = nextState;
        updateDoctorCounters();
        renderLiveQueueControls();
        renderDoctorsTable();
        populateModalPresets();
        showToast((doc.name_en || doc.name_bn) + " is now " + (nextState ? "Active" : "Off-Duty"));
      })
      .catch(function (err) {
        showToast((err && err.message) || "Network error", true);
      })
      .finally(function () {
        btn.disabled = false;
      });
  }

  /* ------------ Doctor Photo Compression & Supabase Storage Helpers ------------ */
  function normalizeDoctorPhotoKey(name) {
    var s = String(name || "");
    if (typeof s.normalize === "function") s = s.normalize("NFC");
    return s
      .trim()
      .toLowerCase()
      .replace(/^ডা[.:ঃ]?\s*/, "ডা.")
      .replace(/মো[.:ঃ]\s*/g, "মোঃ ")
      .replace(/^dr\.?\s*/i, "dr.")
      .replace(/\s+/g, " ");
  }

  function findFallbackDoctorPoster(doc) {
    if (!doc || !Array.isArray(window.DOCTORS)) return "";
    var enKey = normalizeDoctorPhotoKey(doc.name_en);
    var bnKey = normalizeDoctorPhotoKey(doc.name_bn);
    var match = window.DOCTORS.find(function (d) {
      return (
        (enKey && d.name && d.name.en && normalizeDoctorPhotoKey(d.name.en) === enKey) ||
        (bnKey && d.name && d.name.bn && normalizeDoctorPhotoKey(d.name.bn) === bnKey)
      );
    });
    return match && match.poster ? match.poster : "";
  }

  function resolveDoctorDisplayPhoto(doc) {
    var uploaded = doc && doc.photo_url ? String(doc.photo_url).trim() : "";
    if (uploaded) return { url: uploaded, isUploaded: true };
    var fallback = findFallbackDoctorPoster(doc);
    if (fallback) return { url: fallback, isUploaded: false };
    return { url: "", isUploaded: false };
  }

  function extractStoragePathFromPublicUrl(url) {
    var raw = String(url || "").trim();
    if (!raw) return "";
    var marker = "/storage/v1/object/public/" + DOCTOR_PHOTOS_BUCKET + "/";
    var idx = raw.indexOf(marker);
    if (idx === -1) return "";
    var pathPart = raw.slice(idx + marker.length).split("?")[0];
    try {
      return decodeURIComponent(pathPart);
    } catch (e) {
      return pathPart;
    }
  }

  function deleteDoctorPhotoFromStorage(url) {
    if (!window.supabaseClient || !window.supabaseClient.storage) return Promise.resolve();
    var storagePath = extractStoragePathFromPublicUrl(url);
    if (!storagePath) return Promise.resolve();
    return window.supabaseClient.storage
      .from(DOCTOR_PHOTOS_BUCKET)
      .remove([storagePath])
      .catch(function () { /* best-effort storage cleanup */ });
  }

  function compressDoctorPhotoToWebP(file) {
    return new Promise(function (resolve, reject) {
      if (!file) {
        reject(new Error("No image file selected."));
        return;
      }
      var isImage =
        (file.type && file.type.indexOf("image/") === 0) ||
        /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name || "");
      if (!isImage) {
        reject(new Error("Please select a valid image file (JPG, PNG, or WebP)."));
        return;
      }
      if (file.size > DOCTOR_PHOTO_MAX_RAW_BYTES) {
        reject(new Error("Image is too large (max 15 MB before compression)."));
        return;
      }

      var objectUrl = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(objectUrl);
        var natW = img.naturalWidth || img.width;
        var natH = img.naturalHeight || img.height;
        if (!natW || !natH) {
          reject(new Error("Could not read image dimensions."));
          return;
        }

        // Smart square portrait crop (biases tall phone photos toward head/shoulders)
        var side = Math.min(natW, natH);
        var sx = Math.round((natW - side) / 2);
        var sy = natH > natW ? Math.round((natH - side) * 0.2) : Math.round((natH - side) / 2);
        var target = Math.min(DOCTOR_PHOTO_MAX_DIM, side);

        var canvas = document.createElement("canvas");
        canvas.width = target;
        canvas.height = target;
        var ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas image processing is unavailable in this browser."));
          return;
        }

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, target, target);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, sx, sy, side, side, 0, 0, target, target);

        canvas.toBlob(function (webpBlob) {
          if (webpBlob && webpBlob.type === "image/webp") {
            resolve({
              blob: webpBlob,
              mime: "image/webp",
              ext: "webp",
              width: target,
              height: target
            });
            return;
          }
          // Graceful fallback for older browsers (e.g. legacy Safari) without WebP canvas encoding
          canvas.toBlob(function (jpgBlob) {
            if (!jpgBlob) {
              reject(new Error("Could not compress selected image."));
              return;
            }
            resolve({
              blob: jpgBlob,
              mime: "image/jpeg",
              ext: "jpg",
              width: target,
              height: target
            });
          }, "image/jpeg", 0.85);
        }, "image/webp", DOCTOR_PHOTO_QUALITY);
      };
      img.onerror = function () {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("Failed to load image. Please try another JPG, PNG, or WebP photo."));
      };
      img.src = objectUrl;
    });
  }

  function uploadDoctorPhotoToStorage(blob, ext, mime, doctorName) {
    if (!window.supabaseClient || !window.supabaseClient.storage) {
      return Promise.reject(new Error("Supabase Storage client is unavailable."));
    }
    var slug = String(doctorName || "doctor")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "doctor";
    var rand = Math.random().toString(36).slice(2, 7);
    var filePath = "doctor-" + slug + "-" + Date.now() + "-" + rand + "." + (ext || "webp");

    return window.supabaseClient.storage
      .from(DOCTOR_PHOTOS_BUCKET)
      .upload(filePath, blob, {
        contentType: mime || "image/webp",
        cacheControl: "31536000",
        upsert: false
      })
      .then(function (uploadRes) {
        if (uploadRes.error) {
          throw new Error(uploadRes.error.message || "Photo upload failed.");
        }
        var pub = window.supabaseClient.storage
          .from(DOCTOR_PHOTOS_BUCKET)
          .getPublicUrl(filePath);
        var publicUrl = pub && pub.data && pub.data.publicUrl ? pub.data.publicUrl : "";
        if (!publicUrl) {
          throw new Error("Uploaded photo succeeded, but public URL could not be resolved.");
        }
        return publicUrl;
      });
  }

  function resetDoctorPhotoState() {
    if (pendingDoctorPhotoPreviewUrl) {
      URL.revokeObjectURL(pendingDoctorPhotoPreviewUrl);
      pendingDoctorPhotoPreviewUrl = "";
    }
    pendingDoctorPhotoBlob = null;
    pendingDoctorPhotoMime = "image/webp";
    pendingDoctorPhotoExt = "webp";
    removeDoctorPhotoFlag = false;
    isCompressingDoctorPhoto = false;
    var input = $("dPhotoInput");
    if (input) input.value = "";
  }

  function setDoctorPhotoPreviewUI(url, metaText, metaTone, canRemove, pickText) {
    var previewImg = $("dPhotoPreview");
    var placeholder = $("dPhotoPlaceholder");
    var metaEl = $("dPhotoMeta");
    var removeBtn = $("dPhotoRemoveBtn");
    var pickLabel = $("dPhotoPickLabel");

    if (previewImg && placeholder) {
      if (url) {
        previewImg.src = url;
        previewImg.classList.remove("hidden");
        placeholder.classList.add("hidden");
      } else {
        previewImg.removeAttribute("src");
        previewImg.classList.add("hidden");
        placeholder.classList.remove("hidden");
      }
    }
    if (metaEl) {
      metaEl.textContent = metaText || "Optional · Auto-compressed to WebP for fast mobile loading";
      metaEl.className =
        "text-[11px] mt-0.5 truncate " +
        (metaTone === "ok"
          ? "text-emerald-700 font-semibold"
          : metaTone === "warn"
            ? "text-amber-700 font-semibold"
            : "text-slate-500");
    }
    if (removeBtn) {
      removeBtn.classList.toggle("hidden", !canRemove);
    }
    if (pickLabel) {
      pickLabel.innerHTML =
        '<svg class="w-3.5 h-3.5 shrink-0"><use href="#i-camera"/></svg><span>' +
        escapeHtml(pickText || "Upload Photo") +
        "</span>";
    }
  }

  function syncDoctorPhotoModalUI(existingDoc) {
    if (pendingDoctorPhotoBlob && pendingDoctorPhotoPreviewUrl) {
      var kb = Math.max(1, Math.round(pendingDoctorPhotoBlob.size / 1024));
      setDoctorPhotoPreviewUI(
        pendingDoctorPhotoPreviewUrl,
        "Ready: " + kb + " KB " + pendingDoctorPhotoExt.toUpperCase() + " (compressed)",
        "ok",
        true,
        "Change Photo"
      );
      return;
    }

    var savedUrl = ($("dPhotoUrl") && $("dPhotoUrl").value || "").trim();
    if (savedUrl && !removeDoctorPhotoFlag) {
      setDoctorPhotoPreviewUI(
        savedUrl,
        "Saved in Supabase Storage",
        "ok",
        true,
        "Replace Photo"
      );
      return;
    }

    var fallbackUrl = existingDoc ? findFallbackDoctorPoster(existingDoc) : "";
    if (removeDoctorPhotoFlag) {
      setDoctorPhotoPreviewUI(
        fallbackUrl,
        fallbackUrl
          ? "Uploaded photo will be removed (falls back to built-in photo)"
          : "Uploaded photo will be removed on Save",
        "warn",
        false,
        "Upload Photo"
      );
      return;
    }

    if (fallbackUrl) {
      setDoctorPhotoPreviewUI(
        fallbackUrl,
        "Using built-in clinic photo · upload to replace",
        "muted",
        false,
        "Replace Photo"
      );
      return;
    }

    setDoctorPhotoPreviewUI(
      "",
      "Optional · Auto-compressed to WebP for fast mobile loading",
      "muted",
      false,
      "Upload Photo"
    );
  }

  function handleDoctorPhotoInputChange(e) {
    var input = e.target;
    var file = input && input.files && input.files[0];
    if (!file) return;

    showDoctorModalError("");
    isCompressingDoctorPhoto = true;
    var saveBtn = $("doctorModalSaveBtn");
    if (saveBtn) saveBtn.disabled = true;
    setDoctorPhotoPreviewUI(
      pendingDoctorPhotoPreviewUrl || ($("dPhotoUrl") && $("dPhotoUrl").value) || "",
      "Optimizing photo to WebP…",
      "muted",
      false,
      "Optimizing…"
    );

    compressDoctorPhotoToWebP(file)
      .then(function (result) {
        if (pendingDoctorPhotoPreviewUrl) {
          URL.revokeObjectURL(pendingDoctorPhotoPreviewUrl);
        }
        pendingDoctorPhotoBlob = result.blob;
        pendingDoctorPhotoMime = result.mime;
        pendingDoctorPhotoExt = result.ext;
        pendingDoctorPhotoPreviewUrl = URL.createObjectURL(result.blob);
        removeDoctorPhotoFlag = false;

        var kb = Math.max(1, Math.round(result.blob.size / 1024));
        setDoctorPhotoPreviewUI(
          pendingDoctorPhotoPreviewUrl,
          "Ready: " + kb + " KB " + result.ext.toUpperCase() + " (" + result.width + "×" + result.height + ")",
          "ok",
          true,
          "Change Photo"
        );
      })
      .catch(function (err) {
        if (input) input.value = "";
        showDoctorModalError((err && err.message) || "Could not process selected photo.");
        var editingId = $("dId") ? $("dId").value : "";
        syncDoctorPhotoModalUI(editingId ? findDoctorById(editingId) : null);
      })
      .finally(function () {
        isCompressingDoctorPhoto = false;
        if (saveBtn) saveBtn.disabled = false;
      });
  }

  function handleDoctorPhotoRemove() {
    if (pendingDoctorPhotoPreviewUrl) {
      URL.revokeObjectURL(pendingDoctorPhotoPreviewUrl);
      pendingDoctorPhotoPreviewUrl = "";
    }
    var hadStaged = !!pendingDoctorPhotoBlob;
    pendingDoctorPhotoBlob = null;
    var input = $("dPhotoInput");
    if (input) input.value = "";

    var savedUrl = ($("dPhotoUrl") && $("dPhotoUrl").value || "").trim();
    if (!hadStaged && savedUrl) {
      removeDoctorPhotoFlag = true;
    } else if (hadStaged && savedUrl) {
      // Discarded staged replacement; keep existing saved photo visible
      removeDoctorPhotoFlag = false;
    }

    var editingId = $("dId") ? $("dId").value : "";
    syncDoctorPhotoModalUI(editingId ? findDoctorById(editingId) : null);
  }

  function showDoctorModalError(msg) {
    var errEl = $("doctorModalError");
    if (!errEl) return;
    if (!msg) {
      errEl.textContent = "";
      errEl.classList.add("hidden");
    } else {
      errEl.textContent = msg;
      errEl.classList.remove("hidden");
    }
  }

  function openAddDoctorModal() {
    resetDoctorPhotoState();
    $("dId").value = "";
    if ($("dPhotoUrl")) $("dPhotoUrl").value = "";
    $("dNameBn").value = "";
    $("dNameEn").value = "";
    $("dQualifications").value = "";
    $("dSpecialtyBn").value = "";
    $("dSpecialtyEn").value = "";
    $("dVisitingDays").value = "";
    $("dVisitingHours").value = "";
    $("dRoomNo").value = "";
    $("dDisplayOrder").value = "";
    $("dIsActive").checked = true;
    syncDoctorPhotoModalUI(null);

    $("doctorModalTitle").textContent = "+ নতুন ডাক্তার যোগ করুন (Add Doctor)";
    $("doctorModalSubtitle").textContent = "Add a specialist doctor to the live clinic directory";
    $("doctorModalSaveBtn").textContent = "Add Doctor";
    showDoctorModalError("");

    var dlg = $("doctorModal");
    if (dlg && typeof dlg.showModal === "function") dlg.showModal();
    if (window.innerWidth >= 768) {
      setTimeout(function () { $("dNameBn").focus(); }, 60);
    }
  }

  function openEditDoctorModal(idStr) {
    var doc = findDoctorById(idStr);
    if (!doc) return;

    resetDoctorPhotoState();
    $("dId").value = String(doc.id);
    if ($("dPhotoUrl")) $("dPhotoUrl").value = doc.photo_url ? String(doc.photo_url).trim() : "";
    $("dNameBn").value = doc.name_bn || "";
    $("dNameEn").value = doc.name_en || "";
    $("dQualifications").value = doc.qualifications || "";
    $("dSpecialtyBn").value = doc.specialty_bn || "";
    $("dSpecialtyEn").value = doc.specialty_en || "";
    $("dVisitingDays").value = doc.visiting_days || "";
    $("dVisitingHours").value = doc.visiting_hours || "";
    $("dRoomNo").value = doc.room_no || "";
    $("dDisplayOrder").value =
      doc.display_order != null && doc.display_order !== "" ? String(doc.display_order) : "";
    $("dIsActive").checked = doc.is_active !== false;
    syncDoctorPhotoModalUI(doc);

    $("doctorModalTitle").textContent = "Edit Doctor Details";
    $("doctorModalSubtitle").textContent = "Update photo, chamber schedule, qualifications, room, display order, or duty status";
    $("doctorModalSaveBtn").textContent = "Save Changes";
    showDoctorModalError("");

    var dlg = $("doctorModal");
    if (dlg && typeof dlg.showModal === "function") dlg.showModal();
  }

  function closeDoctorModal() {
    resetDoctorPhotoState();
    var dlg = $("doctorModal");
    if (dlg && dlg.open) dlg.close();
  }

  function handleDoctorModalSubmit(e) {
    e.preventDefault();
    if (isCompressingDoctorPhoto) {
      showDoctorModalError("Please wait a moment while the photo finishes optimizing…");
      return;
    }

    var editingIdStr = $("dId").value;
    var name_bn = ($("dNameBn").value || "").trim();
    var name_en = ($("dNameEn").value || "").trim();
    var qualifications = ($("dQualifications").value || "").trim();
    var specialty_bn = ($("dSpecialtyBn").value || "").trim();
    var specialty_en = ($("dSpecialtyEn").value || "").trim();
    var visiting_days = ($("dVisitingDays").value || "").trim();
    var visiting_hours = ($("dVisitingHours").value || "").trim();
    var room_no = ($("dRoomNo").value || "").trim();
    var rawDisplayOrder = toAsciiDigits(($("dDisplayOrder").value || "").trim());
    var is_active = !!$("dIsActive").checked;

    if (!name_bn) {
      showDoctorModalError("Please enter the doctor's Bangla name.");
      $("dNameBn").focus();
      return;
    }
    if (!name_en) {
      showDoctorModalError("Please enter the doctor's English name.");
      $("dNameEn").focus();
      return;
    }
    if (!specialty_bn) {
      showDoctorModalError("Please enter the specialty in Bangla.");
      $("dSpecialtyBn").focus();
      return;
    }
    if (!specialty_en) {
      showDoctorModalError("Please enter the specialty in English.");
      $("dSpecialtyEn").focus();
      return;
    }
    if (!visiting_days) {
      showDoctorModalError("Please enter visiting days (e.g. Daily or Friday, Tuesday).");
      $("dVisitingDays").focus();
      return;
    }
    if (!visiting_hours) {
      showDoctorModalError("Please enter visiting hours (e.g. 9:00 AM – 4:00 PM).");
      $("dVisitingHours").focus();
      return;
    }

    var parsedOrder = null;
    if (rawDisplayOrder !== "") {
      parsedOrder = parseInt(rawDisplayOrder, 10);
      if (isNaN(parsedOrder) || parsedOrder < 1) {
        showDoctorModalError("Display Order must be a positive number (1 or higher).");
        $("dDisplayOrder").focus();
        return;
      }
    }

    var existing = editingIdStr ? findDoctorById(editingIdStr) : null;
    var previousPhotoUrl = existing && existing.photo_url ? String(existing.photo_url).trim() : "";
    var stagedBlob = pendingDoctorPhotoBlob;
    var stagedExt = pendingDoctorPhotoExt;
    var stagedMime = pendingDoctorPhotoMime;
    var shouldRemovePhoto = removeDoctorPhotoFlag;
    var newlyUploadedUrl = "";

    var payload = {
      name_bn: name_bn,
      name_en: name_en,
      qualifications: qualifications || null,
      specialty_bn: specialty_bn,
      specialty_en: specialty_en,
      visiting_days: visiting_days,
      visiting_hours: visiting_hours,
      room_no: room_no || null,
      is_active: is_active
    };

    // Only set display_order when explicitly provided; leaving blank on Add lets the DB auto-assign
    if (parsedOrder !== null) {
      payload.display_order = parsedOrder;
    }

    var saveBtn = $("doctorModalSaveBtn");
    saveBtn.disabled = true;
    var originalText = saveBtn.textContent;
    saveBtn.textContent = stagedBlob ? "Uploading photo…" : "Saving…";
    showDoctorModalError("");

    var uploadStep = stagedBlob
      ? uploadDoctorPhotoToStorage(stagedBlob, stagedExt, stagedMime, name_en || name_bn).then(function (url) {
          newlyUploadedUrl = url;
          payload.photo_url = url;
          saveBtn.textContent = "Saving…";
        })
      : Promise.resolve().then(function () {
          if (shouldRemovePhoto) {
            payload.photo_url = null;
          }
        });

    uploadStep
      .then(function () {
        if (editingIdStr) {
          var targetId = existing ? existing.id : editingIdStr;
          return window.supabaseClient
            .from("doctors")
            .update(payload)
            .eq("id", targetId);
        }
        return window.supabaseClient
          .from("doctors")
          .insert([payload]);
      })
      .then(function (res) {
        if (res.error) {
          if (newlyUploadedUrl) {
            deleteDoctorPhotoFromStorage(newlyUploadedUrl);
          }
          var errMsg = res.error.message || "Could not save doctor.";
          if (/photo_url/i.test(errMsg)) {
            errMsg =
              "Database needs the new photo_url column — run the updated supabase-schema.sql in Supabase SQL Editor, then save again.";
          }
          showDoctorModalError(errMsg);
          return;
        }
        if (previousPhotoUrl && (newlyUploadedUrl || shouldRemovePhoto)) {
          deleteDoctorPhotoFromStorage(previousPhotoUrl);
        }
        closeDoctorModal();
        showToast(
          editingIdStr
            ? (newlyUploadedUrl ? "Doctor photo & details updated" : "Doctor details updated")
            : (newlyUploadedUrl ? "New doctor added with photo" : "New doctor added")
        );
        return loadDoctors(true);
      })
      .catch(function (err) {
        if (newlyUploadedUrl) {
          deleteDoctorPhotoFromStorage(newlyUploadedUrl);
        }
        var msg = (err && err.message) || "Network error while saving doctor.";
        if (/bucket/i.test(msg) || /row-level security/i.test(msg)) {
          msg =
            "Storage bucket '" + DOCTOR_PHOTOS_BUCKET +
            "' is not set up yet — run the updated supabase-schema.sql in Supabase SQL Editor, then try again. (" + msg + ")";
        }
        showDoctorModalError(msg);
      })
      .finally(function () {
        saveBtn.disabled = false;
        saveBtn.textContent = originalText;
      });
  }

  function seedHardcodedDoctors() {
    if (!window.supabaseClient || !Array.isArray(window.DOCTORS) || !window.DOCTORS.length) return;
    var btn = $("seedDoctorsBtn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Importing…";
    }

    var specs = window.SPECIALTIES || {};
    var dayLabels = window.DAY_LABELS || {};

    var rows = window.DOCTORS.map(function (doc, idx) {
      var spBn = (doc.specialties || []).map(function (k) { return specs[k] ? specs[k].bn : k; }).join(", ");
      var spEn = (doc.specialties || []).map(function (k) { return specs[k] ? specs[k].en : k; }).join(", ");

      var daysArr = [];
      var hoursArr = [];
      (doc.schedule || []).forEach(function (slot) {
        if (slot.daily) {
          if (daysArr.indexOf("Daily") === -1) daysArr.push("Daily");
        } else if (Array.isArray(slot.days)) {
          slot.days.forEach(function (dk) {
            var lbl = dayLabels[dk] ? dayLabels[dk].en : dk;
            if (daysArr.indexOf(lbl) === -1) daysArr.push(lbl);
          });
        }
        if (slot.bn) hoursArr.push(slot.bn);
      });

      return {
        name_bn: doc.name.bn,
        name_en: doc.name.en,
        qualifications: doc.degrees.bn || doc.degrees.en || "",
        specialty_bn: spBn || doc.focus.bn || "",
        specialty_en: spEn || doc.focus.en || "",
        visiting_days: daysArr.join(", ") || "Daily",
        visiting_hours: hoursArr.join(" / ") || "",
        room_no: null,
        display_order: idx + 1,
        is_active: true
      };
    });

    window.supabaseClient
      .from("doctors")
      .insert(rows)
      .then(function (res) {
        if (res.error) {
          showToast("Import failed: " + res.error.message, true);
          return;
        }
        showToast("Imported " + rows.length + " clinic doctors");
        return loadDoctors(true);
      })
      .catch(function (err) {
        showToast((err && err.message) || "Import failed", true);
      })
      .finally(function () {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Import " + window.DOCTORS.length + " Existing Clinic Doctors";
        }
      });
  }

  /* ------------ Unified Delete Confirmation Logic (Serials & Doctors) ------------ */
  function openDeleteModal(idStr) {
    if (!isAdminRole()) {
      showToast("Only Director / Admin can delete serial records.", true);
      return;
    }
    var row = findRowById(idStr);
    if (!row) return;
    pendingDeleteTarget = { type: "appointment", row: row };
    if ($("delModalTitle")) $("delModalTitle").textContent = "Delete Serial Record?";
    if ($("delModalDesc")) {
      $("delModalDesc").innerHTML =
        'Are you sure you want to permanently remove the serial for <strong class="text-slate-900">' +
        escapeHtml((row.patient_name || "Unnamed") + " (" + (row.appointment_date || "No date") + ")") +
        "</strong>? This action cannot be undone.";
    }
    var dlg = $("deleteModal");
    if (dlg && typeof dlg.showModal === "function") dlg.showModal();
  }

  function openDeleteDoctorModal(idStr) {
    if (!isAdminRole()) {
      showToast("Only Director / Admin can delete doctors.", true);
      return;
    }
    var doc = findDoctorById(idStr);
    if (!doc) return;
    pendingDeleteTarget = { type: "doctor", row: doc };
    if ($("delModalTitle")) $("delModalTitle").textContent = "Delete Doctor?";
    if ($("delModalDesc")) {
      $("delModalDesc").innerHTML =
        'Are you sure you want to permanently remove <strong class="text-slate-900">' +
        escapeHtml((doc.name_bn || "") + (doc.name_en ? " (" + doc.name_en + ")" : "")) +
        "</strong> from the doctors directory? This action cannot be undone.";
    }
    var dlg = $("deleteModal");
    if (dlg && typeof dlg.showModal === "function") dlg.showModal();
  }

  function closeDeleteModal() {
    pendingDeleteTarget = null;
    var dlg = $("deleteModal");
    if (dlg && dlg.open) dlg.close();
  }

  function confirmDelete() {
    if (!isAdminRole()) {
      closeDeleteModal();
      showToast("Only Director / Admin can delete records.", true);
      return;
    }
    if (!pendingDeleteTarget) return;
    var target = pendingDeleteTarget;
    var tableName = target.type === "doctor" ? "doctors" : "appointments";
    var btn = $("delConfirmBtn");
    btn.disabled = true;
    btn.textContent = "Deleting…";

    window.supabaseClient
      .from(tableName)
      .delete()
      .eq("id", target.row.id)
      .then(function (res) {
        if (res.error) {
          showToast("Delete failed: " + res.error.message, true);
          return;
        }
        if (target.type === "doctor") {
          if (target.row && target.row.photo_url) {
            deleteDoctorPhotoFromStorage(target.row.photo_url);
          }
          doctorsList = doctorsList.filter(function (d) { return d.id !== target.row.id; });
          updateDoctorCounters();
          renderLiveQueueControls();
          renderDoctorsTable();
          populateModalPresets();
          populateDoctorFilter();
          showToast("Doctor deleted");
        } else {
          appointments = appointments.filter(function (r) { return r.id !== target.row.id; });
          todayQueueAppointments = todayQueueAppointments.filter(function (r) { return r.id !== target.row.id; });
          updateCounters();
          renderTable();
          renderLiveQueueControls();
          invalidateReportCache();
          showToast("Serial record deleted");
        }
        closeDeleteModal();
      })
      .catch(function (err) {
        showToast((err && err.message) || "Delete failed", true);
      })
      .finally(function () {
        btn.disabled = false;
        btn.textContent = "Yes, Delete";
      });
  }

  /* ------------ Realtime Subscription (Auto-Sync + New-Booking Alert) ------------ */
  function startRealtimeSync() {
    if (!window.supabaseClient || realtimeChannel) return;
    try {
      realtimeChannel = window.supabaseClient
        .channel("admin-clinic-feed")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "appointments" },
          function (payload) {
            handleIncomingRealtimeBooking(payload && payload.new ? payload.new : null);
            scheduleRealtimeAppointmentsReload();
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "appointments" },
          function () {
            scheduleRealtimeAppointmentsReload();
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "appointments" },
          function () {
            scheduleRealtimeAppointmentsReload();
          }
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "doctors" },
          function () {
            loadDoctors(true);
          }
        )
        .subscribe();
    } catch (e) {
      /* Realtime is optional; manual refresh always works */
    }
  }

  function stopRealtimeSync() {
    if (realtimeChannel && window.supabaseClient) {
      try {
        window.supabaseClient.removeChannel(realtimeChannel);
      } catch (e) { /* ignore */ }
      realtimeChannel = null;
    }
  }

  /* ------------ Hospital Management Analytics & Reports ------------ */
  var REPORT_WEEKDAYS = [
    { dow: 6, en: "Saturday", bn: "শনিবার", shortLabel: "শনি (Sat)" },
    { dow: 0, en: "Sunday", bn: "রবিবার", shortLabel: "রবি (Sun)" },
    { dow: 1, en: "Monday", bn: "সোমবার", shortLabel: "সোম (Mon)" },
    { dow: 2, en: "Tuesday", bn: "মঙ্গলবার", shortLabel: "মঙ্গল (Tue)" },
    { dow: 3, en: "Wednesday", bn: "বুধবার", shortLabel: "বুধ (Wed)" },
    { dow: 4, en: "Thursday", bn: "বৃহস্পতিবার", shortLabel: "বৃহঃ (Thu)" },
    { dow: 5, en: "Friday", bn: "শুক্রবার", shortLabel: "শুক্র (Fri)" }
  ];

  function parseIsoDateLocal(iso) {
    if (!iso) return null;
    var parts = String(iso).slice(0, 10).split("-");
    if (parts.length !== 3) return null;
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    var d = parseInt(parts[2], 10);
    if (isNaN(y) || isNaN(m) || isNaN(d)) return null;
    var dt = new Date(y, m - 1, d);
    return isNaN(dt.getTime()) ? null : dt;
  }

  function getMonthRangeIso(monthOffset) {
    var now = new Date();
    var first = new Date(now.getFullYear(), now.getMonth() + (monthOffset || 0), 1);
    var last = new Date(now.getFullYear(), now.getMonth() + (monthOffset || 0) + 1, 0);
    return {
      from: first.toLocaleDateString("en-CA"),
      to: last.toLocaleDateString("en-CA")
    };
  }

  function diffDaysInclusive(fromIso, toIso) {
    var a = parseIsoDateLocal(fromIso);
    var b = parseIsoDateLocal(toIso);
    if (!a || !b) return 1;
    var utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    var utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.max(1, Math.round((utcB - utcA) / 86400000) + 1);
  }

  function formatReportShortDate(iso) {
    var dt = parseIsoDateLocal(iso);
    if (!dt) return String(iso || "");
    var md = dt.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    var wd = dt.toLocaleDateString("en-US", { weekday: "short" });
    return md + " · " + wd;
  }

  function formatReportMonthLabel(ym) {
    var parts = String(ym || "").split("-");
    if (parts.length !== 2) return String(ym || "");
    var dt = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
    if (isNaN(dt.getTime())) return String(ym || "");
    return dt.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  }

  function classifyAppointmentOutcome(row, todayStr) {
    var status = row && row.status ? String(row.status) : "Pending";
    var dateStr = row && row.appointment_date ? String(row.appointment_date).slice(0, 10) : "";
    if (status === "Completed") return "completed";
    if (status === "Cancelled") return "cancelled";
    if (dateStr && dateStr < todayStr) return "no_show";
    if (status === "Confirmed") return "confirmed";
    return "pending";
  }

  function formatOutcomeCsvLabel(bucket) {
    if (bucket === "completed") return "Completed";
    if (bucket === "confirmed") return "Confirmed (Active)";
    if (bucket === "pending") return "Pending (Active)";
    if (bucket === "cancelled") return "Cancelled";
    return "Past Unattended (Likely No-Show)";
  }

  function getWeekdayInfoByDow(dow) {
    for (var i = 0; i < REPORT_WEEKDAYS.length; i++) {
      if (REPORT_WEEKDAYS[i].dow === dow) return REPORT_WEEKDAYS[i];
    }
    return null;
  }

  function updateReportPresetButtons() {
    var activeCls =
      "rounded-lg border border-teal-700 bg-teal-700 text-white px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors duration-200 cursor-pointer";
    var idleCls =
      "rounded-lg border border-slate-200 bg-slate-50 hover:bg-teal-50 hover:border-teal-200 hover:text-teal-800 text-slate-700 px-2.5 py-1.5 text-xs font-semibold transition-colors duration-200 cursor-pointer";

    document.querySelectorAll("[data-report-preset]").forEach(function (btn) {
      var key = btn.getAttribute("data-report-preset");
      btn.className = key === reportState.preset ? activeCls : idleCls;
    });
  }

  function invalidateReportCache() {
    if (!reportState.loaded) return;
    if (activeTab === "reports" && !reportState.loading) {
      loadReportData(true);
    } else {
      reportState.loaded = false;
    }
  }

  function applyReportPreset(presetKey, silent) {
    var today = todayIso();
    var fromVal = today;
    var toVal = today;

    if (presetKey === "today") {
      fromVal = today;
      toVal = today;
    } else if (presetKey === "7d") {
      fromVal = addDaysIso(today, -6);
      toVal = today;
    } else if (presetKey === "last_month") {
      var prev = getMonthRangeIso(-1);
      fromVal = prev.from;
      toVal = prev.to;
    } else if (presetKey === "90d") {
      fromVal = addDaysIso(today, -89);
      toVal = today;
    } else {
      presetKey = "this_month";
      var cur = getMonthRangeIso(0);
      fromVal = cur.from;
      toVal = cur.to;
    }

    reportState.preset = presetKey;
    reportState.from = fromVal;
    reportState.to = toVal;

    if ($("reportFromDate")) $("reportFromDate").value = fromVal;
    if ($("reportToDate")) $("reportToDate").value = toVal;
    updateReportPresetButtons();

    return loadReportData(!!silent);
  }

  function loadReportData(silent) {
    if (!window.supabaseClient) return Promise.resolve();
    if (!reportState.from || !reportState.to) {
      return applyReportPreset("this_month", !!silent);
    }

    var reqId = ++reportRequestSeq;
    reportState.loading = true;

    var loader = $("reportLoadingState");
    var applyBtn = $("reportApplyBtn");
    var icon = $("refreshIcon");
    if (loader && !silent) loader.classList.remove("hidden");
    if (applyBtn && !silent) {
      applyBtn.disabled = true;
      applyBtn.textContent = "Loading…";
    }
    if (icon && !silent) icon.classList.add("animate-spin");

    var fromIso = reportState.from;
    var toIso = reportState.to;

    function fetchChunk(offset, acc) {
      return window.supabaseClient
        .from("appointments")
        .select("id, serial_no, patient_name, patient_phone, doctor_name, department, appointment_date, status, notes, created_at")
        .gte("appointment_date", fromIso)
        .lte("appointment_date", toIso)
        .order("appointment_date", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + REPORT_PAGE_SIZE - 1)
        .then(function (res) {
          if (res.error) {
            throw new Error(res.error.message || "Failed to load report data.");
          }
          var batch = Array.isArray(res.data) ? res.data : [];
          var combined = acc.concat(batch);
          if (batch.length === REPORT_PAGE_SIZE && combined.length < REPORT_MAX_ROWS) {
            return fetchChunk(offset + REPORT_PAGE_SIZE, combined);
          }
          return {
            rows: combined,
            hitLimit: combined.length >= REPORT_MAX_ROWS && batch.length === REPORT_PAGE_SIZE
          };
        });
    }

    return fetchChunk(0, [])
      .then(function (result) {
        if (reqId !== reportRequestSeq) return;
        setDbError("");
        reportState.rows = result.rows;
        reportState.loaded = true;
        reportState.hitLimit = !!result.hitLimit;
        renderReports();
      })
      .catch(function (err) {
        if (reqId !== reportRequestSeq) return;
        var msg = (err && err.message) || "Failed to load analytics report.";
        setDbError(msg);
        showToast(msg, true);
      })
      .finally(function () {
        if (reqId !== reportRequestSeq) return;
        reportState.loading = false;
        if (loader) loader.classList.add("hidden");
        if (applyBtn) {
          applyBtn.disabled = false;
          applyBtn.textContent = "Apply Range";
        }
        if (icon) icon.classList.remove("animate-spin");
      });
  }

  function computeReportMetrics(rows) {
    var list = Array.isArray(rows) ? rows : [];
    var today = todayIso();
    var todayInRange = reportState.from && reportState.to && reportState.from <= today && today <= reportState.to;
    var spanDays = diffDaysInclusive(reportState.from || today, reportState.to || today);
    var trendMode = spanDays <= 35 ? "daily" : "monthly";

    var total = list.length;
    var completed = 0;
    var confirmed = 0;
    var pending = 0;
    var cancelled = 0;
    var noShow = 0;

    var uniqueDatesMap = {};
    var weekdayMap = {};
    REPORT_WEEKDAYS.forEach(function (w) {
      weekdayMap[w.dow] = {
        dow: w.dow,
        en: w.en,
        bn: w.bn,
        shortLabel: w.shortLabel,
        count: 0,
        uniqueDates: {},
        pct: 0,
        uniqueDays: 0,
        avgPerDay: "0",
        isPeak: false
      };
    });

    var trendMap = {};
    var doctorMap = {};

    // Pre-count Today's serials from todayQueueAppointments when Today lies outside the selected range
    var liveTodayByDocKey = {};
    if (!todayInRange && Array.isArray(todayQueueAppointments)) {
      todayQueueAppointments.forEach(function (tRow) {
        var dName = (tRow.doctor_name || "Duty Doctor").trim();
        var dKey = dName.toLowerCase();
        liveTodayByDocKey[dKey] = (liveTodayByDocKey[dKey] || 0) + 1;
      });
    }

    list.forEach(function (row) {
      var dateStr = row && row.appointment_date ? String(row.appointment_date).slice(0, 10) : "";
      var outcome = classifyAppointmentOutcome(row, today);

      if (outcome === "completed") completed++;
      else if (outcome === "confirmed") confirmed++;
      else if (outcome === "pending") pending++;
      else if (outcome === "cancelled") cancelled++;
      else noShow++;

      if (dateStr) {
        uniqueDatesMap[dateStr] = true;
        var dt = parseIsoDateLocal(dateStr);
        if (dt) {
          var wd = weekdayMap[dt.getDay()];
          if (wd) {
            wd.count++;
            wd.uniqueDates[dateStr] = true;
          }
        }

        var bucketKey = trendMode === "daily" ? dateStr : dateStr.slice(0, 7);
        if (!trendMap[bucketKey]) {
          trendMap[bucketKey] = {
            key: bucketKey,
            label: trendMode === "daily" ? formatReportShortDate(bucketKey) : formatReportMonthLabel(bucketKey),
            isToday: trendMode === "daily" && bucketKey === today,
            total: 0,
            completed: 0,
            active: 0,
            cancelled: 0,
            noShow: 0,
            completionPct: 0
          };
        }
        var tb = trendMap[bucketKey];
        tb.total++;
        if (outcome === "completed") tb.completed++;
        else if (outcome === "confirmed" || outcome === "pending") tb.active++;
        else if (outcome === "cancelled") tb.cancelled++;
        else tb.noShow++;
      }

      var rawDoc = (row && row.doctor_name ? String(row.doctor_name) : "").trim() || "Duty Doctor";
      var docKey = rawDoc.toLowerCase();
      if (!doctorMap[docKey]) {
        doctorMap[docKey] = {
          key: docKey,
          nameEn: rawDoc,
          nameBn: lookupBanglaDoctorName(rawDoc),
          department: (row && row.department ? String(row.department).trim() : ""),
          todayCount: todayInRange ? 0 : (liveTodayByDocKey[docKey] || 0),
          total: 0,
          sharePct: 0,
          completed: 0,
          active: 0,
          cancelled: 0,
          noShow: 0,
          cancelNoShow: 0,
          completionPct: 0,
          cancelPct: 0
        };
      }
      var dObj = doctorMap[docKey];
      if (!dObj.department && row && row.department) {
        dObj.department = String(row.department).trim();
      }
      dObj.total++;
      if (todayInRange && dateStr === today) {
        dObj.todayCount++;
      }
      if (outcome === "completed") dObj.completed++;
      else if (outcome === "confirmed" || outcome === "pending") dObj.active++;
      else if (outcome === "cancelled") dObj.cancelled++;
      else dObj.noShow++;
    });

    var active = confirmed + pending;
    var cancelNoShow = cancelled + noShow;
    var completionPct = total ? Math.round((completed / total) * 100) : 0;
    var cancelNoShowPct = total ? Math.round((cancelNoShow / total) * 100) : 0;
    var activeDays = Object.keys(uniqueDatesMap).length;
    var avgPerActiveDay = activeDays ? (total / activeDays).toFixed(1) : "0";

    // Finalize Weekdays (Sat -> Fri)
    var maxWeekdayCount = 0;
    var weekdays = REPORT_WEEKDAYS.map(function (w) {
      var item = weekdayMap[w.dow];
      item.uniqueDays = Object.keys(item.uniqueDates).length;
      item.pct = total ? Math.round((item.count / total) * 100) : 0;
      item.avgPerDay = item.uniqueDays ? (item.count / item.uniqueDays).toFixed(1) : "0";
      if (item.count > maxWeekdayCount) maxWeekdayCount = item.count;
      return item;
    });
    var peakWeekday = null;
    if (maxWeekdayCount > 0) {
      weekdays.forEach(function (w) {
        if (w.count === maxWeekdayCount) {
          w.isPeak = true;
          if (!peakWeekday) peakWeekday = w;
        }
      });
    }

    // Finalize Trend Buckets (fill empty days for short <= 14-day spans so gaps are visible)
    if (trendMode === "daily" && spanDays <= 14 && reportState.from && reportState.to) {
      for (var dIdx = 0; dIdx < spanDays; dIdx++) {
        var dayIso = addDaysIso(reportState.from, dIdx);
        if (!trendMap[dayIso]) {
          trendMap[dayIso] = {
            key: dayIso,
            label: formatReportShortDate(dayIso),
            isToday: dayIso === today,
            total: 0,
            completed: 0,
            active: 0,
            cancelled: 0,
            noShow: 0,
            completionPct: 0
          };
        }
      }
    }

    var trendBuckets = Object.keys(trendMap)
      .sort()
      .map(function (k) {
        var b = trendMap[k];
        b.completionPct = b.total ? Math.round((b.completed / b.total) * 100) : 0;
        return b;
      });

    var peakTrendBucket = null;
    trendBuckets.forEach(function (b) {
      if (b.total > 0 && (!peakTrendBucket || b.total > peakTrendBucket.total)) {
        peakTrendBucket = b;
      }
    });

    // Finalize Doctor-wise Breakdown
    var doctors = Object.keys(doctorMap)
      .map(function (k) {
        var d = doctorMap[k];
        d.cancelNoShow = d.cancelled + d.noShow;
        d.sharePct = total ? Math.round((d.total / total) * 100) : 0;
        d.completionPct = d.total ? Math.round((d.completed / d.total) * 100) : 0;
        d.cancelPct = d.total ? Math.round((d.cancelNoShow / d.total) * 100) : 0;
        return d;
      })
      .sort(function (a, b) {
        if (b.total !== a.total) return b.total - a.total;
        if (b.todayCount !== a.todayCount) return b.todayCount - a.todayCount;
        return a.nameEn.localeCompare(b.nameEn);
      });

    return {
      total: total,
      completed: completed,
      confirmed: confirmed,
      pending: pending,
      active: active,
      cancelled: cancelled,
      noShow: noShow,
      cancelNoShow: cancelNoShow,
      completionPct: completionPct,
      cancelNoShowPct: cancelNoShowPct,
      activeDays: activeDays,
      avgPerActiveDay: avgPerActiveDay,
      spanDays: spanDays,
      trendMode: trendMode,
      weekdays: weekdays,
      maxWeekdayCount: maxWeekdayCount,
      peakWeekday: peakWeekday,
      trendBuckets: trendBuckets,
      peakTrendBucket: peakTrendBucket,
      doctors: doctors
    };
  }

  function renderReports() {
    var metrics = computeReportMetrics(reportState.rows);
    var rangeLabel =
      reportState.from === reportState.to
        ? reportState.from
        : reportState.from + " → " + reportState.to;

    var metaEl = $("reportRangeMeta");
    if (metaEl) {
      metaEl.textContent =
        rangeLabel +
        " · " +
        metrics.total +
        " serial" +
        (metrics.total === 1 ? "" : "s") +
        " analyzed" +
        (reportState.hitLimit ? " (capped at " + REPORT_MAX_ROWS + " rows — narrow range for full count)" : "");
    }

    // 1. Executive KPI Cards
    if ($("repTotal")) $("repTotal").textContent = String(metrics.total);
    if ($("repAvgPerDay")) {
      $("repAvgPerDay").textContent = metrics.activeDays
        ? metrics.avgPerActiveDay + " / active day (" + metrics.activeDays + "d)"
        : "0 / active day";
    }
    if ($("repCompletionRate")) $("repCompletionRate").textContent = metrics.completionPct + "%";
    if ($("repCompletedSub")) {
      $("repCompletedSub").textContent =
        metrics.completed + " completed" + (metrics.active ? " · " + metrics.active + " active" : "");
    }
    if ($("repCancelRate")) $("repCancelRate").textContent = metrics.cancelNoShowPct + "%";
    if ($("repCancelSub")) {
      $("repCancelSub").textContent =
        metrics.cancelled + " cancelled · " + metrics.noShow + " unattended";
    }
    if ($("repPeakDay")) {
      $("repPeakDay").textContent = metrics.peakWeekday ? metrics.peakWeekday.shortLabel : "—";
    }
    if ($("repPeakDaySub")) {
      $("repPeakDaySub").textContent = metrics.peakWeekday
        ? metrics.peakWeekday.count +
          " serials (" +
          metrics.peakWeekday.pct +
          "% · avg " +
          metrics.peakWeekday.avgPerDay +
          "/day)"
        : "No bookings yet";
    }

    // 2. Outcome Breakdown Bar & Legend
    if ($("repOutcomeTotalPill")) {
      $("repOutcomeTotalPill").textContent = metrics.total + " total";
    }
    var outcomeItems = [
      {
        label: "Completed (চেম্বার সম্পন্ন)",
        sub: "Visited & marked Completed",
        count: metrics.completed,
        barCls: "bg-emerald-600",
        dotCls: "bg-emerald-600",
        textCls: "text-emerald-700"
      },
      {
        label: "Active / Upcoming (চলমান)",
        sub: metrics.confirmed + " confirmed · " + metrics.pending + " pending (today & future)",
        count: metrics.active,
        barCls: "bg-teal-700",
        dotCls: "bg-teal-700",
        textCls: "text-teal-700"
      },
      {
        label: "Cancelled (বাতিল)",
        sub: "Explicitly marked Cancelled",
        count: metrics.cancelled,
        barCls: "bg-rose-500",
        dotCls: "bg-rose-500",
        textCls: "text-rose-700"
      },
      {
        label: "Past Unattended / No-Show",
        sub: "Past date still Pending or Confirmed",
        count: metrics.noShow,
        barCls: "bg-amber-500",
        dotCls: "bg-amber-500",
        textCls: "text-amber-700"
      }
    ];

    var barEl = $("repOutcomeBar");
    if (barEl) {
      if (!metrics.total) {
        barEl.innerHTML = '<div class="w-full h-full bg-slate-100"></div>';
      } else {
        barEl.innerHTML = outcomeItems
          .filter(function (item) { return item.count > 0; })
          .map(function (item) {
            var widthPct = ((item.count / metrics.total) * 100).toFixed(2);
            return (
              '<div class="' + item.barCls + ' h-full transition-all duration-300" ' +
              'style="width:' + widthPct + '%" ' +
              'title="' + escapeHtml(item.label + ": " + item.count + " (" + Math.round((item.count / metrics.total) * 100) + "%)") + '"></div>'
            );
          })
          .join("");
      }
    }

    var legendEl = $("repOutcomeLegend");
    if (legendEl) {
      legendEl.innerHTML = outcomeItems
        .map(function (item) {
          var pct = metrics.total ? Math.round((item.count / metrics.total) * 100) : 0;
          return (
            '<div class="flex items-center justify-between gap-2 min-w-0">' +
              '<div class="flex items-start gap-2 min-w-0">' +
                '<span class="w-2.5 h-2.5 rounded-full ' + item.dotCls + ' shrink-0 mt-1"></span>' +
                '<div class="min-w-0">' +
                  '<p class="font-bold text-slate-800 leading-tight truncate">' + escapeHtml(item.label) + "</p>" +
                  '<p class="text-[11px] text-slate-500 leading-tight mt-0.5 truncate">' + escapeHtml(item.sub) + "</p>" +
                "</div>" +
              "</div>" +
              '<div class="text-right shrink-0 whitespace-nowrap tabular-nums">' +
                '<span class="font-bold ' + item.textCls + '">' + item.count + "</span>" +
                '<span class="text-slate-400 text-xs font-medium ml-1">(' + pct + "%)</span>" +
              "</div>" +
            "</div>"
          );
        })
        .join("");
    }

    // 3. Peak Chamber Days (Sat -> Fri)
    var peakBadge = $("repPeakBadge");
    if (peakBadge) {
      if (metrics.peakWeekday) {
        peakBadge.innerHTML =
          '<svg class="w-3.5 h-3.5 inline-block mr-1 -mt-0.5"><use href="#i-trending"/></svg><span>Peak: ' +
          escapeHtml(metrics.peakWeekday.shortLabel) +
          "</span>";
        peakBadge.classList.remove("hidden");
      } else {
        peakBadge.classList.add("hidden");
      }
    }

    var weekdayEl = $("repWeekdayBars");
    if (weekdayEl) {
      weekdayEl.innerHTML = metrics.weekdays
        .map(function (w) {
          var barPct = metrics.maxWeekdayCount ? Math.round((w.count / metrics.maxWeekdayCount) * 100) : 0;
          var barFill = w.isPeak ? "bg-emerald-600" : w.count > 0 ? "bg-teal-700" : "bg-slate-200";
          var labelCls = w.isPeak ? "font-bold text-slate-900" : "font-medium text-slate-600";
          return (
            '<div class="grid grid-cols-[88px_1fr_76px] sm:grid-cols-[106px_1fr_92px] items-center gap-2 text-xs">' +
              '<span class="' + labelCls + ' truncate">' + escapeHtml(w.shortLabel) + "</span>" +
              '<div class="h-2.5 rounded-full bg-slate-100 overflow-hidden">' +
                '<div class="h-full rounded-full ' + barFill + ' transition-all duration-300" style="width:' + barPct + '%"></div>' +
              "</div>" +
              '<span class="text-right font-bold tabular-nums ' + (w.isPeak ? "text-emerald-700" : "text-slate-800") + ' whitespace-nowrap">' +
                w.count +
                ' <span class="text-[11px] font-medium text-slate-400">(' + w.pct + "%)</span>" +
              "</span>" +
            "</div>"
          );
        })
        .join("");
    }

    // 4. Daily / Monthly Volume Trend
    var isMonthly = metrics.trendMode === "monthly";
    if ($("repTrendTitle")) {
      $("repTrendTitle").textContent = isMonthly
        ? "Monthly Patient Volume Trend (মাসিক সিরিয়াল প্রবণতা)"
        : "Daily Patient Volume Trend (দৈনিক সিরিয়াল প্রবণতা)";
    }
    if ($("repTrendSub")) {
      $("repTrendSub").textContent = isMonthly
        ? "Month-by-month volume across " + metrics.spanDays + "-day range (Emerald: Completed · Teal: Active · Rose/Amber: Cancel/No-Show)"
        : "Day-by-day volume across " + metrics.spanDays + "-day range (Emerald: Completed · Teal: Active · Rose/Amber: Cancel/No-Show)";
    }

    var trendPeakPill = $("repTrendPeakPill");
    if (trendPeakPill) {
      if (metrics.peakTrendBucket) {
        trendPeakPill.textContent =
          "Peak: " + metrics.peakTrendBucket.label + " (" + metrics.peakTrendBucket.total + ")";
        trendPeakPill.classList.remove("hidden");
      } else {
        trendPeakPill.classList.add("hidden");
      }
    }

    var trendBarsEl = $("repTrendBars");
    if (trendBarsEl) {
      if (!metrics.trendBuckets.length || !metrics.total) {
        trendBarsEl.innerHTML =
          '<p class="text-xs text-slate-500 py-4 text-center">No serial volume recorded for this period yet.</p>';
      } else {
        var maxTrend = 0;
        metrics.trendBuckets.forEach(function (b) {
          if (b.total > maxTrend) maxTrend = b.total;
        });

        trendBarsEl.innerHTML = metrics.trendBuckets
          .map(function (b) {
            var totalWidth = maxTrend ? ((b.total / maxTrend) * 100).toFixed(2) : "0";
            var compW = b.total ? ((b.completed / b.total) * 100).toFixed(2) : "0";
            var actW = b.total ? ((b.active / b.total) * 100).toFixed(2) : "0";
            var canW = b.total ? ((b.cancelled / b.total) * 100).toFixed(2) : "0";
            var nsW = b.total ? ((b.noShow / b.total) * 100).toFixed(2) : "0";
            var isPeakBar = metrics.peakTrendBucket && b.key === metrics.peakTrendBucket.key;
            var rowTitle =
              b.label +
              ": " +
              b.total +
              " total (" +
              b.completed +
              " completed, " +
              b.active +
              " active, " +
              b.cancelled +
              " cancelled, " +
              b.noShow +
              " unattended)";

            return (
              '<div class="grid grid-cols-[108px_1fr_44px] sm:grid-cols-[136px_1fr_80px] items-center gap-2 text-xs" title="' + escapeHtml(rowTitle) + '">' +
                '<div class="min-w-0 flex items-center gap-1">' +
                  '<span class="tabular-nums ' + (isPeakBar ? "font-bold text-slate-900" : "font-medium text-slate-600") + ' truncate">' +
                    escapeHtml(b.label) +
                  "</span>" +
                  (b.isToday
                    ? '<span class="rounded bg-teal-50 border border-teal-200/80 text-teal-800 text-[9px] font-bold px-1 py-0.5 shrink-0">TODAY</span>'
                    : "") +
                "</div>" +
                '<div class="h-2.5 rounded-full bg-slate-100 overflow-hidden">' +
                  (b.total > 0
                    ? '<div class="h-full rounded-full overflow-hidden flex transition-all duration-300" style="width:' + totalWidth + '%">' +
                        (b.completed ? '<div class="bg-emerald-600 h-full" style="width:' + compW + '%"></div>' : "") +
                        (b.active ? '<div class="bg-teal-700 h-full" style="width:' + actW + '%"></div>' : "") +
                        (b.cancelled ? '<div class="bg-rose-500 h-full" style="width:' + canW + '%"></div>' : "") +
                        (b.noShow ? '<div class="bg-amber-400 h-full" style="width:' + nsW + '%"></div>' : "") +
                      "</div>"
                    : "") +
                "</div>" +
                '<span class="text-right font-bold tabular-nums ' + (b.total ? "text-slate-900" : "text-slate-400") + ' whitespace-nowrap">' +
                  b.total +
                  (b.total > 0 ? '<span class="hidden sm:inline text-[11px] font-medium text-emerald-700 ml-1">' + b.completionPct + "%</span>" : "") +
                "</span>" +
              "</div>"
            );
          })
          .join("");
      }
    }

    // 5. Doctor-Wise Breakdown (Mobile Cards + Desktop Table)
    var docCountPill = $("repDoctorCountPill");
    if (docCountPill) {
      docCountPill.textContent =
        metrics.doctors.length + " doctor" + (metrics.doctors.length === 1 ? "" : "s");
    }

    var cardsEl = $("repDoctorCards");
    var tbodyEl = $("repDoctorTbody");
    var emptyEl = $("repEmptyState");

    if (!metrics.doctors.length) {
      if (cardsEl) cardsEl.innerHTML = "";
      if (tbodyEl) tbodyEl.innerHTML = "";
      if (emptyEl) emptyEl.classList.remove("hidden");
      return;
    }

    if (emptyEl) emptyEl.classList.add("hidden");

    if (tbodyEl) {
      tbodyEl.innerHTML = metrics.doctors
        .map(function (d, idx) {
          var rateColor =
            d.completionPct >= 75
              ? "text-emerald-700"
              : d.completionPct >= 45
                ? "text-teal-700"
                : "text-amber-700";
          var rateBar =
            d.completionPct >= 75
              ? "bg-emerald-600"
              : d.completionPct >= 45
                ? "bg-teal-700"
                : "bg-amber-500";
          var cnsNote = d.cancelNoShow
            ? '<div class="text-[10px] text-slate-400 font-medium tabular-nums">' + d.cancelled + "c · " + d.noShow + "ns</div>"
            : "";

          return (
            '<tr class="hover:bg-slate-50/70 transition">' +
              '<td class="py-3 px-4 align-middle">' +
                '<div class="flex items-start gap-2.5">' +
                  '<span class="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-100 text-slate-600 text-xs font-bold tabular-nums shrink-0 mt-0.5">' +
                    (idx + 1) +
                  "</span>" +
                  '<div class="min-w-0">' +
                    '<p class="font-bold text-slate-900 leading-snug">' + escapeHtml(d.nameBn || d.nameEn) + "</p>" +
                    (d.nameBn ? '<p class="text-xs text-slate-500 leading-snug">' + escapeHtml(d.nameEn) + "</p>" : "") +
                    (d.department
                      ? '<span class="inline-block mt-1 rounded-full bg-teal-50 text-teal-800 border border-teal-100 px-2 py-0.5 text-[10px] font-semibold">' +
                          escapeHtml(d.department) +
                        "</span>"
                      : "") +
                  "</div>" +
                "</div>" +
              "</td>" +
              '<td class="py-3 px-3 text-center align-middle whitespace-nowrap tabular-nums">' +
                (d.todayCount > 0
                  ? '<span class="inline-flex items-center justify-center rounded-full bg-teal-50 border border-teal-200 text-teal-800 px-2.5 py-0.5 text-xs font-bold">' +
                      d.todayCount +
                    "</span>"
                  : '<span class="text-xs font-medium text-slate-400">0</span>') +
              "</td>" +
              '<td class="py-3 px-3 text-center align-middle whitespace-nowrap tabular-nums">' +
                '<div class="font-bold text-slate-900">' + d.total + "</div>" +
                '<div class="text-[10px] text-slate-400 font-medium">' + d.sharePct + "% share</div>" +
              "</td>" +
              '<td class="py-3 px-3 text-center align-middle font-bold text-emerald-700 tabular-nums whitespace-nowrap">' +
                d.completed +
              "</td>" +
              '<td class="py-3 px-3 text-center align-middle font-bold text-teal-700 tabular-nums whitespace-nowrap">' +
                d.active +
              "</td>" +
              '<td class="py-3 px-3 text-center align-middle whitespace-nowrap tabular-nums">' +
                '<div class="font-bold ' + (d.cancelNoShow > 0 ? "text-rose-600" : "text-slate-400") + '">' +
                  d.cancelNoShow +
                "</div>" +
                cnsNote +
              "</td>" +
              '<td class="py-3 px-4 text-right align-middle whitespace-nowrap tabular-nums">' +
                '<div class="inline-flex flex-col items-end gap-1">' +
                  '<span class="font-bold text-xs ' + rateColor + '">' + d.completionPct + "%</span>" +
                  '<div class="w-20 h-1.5 rounded-full bg-slate-100 overflow-hidden">' +
                    '<div class="h-full rounded-full ' + rateBar + '" style="width:' + d.completionPct + '%"></div>' +
                  "</div>" +
                "</div>" +
              "</td>" +
            "</tr>"
          );
        })
        .join("");
    }

    if (cardsEl) {
      cardsEl.innerHTML = metrics.doctors
        .map(function (d, idx) {
          var rateBar =
            d.completionPct >= 75
              ? "bg-emerald-600"
              : d.completionPct >= 45
                ? "bg-teal-700"
                : "bg-amber-500";
          return (
            '<article class="p-3.5 space-y-2.5 bg-white">' +
              '<div class="flex items-start justify-between gap-2 min-w-0">' +
                '<div class="flex items-start gap-2 min-w-0">' +
                  '<span class="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold tabular-nums shrink-0 mt-0.5">' +
                    (idx + 1) +
                  "</span>" +
                  '<div class="min-w-0">' +
                    '<p class="font-bold text-slate-900 text-sm leading-snug break-words">' + escapeHtml(d.nameBn || d.nameEn) + "</p>" +
                    (d.nameBn ? '<p class="text-[11px] text-slate-500 leading-snug break-words">' + escapeHtml(d.nameEn) + "</p>" : "") +
                    (d.department
                      ? '<span class="inline-block mt-1 rounded-full bg-teal-50 text-teal-800 border border-teal-100 px-2 py-0.5 text-[10px] font-semibold">' +
                          escapeHtml(d.department) +
                        "</span>"
                      : "") +
                  "</div>" +
                "</div>" +
                '<div class="text-right shrink-0 tabular-nums">' +
                  '<span class="inline-block rounded-lg bg-slate-900 text-white px-2 py-0.5 text-xs font-bold">' +
                    d.total + " total" +
                  "</span>" +
                  '<p class="text-[10px] font-semibold text-teal-700 mt-1">Today: ' + d.todayCount + "</p>" +
                "</div>" +
              "</div>" +

              '<div class="grid grid-cols-4 gap-1.5 text-center rounded-xl bg-slate-50 border border-slate-100 p-2 tabular-nums">' +
                '<div>' +
                  '<p class="text-[10px] font-medium text-slate-500">Done</p>' +
                  '<p class="text-xs font-bold text-emerald-700">' + d.completed + "</p>" +
                "</div>" +
                '<div>' +
                  '<p class="text-[10px] font-medium text-slate-500">Active</p>' +
                  '<p class="text-xs font-bold text-teal-700">' + d.active + "</p>" +
                "</div>" +
                '<div>' +
                  '<p class="text-[10px] font-medium text-slate-500">Cancel/NS</p>' +
                  '<p class="text-xs font-bold ' + (d.cancelNoShow ? "text-rose-600" : "text-slate-400") + '">' + d.cancelNoShow + "</p>" +
                "</div>" +
                '<div>' +
                  '<p class="text-[10px] font-medium text-slate-500">Rate</p>' +
                  '<p class="text-xs font-bold text-slate-900">' + d.completionPct + "%</p>" +
                "</div>" +
              "</div>" +

              '<div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">' +
                '<div class="h-full rounded-full ' + rateBar + '" style="width:' + d.completionPct + '%"></div>' +
              "</div>" +
            "</article>"
          );
        })
        .join("");
    }
  }

  function downloadCsvLines(lines, filename, toastMessage) {
    var csvContent = "\uFEFF" + lines.join("\r\n");
    var blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    var url = URL.createObjectURL(blob);

    var link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);

    if (toastMessage) showToast(toastMessage, "success");
  }

  function exportReportSummaryCsv() {
    if (reportState.loading) {
      showToast("Please wait for the report to finish loading…");
      return;
    }
    if (!reportState.rows.length) {
      showToast("No appointments in this date range to export.", true);
      return;
    }

    var metrics = computeReportMetrics(reportState.rows);
    var generatedAt = new Date().toLocaleString("en-GB", { hour12: true });
    var lines = [];

    lines.push([csvCell("Delta Medical Center & Mother and Child Hospital — Management Summary Report")].join(","));
    lines.push([csvCell("Report Period"), csvCell(reportState.from + " to " + reportState.to)].join(","));
    lines.push([csvCell("Generated At"), csvCell(generatedAt)].join(","));
    lines.push("");

    lines.push([csvCell("EXECUTIVE OVERVIEW"), csvCell("Value"), csvCell("Details")].join(","));
    lines.push([csvCell("Total Serials"), csvCell(metrics.total), csvCell(metrics.avgPerActiveDay + " / active day across " + metrics.activeDays + " active days")].join(","));
    lines.push([csvCell("Completed"), csvCell(metrics.completed), csvCell(metrics.completionPct + "% completion rate")].join(","));
    lines.push([csvCell("Active / Upcoming"), csvCell(metrics.active), csvCell(metrics.confirmed + " confirmed, " + metrics.pending + " pending")].join(","));
    lines.push([csvCell("Cancelled"), csvCell(metrics.cancelled), csvCell("Explicitly cancelled")].join(","));
    lines.push([csvCell("Past Unattended (Likely No-Show)"), csvCell(metrics.noShow), csvCell("Past date not marked Completed or Cancelled")].join(","));
    lines.push([csvCell("Combined Cancel / No-Show Rate"), csvCell(metrics.cancelNoShowPct + "%"), csvCell(metrics.cancelNoShow + " of " + metrics.total + " serials")].join(","));
    lines.push([
      csvCell("Peak Chamber Day"),
      csvCell(metrics.peakWeekday ? metrics.peakWeekday.en + " (" + metrics.peakWeekday.bn + ")" : "N/A"),
      csvCell(metrics.peakWeekday ? metrics.peakWeekday.count + " serials (" + metrics.peakWeekday.pct + "%, avg " + metrics.peakWeekday.avgPerDay + "/day)" : "")
    ].join(","));
    lines.push("");

    lines.push([csvCell("DOCTOR-WISE PATIENT BREAKDOWN")].join(","));
    lines.push([
      "Rank",
      "Doctor (English)",
      "Doctor (Bangla)",
      "Department",
      "Today",
      "Period Total",
      "Load Share %",
      "Completed",
      "Active (Pend/Conf)",
      "Cancelled",
      "Past Unattended (No-Show)",
      "Completion %",
      "Cancel/No-Show %"
    ].map(csvCell).join(","));

    metrics.doctors.forEach(function (d, idx) {
      lines.push([
        csvCell(idx + 1),
        csvCell(d.nameEn),
        csvCell(d.nameBn || ""),
        csvCell(d.department || ""),
        csvCell(d.todayCount),
        csvCell(d.total),
        csvCell(d.sharePct + "%"),
        csvCell(d.completed),
        csvCell(d.active),
        csvCell(d.cancelled),
        csvCell(d.noShow),
        csvCell(d.completionPct + "%"),
        csvCell(d.cancelPct + "%")
      ].join(","));
    });
    lines.push("");

    lines.push([csvCell("PEAK CHAMBER DAYS (SATURDAY - FRIDAY)")].join(","));
    lines.push([
      "Day (English)",
      "Day (Bangla)",
      "Total Serials",
      "Share %",
      "Active Dates",
      "Avg / Active Day"
    ].map(csvCell).join(","));

    metrics.weekdays.forEach(function (w) {
      lines.push([
        csvCell(w.en),
        csvCell(w.bn),
        csvCell(w.count),
        csvCell(w.pct + "%"),
        csvCell(w.uniqueDays),
        csvCell(w.avgPerDay)
      ].join(","));
    });
    lines.push("");

    lines.push([csvCell(metrics.trendMode === "monthly" ? "MONTHLY VOLUME TREND" : "DAILY VOLUME TREND")].join(","));
    lines.push([
      "Period",
      "Total Serials",
      "Completed",
      "Active",
      "Cancelled",
      "Past Unattended",
      "Completion %"
    ].map(csvCell).join(","));

    metrics.trendBuckets.forEach(function (b) {
      lines.push([
        csvCell(b.key + " (" + b.label + ")"),
        csvCell(b.total),
        csvCell(b.completed),
        csvCell(b.active),
        csvCell(b.cancelled),
        csvCell(b.noShow),
        csvCell(b.completionPct + "%")
      ].join(","));
    });

    var filename = "Delta-Medical-Summary-Report-" + reportState.from + "-to-" + reportState.to + ".csv";
    downloadCsvLines(lines, filename, "Downloaded management summary: " + filename);
  }

  function exportReportDetailedCsv() {
    if (reportState.loading) {
      showToast("Please wait for the report to finish loading…");
      return;
    }
    if (!reportState.rows.length) {
      showToast("No appointments in this date range to export.", true);
      return;
    }

    var today = todayIso();
    var headers = [
      "Serial No",
      "Date",
      "Weekday",
      "Patient Name",
      "Phone Number",
      "Doctor",
      "Department",
      "Status",
      "Outcome Category",
      "Notes",
      "Booked At"
    ];
    var lines = [headers.map(csvCell).join(",")];

    reportState.rows.forEach(function (row, idx) {
      var dateStr = row && row.appointment_date ? String(row.appointment_date).slice(0, 10) : "";
      var dt = parseIsoDateLocal(dateStr);
      var wdInfo = dt ? getWeekdayInfoByDow(dt.getDay()) : null;
      var bnDoc = lookupBanglaDoctorName(row.doctor_name);
      var doctorDisplay = bnDoc ? row.doctor_name + " (" + bnDoc + ")" : (row.doctor_name || "");
      var outcomeBucket = classifyAppointmentOutcome(row, today);

      lines.push([
        csvCell(getRowSerialCode(row, idx)),
        csvCell(dateStr),
        csvCell(wdInfo ? wdInfo.en : ""),
        csvCell(row.patient_name),
        csvPhoneFormula(row.patient_phone),
        csvCell(doctorDisplay),
        csvCell(row.department),
        csvCell(row.status || "Pending"),
        csvCell(formatOutcomeCsvLabel(outcomeBucket)),
        csvCell(row.notes || ""),
        csvCell(formatCreatedAt(row.created_at))
      ].join(","));
    });

    var filename = "Delta-Medical-Full-Log-" + reportState.from + "-to-" + reportState.to + ".csv";
    downloadCsvLines(
      lines,
      filename,
      "Downloaded " + reportState.rows.length + " records to " + filename
    );
  }

  /* ------------ Auth Gate & Session Management ------------ */
  function applySessionView(session) {
    var boot = $("bootLoader");
    var loginView = $("loginView");
    var dashView = $("dashboardView");
    if (boot) boot.classList.add("hidden");

    if (session && session.user) {
      loginView.classList.add("hidden");
      dashView.classList.remove("hidden");
      $("sessionUserEmail").textContent = session.user.email || "Signed in";
      loadCurrentStaffRole(session.user.id);
      loadAppointments(false);
      loadDoctors(true);
      startRealtimeSync();
    } else {
      currentStaffRole = "admin";
      stopRealtimeSync();
      clearNewBookingAlerts();
      appointments = [];
      todayQueueAppointments = [];
      doctorsList = [];
      lastKnownAdminSerials = {};
      hasSeededAdminSerials = false;
      poppingAdminQueueIds = {};
      dataWindow = { mode: "recent", from: "", to: "", query: "", hitLimit: false };
      reportRequestSeq++;
      reportState = {
        preset: "this_month",
        from: "",
        to: "",
        rows: [],
        loaded: false,
        loading: false,
        hitLimit: false
      };
      switchTab("appointments");
      dashView.classList.add("hidden");
      loginView.classList.remove("hidden");
    }
  }

  function handleLoginSubmit(e) {
    e.preventDefault();
    var email = ($("loginEmail").value || "").trim();
    var password = $("loginPassword").value || "";
    var errBox = $("loginError");
    var submitBtn = $("loginSubmitBtn");
    var submitText = $("loginSubmitText");

    if (!email || !password) {
      errBox.textContent = "Please enter both your email address and password.";
      errBox.classList.remove("hidden");
      return;
    }

    errBox.classList.add("hidden");
    submitBtn.disabled = true;
    submitText.textContent = "Signing in…";

    window.supabaseClient.auth
      .signInWithPassword({ email: email, password: password })
      .then(function (res) {
        if (res.error) {
          errBox.textContent = res.error.message || "Invalid login credentials.";
          errBox.classList.remove("hidden");
          return;
        }
        $("loginPassword").value = "";
        applySessionView(res.data.session);
      })
      .catch(function (err) {
        errBox.textContent = (err && err.message) || "Unable to connect to authentication server.";
        errBox.classList.remove("hidden");
      })
      .finally(function () {
        submitBtn.disabled = false;
        submitText.textContent = "Sign In to Dashboard";
      });
  }

  function handleLogout() {
    if (!window.supabaseClient) return;
    window.supabaseClient.auth.signOut().then(function () {
      applySessionView(null);
      showToast("Signed out");
    });
  }

  /* ------------ Initialize Event Listeners ------------ */
  function init() {
    if (!window.supabaseClient) {
      $("bootLoader").innerHTML =
        '<div class="max-w-md rounded-2xl bg-rose-50 border border-rose-200 p-6 text-rose-900 text-sm">' +
          '<p class="font-bold text-base">Supabase SDK Unavailable</p>' +
          '<p class="mt-1">Please check your internet connection so @supabase/supabase-js@2 can load from the CDN.</p>' +
        "</div>";
      return;
    }

    populateModalPresets();
    populateDoctorFilter();

    // Auth events
    $("loginForm").addEventListener("submit", handleLoginSubmit);
    $("logoutBtn").addEventListener("click", handleLogout);
    $("togglePasswordBtn").addEventListener("click", function () {
      var pw = $("loginPassword");
      pw.type = pw.type === "password" ? "text" : "password";
    });

    // Restore Auto-Complete & Sound Alert preferences
    try {
      var savedAuto = localStorage.getItem(AUTO_COMPLETE_KEY);
      if (savedAuto === "off") autoCompleteOnNext = false;
      var savedAlert = localStorage.getItem(SOUND_ALERT_KEY);
      if (savedAlert === "off") soundAlertEnabled = false;
    } catch (e) { /* ignore storage errors */ }

    var autoCompleteToggle = $("autoCompleteQueueToggle");
    if (autoCompleteToggle) {
      autoCompleteToggle.checked = autoCompleteOnNext;
      autoCompleteToggle.addEventListener("change", function () {
        autoCompleteOnNext = !!autoCompleteToggle.checked;
        try {
          localStorage.setItem(AUTO_COMPLETE_KEY, autoCompleteOnNext ? "on" : "off");
        } catch (e) { /* ignore */ }
        showToast(
          autoCompleteOnNext
            ? "Auto-Complete ON: previous serial will mark Completed on +1 Next"
            : "Auto-Complete OFF"
        );
      });
    }

    updateSoundAlertUI();
    var soundAlertBtn = $("soundAlertToggleBtn");
    if (soundAlertBtn) {
      soundAlertBtn.addEventListener("click", function () {
        soundAlertEnabled = !soundAlertEnabled;
        try {
          localStorage.setItem(SOUND_ALERT_KEY, soundAlertEnabled ? "on" : "off");
        } catch (e) { /* ignore */ }
        updateSoundAlertUI();
        if (soundAlertEnabled) {
          unlockAlertAudio(true);
          showToast("New-booking sound alert enabled");
        } else {
          showToast("New-booking sound alert muted");
        }
      });
    }

    // Silently unlock Web Audio on first click/tap anywhere outside sound toggle
    document.addEventListener("pointerdown", function (e) {
      if (e.target && e.target.closest && e.target.closest("#soundAlertToggleBtn")) return;
      if (soundAlertEnabled && (!alertAudioCtx || alertAudioCtx.state === "suspended")) {
        unlockAlertAudio(false);
      }
    }, { passive: true });

    // Incoming booking alert banner actions
    var incomingViewBtn = $("incomingBookingViewBtn");
    if (incomingViewBtn) {
      incomingViewBtn.addEventListener("click", function () {
        clearNewBookingAlerts();
        switchTab("appointments");
        if (dataWindow.mode === "archive") {
          filters.date = "";
          if ($("filterDate")) $("filterDate").value = "";
          switchToRecentWindow(true);
        }
        var tableCard = $("tableCard");
        if (tableCard) tableCard.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    var incomingDismissBtn = $("incomingBookingDismissBtn");
    if (incomingDismissBtn) {
      incomingDismissBtn.addEventListener("click", clearNewBookingAlerts);
    }

    // Tab switcher events
    $("tabAppointmentsBtn").addEventListener("click", function () {
      switchTab("appointments");
      clearNewBookingAlerts();
    });
    $("tabDoctorsBtn").addEventListener("click", function () {
      switchTab("doctors");
      loadDoctors(false);
    });
    if ($("tabReportsBtn")) {
      $("tabReportsBtn").addEventListener("click", function () {
        switchTab("reports");
        if (!reportState.loaded) {
          if (reportState.from && reportState.to) {
            loadReportData(false);
          } else {
            applyReportPreset(reportState.preset || "this_month", false);
          }
        } else {
          renderReports();
        }
      });
    }

    // Reports & Analytics period presets, custom range, and CSV exports
    document.querySelectorAll("[data-report-preset]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var presetKey = btn.getAttribute("data-report-preset");
        applyReportPreset(presetKey, false);
      });
    });

    var reportRangeForm = $("reportRangeForm");
    if (reportRangeForm) {
      reportRangeForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var today = todayIso();
        var fromVal = ($("reportFromDate") && $("reportFromDate").value) || addDaysIso(today, -29);
        var toVal = ($("reportToDate") && $("reportToDate").value) || today;
        if (fromVal > toVal) {
          var swap = fromVal;
          fromVal = toVal;
          toVal = swap;
        }
        reportState.preset = "custom";
        reportState.from = fromVal;
        reportState.to = toVal;
        if ($("reportFromDate")) $("reportFromDate").value = fromVal;
        if ($("reportToDate")) $("reportToDate").value = toVal;
        updateReportPresetButtons();
        loadReportData(false);
      });
    }

    if ($("exportReportSummaryBtn")) {
      $("exportReportSummaryBtn").addEventListener("click", exportReportSummaryCsv);
    }
    if ($("exportReportDetailedBtn")) {
      $("exportReportDetailedBtn").addEventListener("click", exportReportDetailedCsv);
    }

    // Top bar & Empty state buttons
    $("newSerialBtn").addEventListener("click", openCreateModal);
    $("emptyNewBtn").addEventListener("click", openCreateModal);
    $("refreshBtn").addEventListener("click", function () {
      clearNewBookingAlerts();
      loadAppointments(false);
      if (dataWindow.mode === "archive") loadTodayQueueOnly();
      loadDoctors(false);
      if (activeTab === "reports") {
        loadReportData(false);
      } else {
        reportState.loaded = false;
      }
    });

    // Quick-fill doctor preset inside Serial modal
    var presetSelect = $("mQuickPreset");
    if (presetSelect) {
      presetSelect.addEventListener("change", function () {
        if (!presetSelect.value) return;
        try {
          var parsed = JSON.parse(presetSelect.value);
          if (parsed.doctor) $("mDoctorName").value = parsed.doctor;
          if (parsed.dept) $("mDepartment").value = parsed.dept;
        } catch (e) { /* ignore */ }
      });
    }

    // Export CSV & Print Sheet buttons
    $("exportCsvBtn").addEventListener("click", exportFilteredToCsv);
    $("printSheetBtn").addEventListener("click", handlePrintList);

    // Live Chamber Queue ("Now Serving") Controls
    var queueGrid = $("liveQueueControlGrid");
    if (queueGrid) {
      queueGrid.addEventListener("click", function (e) {
        var qBtn = e.target.closest("[data-queue-doctor]");
        if (!qBtn || qBtn.disabled) return;
        updateDoctorQueue(
          qBtn.getAttribute("data-queue-doctor"),
          qBtn.getAttribute("data-queue-action")
        );
      });
    }
    var toggleQueuePanelBtn = $("toggleLiveQueuePanelBtn");
    var queueControlBody = $("liveQueueControlBody");
    if (toggleQueuePanelBtn && queueControlBody) {
      toggleQueuePanelBtn.addEventListener("click", function () {
        var isHidden = queueControlBody.classList.toggle("hidden");
        toggleQueuePanelBtn.setAttribute("aria-expanded", isHidden ? "false" : "true");
        toggleQueuePanelBtn.textContent = isHidden ? "Show" : "Hide";
      });
    }

    // Manage Doctors toolbar & table events
    $("addDoctorBtn").addEventListener("click", openAddDoctorModal);
    $("emptyAddDoctorBtn").addEventListener("click", openAddDoctorModal);
    if ($("seedDoctorsBtn")) {
      $("seedDoctorsBtn").addEventListener("click", seedHardcodedDoctors);
    }
    $("docFilterSearch").addEventListener("input", function (e) {
      docFilters.search = e.target.value || "";
      renderDoctorsTable();
    });
    $("docFilterActive").addEventListener("change", function (e) {
      docFilters.active = e.target.value || "all";
      renderDoctorsTable();
    });
    $("doctorsTbody").addEventListener("click", function (e) {
      var moveBtn = e.target.closest("[data-move-doctor]");
      if (moveBtn) {
        if (!moveBtn.disabled) {
          moveDoctorOrder(
            moveBtn.getAttribute("data-move-doctor"),
            moveBtn.getAttribute("data-move-dir")
          );
        }
        return;
      }
      var toggleBtn = e.target.closest("[data-toggle-doctor]");
      if (toggleBtn) {
        handleToggleDoctorActive(toggleBtn);
        return;
      }
      var editBtn = e.target.closest("[data-edit-doctor]");
      if (editBtn) {
        openEditDoctorModal(editBtn.getAttribute("data-edit-doctor"));
        return;
      }
      var delBtn = e.target.closest("[data-delete-doctor]");
      if (delBtn) {
        openDeleteDoctorModal(delBtn.getAttribute("data-delete-doctor"));
      }
    });

    // Create / Edit Doctor modal events
    $("doctorModalForm").addEventListener("submit", handleDoctorModalSubmit);
    $("doctorModalCloseBtn").addEventListener("click", closeDoctorModal);
    $("doctorModalCancelBtn").addEventListener("click", closeDoctorModal);
    $("doctorModal").addEventListener("click", function (e) {
      if (e.target === $("doctorModal")) closeDoctorModal();
    });
    $("doctorModal").addEventListener("close", resetDoctorPhotoState);
    if ($("dPhotoInput")) {
      $("dPhotoInput").addEventListener("change", handleDoctorPhotoInputChange);
    }
    if ($("dPhotoRemoveBtn")) {
      $("dPhotoRemoveBtn").addEventListener("click", handleDoctorPhotoRemove);
    }
    if ($("docDayQuickBtns")) {
      $("docDayQuickBtns").addEventListener("click", function (e) {
        var btn = e.target.closest("[data-day-pick]");
        if (!btn) return;
        var dayVal = btn.getAttribute("data-day-pick");
        var input = $("dVisitingDays");
        if (!input) return;
        if (dayVal === "Daily") {
          input.value = "Daily";
          return;
        }
        var current = (input.value || "")
          .split(",")
          .map(function (s) { return s.trim(); })
          .filter(function (s) { return s && s.toLowerCase() !== "daily"; });
        var idx = current.indexOf(dayVal);
        if (idx === -1) current.push(dayVal);
        else current.splice(idx, 1);
        input.value = current.join(", ");
      });
    }

    // Filters
    $("filterSearch").addEventListener("input", function (e) {
      filters.search = e.target.value || "";
      renderTable();
    });
    $("filterDoctor").addEventListener("change", function (e) {
      filters.doctor = e.target.value || "All";
      renderTable();
    });
    $("filterStatus").addEventListener("change", function (e) {
      filters.status = e.target.value || "All";
      renderTable();
    });
    $("filterDate").addEventListener("change", function (e) {
      var picked = e.target.value || "";
      filters.date = picked;
      // Automatically fetch from Supabase Archive if user picks a date older than the 7-day recent window
      if (picked && picked < getRecentWindowStartIso()) {
        if ($("archiveFromDate")) $("archiveFromDate").value = picked;
        if ($("archiveToDate")) $("archiveToDate").value = picked;
        if ($("archiveQuery")) $("archiveQuery").value = "";
        runArchiveSearch(picked, picked, "", "Loaded archived serials for " + picked);
        return;
      }
      if (dataWindow.mode === "archive" && (!picked || picked >= getRecentWindowStartIso())) {
        switchToRecentWindow(true);
        return;
      }
      renderTable();
    });
    $("filterTodayBtn").addEventListener("click", function () {
      var t = todayIso();
      filters.date = t;
      $("filterDate").value = t;
      if (dataWindow.mode === "archive") {
        switchToRecentWindow(true);
        return;
      }
      renderTable();
    });
    $("clearFiltersBtn").addEventListener("click", function () {
      filters.search = "";
      filters.doctor = "All";
      filters.status = "All";
      filters.date = "";
      $("filterSearch").value = "";
      $("filterDoctor").value = "All";
      $("filterStatus").value = "All";
      $("filterDate").value = "";
      if (dataWindow.mode === "archive") {
        switchToRecentWindow(false);
        return;
      }
      renderTable();
    });

    // Server-side Archive & History search controls
    if ($("toggleArchiveBtn")) {
      $("toggleArchiveBtn").addEventListener("click", function () {
        var panel = $("archivePanel");
        var isHidden = panel ? panel.classList.contains("hidden") : true;
        setArchivePanelOpen(isHidden);
      });
    }
    if ($("backToRecentBtn")) {
      $("backToRecentBtn").addEventListener("click", function () {
        filters.date = "";
        if ($("filterDate")) $("filterDate").value = "";
        switchToRecentWindow(false);
      });
    }
    if ($("archiveResetBtn")) {
      $("archiveResetBtn").addEventListener("click", function () {
        filters.date = "";
        if ($("filterDate")) $("filterDate").value = "";
        if ($("archiveQuery")) $("archiveQuery").value = "";
        switchToRecentWindow(false);
      });
    }
    if ($("archivePanel")) {
      $("archivePanel").addEventListener("submit", function (e) {
        e.preventDefault();
        var fromVal = $("archiveFromDate") ? $("archiveFromDate").value : "";
        var toVal = $("archiveToDate") ? $("archiveToDate").value : "";
        var qVal = $("archiveQuery") ? $("archiveQuery").value : "";
        runArchiveSearch(fromVal, toVal, qVal, "Archive history loaded");
      });
    }
    document.querySelectorAll("[data-archive-preset]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var preset = btn.getAttribute("data-archive-preset");
        var today = todayIso();
        var fromVal = "";
        var toVal = today;
        if (preset === "30d") {
          fromVal = addDaysIso(today, -30);
        } else if (preset === "90d") {
          fromVal = addDaysIso(today, -90);
        } else {
          fromVal = "";
          toVal = "";
        }
        if ($("archiveFromDate")) $("archiveFromDate").value = fromVal;
        if ($("archiveToDate")) $("archiveToDate").value = toVal;
        var qVal = $("archiveQuery") ? $("archiveQuery").value : "";
        var label =
          preset === "30d"
            ? "Loaded last 30 days"
            : preset === "90d"
              ? "Loaded last 90 days"
              : "Loaded archive history (newest first)";
        runArchiveSearch(fromVal, toVal, qVal, label);
      });
    });

    // Summary card quick filters
    document.querySelectorAll("[data-quick-card]").forEach(function (card) {
      card.addEventListener("click", function () {
        var mode = card.getAttribute("data-quick-card");
        if (mode === "all") {
          filters.status = "All";
          filters.date = "";
        } else if (mode === "today") {
          filters.date = todayIso();
          filters.status = "All";
          $("filterStatus").value = filters.status;
          $("filterDate").value = filters.date;
          if (dataWindow.mode === "archive") {
            switchToRecentWindow(true);
            return;
          }
          renderTable();
          return;
        } else {
          filters.status = mode;
          filters.date = "";
        }
        $("filterStatus").value = filters.status;
        $("filterDate").value = filters.date;
        renderTable();
      });
    });

    // Delegated actions for both Desktop Table and Mobile Cards (Edit, Delete, Quick Confirm/Complete, Inline Status)
    var tableCardEl = $("tableCard");
    if (tableCardEl) {
      tableCardEl.addEventListener("click", function (e) {
        var quickBtn = e.target.closest("[data-quick-status-id]");
        if (quickBtn && !quickBtn.disabled) {
          updateAppointmentStatus(
            quickBtn.getAttribute("data-quick-status-id"),
            quickBtn.getAttribute("data-quick-status"),
            quickBtn
          );
          return;
        }
        var editBtn = e.target.closest("[data-edit-id]");
        if (editBtn) {
          openEditModal(editBtn.getAttribute("data-edit-id"));
          return;
        }
        var delBtn = e.target.closest("[data-delete-id]");
        if (delBtn) {
          openDeleteModal(delBtn.getAttribute("data-delete-id"));
        }
      });

      tableCardEl.addEventListener("change", function (e) {
        var selectEl = e.target.closest("[data-inline-status]");
        if (selectEl) {
          handleInlineStatusChange(selectEl);
        }
      });
    }

    // Create / Edit modal events
    $("modalForm").addEventListener("submit", handleModalSubmit);
    $("modalCloseBtn").addEventListener("click", closeSerialModal);
    $("modalCancelBtn").addEventListener("click", closeSerialModal);
    $("serialModal").addEventListener("click", function (e) {
      if (e.target === $("serialModal")) closeSerialModal();
    });

    // Delete modal events
    $("delCancelBtn").addEventListener("click", closeDeleteModal);
    $("delConfirmBtn").addEventListener("click", confirmDelete);
    $("deleteModal").addEventListener("click", function (e) {
      if (e.target === $("deleteModal")) closeDeleteModal();
    });

    // Initial session check + Auth state listener
    window.supabaseClient.auth.getSession().then(function (res) {
      applySessionView(res && res.data ? res.data.session : null);
    });

    window.supabaseClient.auth.onAuthStateChange(function (_event, session) {
      applySessionView(session);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
