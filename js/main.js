/* =====================================================================
 * Delta Medical Center & Mother and Child Hospital — Main UI Script
 * - Renders Doctor Chamber Directory with specialty, day & text filters
 * - Handles Bangla / English switch, poster lightbox, mobile navigation
 * - Validates Serial Request Form and opens pre-filled WhatsApp message
 *   to 01724-363838 (https://wa.me/8801724363838)
 * ===================================================================== */
(function () {
  "use strict";

  var WA_NUMBER = "8801724363838";
  var JS_DAY_TO_KEY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  var todayKey = JS_DAY_TO_KEY[new Date().getDay()];

  var state = {
    search: "",
    specialty: "all",
    day: "all"
  };

  var DEPARTMENTS = [
    { id: "dept:mch",   key: "svc.mch.title", enName: "Mother & Child Care",     defaultDoc: "Duty Doctor" },
    { id: "dept:gynae", key: "svc.gynae.title", enName: "Gynecology & Obstetrics", defaultDoc: "Duty Doctor" },
    { id: "dept:peds",  key: "svc.peds.title",  enName: "Pediatrics",              defaultDoc: "Duty Doctor" },
    { id: "dept:usg",   key: "svc.usg.title",   enName: "4D Ultrasonography",      defaultDoc: "Diagnostic Unit" },
    { id: "dept:xray",  key: "svc.xray.title",  enName: "Digital X-Ray",           defaultDoc: "Diagnostic Unit" },
    { id: "dept:lab",   key: "svc.lab.title",   enName: "Pathology Lab",           defaultDoc: "Diagnostic Unit" },
    { id: "dept:em",    key: "svc.em.title",    enName: "24/7 Emergency",          defaultDoc: "Duty Doctor" }
  ];

  var LAST_PHONE_KEY = "dmc-last-phone";
  var ACTIVE_QUEUE_POLL_MS = 18000;
  var IDLE_QUEUE_POLL_MS = 90000;
  var QUEUE_FORCE_COOLDOWN_MS = 5000;
  var QUEUE_VISIBILITY_COOLDOWN_MS = 12000;
  var lastFormResult = null;
  var isSubmitting = false;
  var activeSerialTab = "book";
  var lastLookupState = null;
  var isLookingUp = false;
  var hasLoadedSupabaseDoctors = false;
  var lastQueueSyncAt = 0;
  var isRefreshingQueue = false;
  var queuePollTimer = null;
  var isLiveQueueBarVisible = false;
  var canUseCdnApi =
    typeof window.fetch === "function" &&
    (window.location.protocol === "http:" || window.location.protocol === "https:");
  var cdnQueueAvailable = canUseCdnApi;
  var cdnDoctorsAvailable = canUseCdnApi;
  var poppingQueueDocIds = {};
  var poppingQueueTimers = {};
  var revealObserver = null;
  var reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  // Live doctor list (starts with fallback hardcoded list, replaced on load if Supabase `doctors` has rows)
  var activeDoctors = Array.isArray(window.DOCTORS) ? window.DOCTORS.slice() : [];
  var activeSpecialties = Object.assign({}, window.SPECIALTIES || {});

  var REVEAL_SELECTOR = ".reveal-up, .reveal-left, .reveal-right, .reveal-scale";
  var REVEAL_PENDING_SELECTOR = ".reveal-up:not(.is-visible), .reveal-left:not(.is-visible), .reveal-right:not(.is-visible), .reveal-scale:not(.is-visible)";
  var lastAnimatedDoctorCount = 0;

  function prefersReducedMotion() {
    return !!(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function hasRevealClass(el) {
    if (!el || !el.classList) return false;
    return (
      el.classList.contains("reveal-up") ||
      el.classList.contains("reveal-left") ||
      el.classList.contains("reveal-right") ||
      el.classList.contains("reveal-scale")
    );
  }

  function markQueueDocPopping(docId) {
    var key = String(docId);
    poppingQueueDocIds[key] = true;
    if (poppingQueueTimers[key]) {
      clearTimeout(poppingQueueTimers[key]);
    }
    poppingQueueTimers[key] = setTimeout(function () {
      delete poppingQueueDocIds[key];
      delete poppingQueueTimers[key];
    }, 450);
  }

  function revealElementNow(el, delayMs) {
    if (!el || el.classList.contains("is-visible")) return;
    if (prefersReducedMotion()) {
      el.style.transitionDelay = "";
      el.classList.add("is-visible", "is-revealed");
      return;
    }
    var ms = delayMs > 0 ? delayMs : 0;
    if (ms) el.style.transitionDelay = ms + "ms";
    el.classList.add("is-visible");
    setTimeout(function () {
      el.style.transitionDelay = "";
      el.classList.add("is-revealed");
    }, ms + 620);
  }

  function ensureRevealObserver() {
    if (revealObserver || !("IntersectionObserver" in window)) return revealObserver;
    revealObserver = new IntersectionObserver(
      function (entries) {
        var visibleEntries = entries.filter(function (entry) {
          return entry.isIntersecting;
        });
        visibleEntries.forEach(function (entry, batchIdx) {
          var target = entry.target;
          revealObserver.unobserve(target);
          revealElementNow(target, Math.min(batchIdx, 6) * 50);
        });
      },
      { threshold: 0.08 }
    );
    return revealObserver;
  }

  function observeRevealElements(root, useFallbackTimeout) {
    var scope = root || document;
    var nodes = [];
    if (scope !== document && hasRevealClass(scope) && !scope.classList.contains("is-visible")) {
      nodes.push(scope);
    }
    if (scope.querySelectorAll) {
      Array.prototype.forEach.call(scope.querySelectorAll(REVEAL_PENDING_SELECTOR), function (el) {
        nodes.push(el);
      });
    }
    if (!nodes.length) return;

    if (prefersReducedMotion() || !("IntersectionObserver" in window)) {
      nodes.forEach(function (el) {
        revealElementNow(el, 0);
      });
      return;
    }

    var obs = ensureRevealObserver();
    nodes.forEach(function (el) {
      if (obs) obs.observe(el);
    });

    // Guaranteed fallback for dynamically loaded Supabase doctors & filter switches
    if (useFallbackTimeout) {
      setTimeout(function () {
        nodes.forEach(function (el, idx) {
          if (el && el.isConnected && !el.classList.contains("is-visible")) {
            if (obs) obs.unobserve(el);
            revealElementNow(el, Math.min(idx % 3, 2) * 50);
          }
        });
      }, 600);
    }
  }

  /* ------------ Scroll Progress Bar, 3D Spotlight Tilt, Click Ripple & Celebration ------------ */
  function initScrollProgressBar() {
    var bar = $("scrollProgress");
    if (!bar) return;
    var ticking = false;
    function updateBar() {
      ticking = false;
      var docEl = document.documentElement;
      var maxScroll = Math.max(1, (docEl.scrollHeight || 0) - (window.innerHeight || 0));
      var ratio = Math.min(1, Math.max(0, (window.scrollY || window.pageYOffset || 0) / maxScroll));
      bar.style.transform = "scaleX(" + ratio.toFixed(4) + ")";
    }
    function requestUpdate() {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateBar);
      }
    }
    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate, { passive: true });
    updateBar();
  }

  function initInteractiveTiltCards() {
    var canHover =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (!canHover || prefersReducedMotion()) return;

    var activeTiltCard = null;

    document.addEventListener("pointermove", function (e) {
      var card = e.target && e.target.closest ? e.target.closest("[data-tilt-card]") : null;
      if (activeTiltCard && activeTiltCard !== card) {
        activeTiltCard.style.transform = "";
        activeTiltCard = null;
      }
      if (!card || (hasRevealClass(card) && !card.classList.contains("is-revealed"))) return;
      activeTiltCard = card;
      var rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var px = (e.clientX - rect.left) / rect.width;
      var py = (e.clientY - rect.top) / rect.height;
      var rotY = (px - 0.5) * 6;
      var rotX = (0.5 - py) * 5;
      card.style.transform =
        "perspective(950px) rotateX(" + rotX.toFixed(2) + "deg) rotateY(" + rotY.toFixed(2) + "deg) translateY(-5px)";
    }, { passive: true });

    document.addEventListener("pointerleave", function () {
      if (activeTiltCard) {
        activeTiltCard.style.transform = "";
        activeTiltCard = null;
      }
    }, true);
  }

  function initButtonRipples() {
    document.addEventListener("click", function (e) {
      if (prefersReducedMotion()) return;
      var btn = e.target && e.target.closest ? e.target.closest("[data-ripple]") : null;
      if (!btn || btn.disabled) return;
      var rect = btn.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var size = Math.max(rect.width, rect.height) * 0.6;
      var wave = document.createElement("span");
      wave.className = "ripple-wave";
      wave.style.width = size + "px";
      wave.style.height = size + "px";
      wave.style.left = (e.clientX - rect.left - size / 2) + "px";
      wave.style.top = (e.clientY - rect.top - size / 2) + "px";
      btn.appendChild(wave);
      setTimeout(function () {
        if (wave.parentNode) wave.parentNode.removeChild(wave);
      }, 560);
    });
  }

  function animateDoctorCountUp(targetNum) {
    var statDocs = $("statDoctors");
    if (!statDocs) return;
    var finalNum = Math.max(0, Number(targetNum) || 0);
    if (prefersReducedMotion() || finalNum <= 0 || lastAnimatedDoctorCount === finalNum) {
      statDocs.textContent = I18N.num(finalNum) + "+";
      return;
    }
    lastAnimatedDoctorCount = finalNum;
    var startTime = null;
    var duration = 820;
    function step(ts) {
      if (!startTime) startTime = ts;
      var progress = Math.min(1, (ts - startTime) / duration);
      var eased = 1 - Math.pow(1 - progress, 3);
      var current = Math.max(1, Math.round(finalNum * eased));
      statDocs.textContent = I18N.num(current) + "+";
      if (progress < 1) {
        window.requestAnimationFrame(step);
      } else {
        statDocs.textContent = I18N.num(finalNum) + "+";
      }
    }
    window.requestAnimationFrame(step);
  }

  function triggerCelebrationSparkles() {
    if (prefersReducedMotion()) return;
    var colors = ["#0f766e", "#14b8a6", "#10b981", "#34d399", "#0ea5e9", "#fbbf24"];
    var originX = (window.innerWidth || 360) / 2;
    var originY = Math.min(220, (window.innerHeight || 640) * 0.28);
    var count = 24;
    for (var i = 0; i < count; i++) {
      var dot = document.createElement("span");
      dot.className = "confetti-sparkle";
      var angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
      var dist = 75 + Math.random() * 145;
      var dx = Math.cos(angle) * dist;
      var dy = Math.sin(angle) * dist - 45;
      var rot = (Math.random() > 0.5 ? 1 : -1) * (160 + Math.random() * 240);
      var dur = Math.round(780 + Math.random() * 420);
      dot.style.left = originX + "px";
      dot.style.top = originY + "px";
      dot.style.backgroundColor = colors[i % colors.length];
      dot.style.setProperty("--c-dx", dx.toFixed(1) + "px");
      dot.style.setProperty("--c-dy", dy.toFixed(1) + "px");
      dot.style.setProperty("--c-rot", rot.toFixed(0) + "deg");
      dot.style.setProperty("--c-dur", dur + "ms");
      document.body.appendChild(dot);
      (function (el, ms) {
        setTimeout(function () {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, ms + 80);
      })(dot, dur);
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function todayIso() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  /* ------------ Supabase `doctors` Mapping & Helpers ------------ */
  function parseVisitingDays(rawDays) {
    var text = Array.isArray(rawDays) ? rawDays.join(", ") : String(rawDays || "").trim();
    var lower = text.toLowerCase();

    if (!text) {
      return { daily: false, days: [], rawLabel: "" };
    }

    if (
      /প্রতিদিন|সপ্তাহে\s*[৭7]\s*দিন|daily|every\s*day|everyday|all\s*days|7\s*days/i.test(text)
    ) {
      return { daily: true, days: ["sat", "sun", "mon", "tue", "wed", "thu", "fri"], rawLabel: text };
    }

    var dayPatterns = [
      { key: "sat", re: /শনি|\bsat(?:urday)?\b/i },
      { key: "sun", re: /রবি|\bsun(?:day)?\b/i },
      { key: "mon", re: /সোম|\bmon(?:day)?\b/i },
      { key: "tue", re: /মঙ্গল|\btue(?:s|sday)?\b/i },
      { key: "wed", re: /বুধ|\bwed(?:nesday)?\b/i },
      { key: "thu", re: /বৃহস্পতি|\bthu(?:r|rs|rsday)?\b/i },
      { key: "fri", re: /শুক্র|\bfri(?:day)?\b/i }
    ];

    var matched = [];
    dayPatterns.forEach(function (p) {
      if (p.re.test(text) || p.re.test(lower)) matched.push(p.key);
    });

    return { daily: false, days: matched, rawLabel: text };
  }

  function resolveSpecialtyKeys(specBn, specEn, registry) {
    var bn = String(specBn || "").trim();
    var en = String(specEn || "").trim();
    var combined = (bn + " " + en).toLowerCase();
    var baseSpecs = window.SPECIALTIES || {};
    var keys = [];

    var matchers = [
      { key: "gynae",      re: /গাইনি|গাইনী|প্রসূতি|স্ত্রী|gynae|gyne|obstet/i },
      { key: "pedsurgery", re: /শিশু\s*সার্জারি|pediatric\s*surg/i },
      { key: "pediatrics", re: /শিশু|নবজাতক|pediatric|neonat|child|newborn/i },
      { key: "cardiology", re: /হৃদ|কার্ডিও|cardio|heart/i },
      { key: "neuro",      re: /নিউরো|ব্রেইন|নার্ভ|স্ট্রোক|neuro|brain|spine/i },
      { key: "skin",       re: /চর্ম|যৌন|skin|dermat|vd\b/i },
      { key: "ortho",      re: /অর্থো|হাড়|ট্রমা|ortho|trauma/i },
      { key: "eye",        re: /চক্ষু|eye|ophthal/i },
      { key: "dental",     re: /দন্ত|দাঁত|মুখ|ডেন্টাল|ডেন্টিস্ট্রি|ওরাল|ম্যাক্সিলো|dental|dentist|oral|maxillo/i },
      { key: "surgery",    re: /সার্জারি|সার্জারী|সার্জন|surgery|surgeon/i },
      { key: "medicine",   re: /মেডিসিন|medicine/i }
    ];

    matchers.forEach(function (m) {
      if (m.re.test(combined)) {
        if (
          m.key === "surgery" &&
          (keys.indexOf("pedsurgery") !== -1 || keys.indexOf("dental") !== -1) &&
          !/জেনারেল|general/i.test(combined)
        ) {
          return;
        }
        keys.push(m.key);
        if (baseSpecs[m.key]) {
          registry[m.key] = baseSpecs[m.key];
        }
      }
    });

    if (!keys.length && (en || bn)) {
      var slug = "spec-" + (en || bn).toLowerCase().replace(/[^a-z0-9\u0980-\u09FF]+/g, "-").replace(/^-|-$/g, "");
      if (!slug || slug === "spec-") slug = "spec-general";
      keys.push(slug);
      registry[slug] = { bn: bn || en, en: en || bn };
    }

    return keys;
  }

  function normalizeDoctorMatchKey(name) {
    var str = String(name || "");
    if (typeof str.normalize === "function") str = str.normalize("NFC");
    return str
      .trim()
      .toLowerCase()
      .replace(/^ডা[.:ঃ]?\s*/, "ডা.")
      .replace(/মো[.:ঃ]\s*/g, "মোঃ ")
      .replace(/^dr\.?\s*/i, "dr.")
      .replace(/\s+/g, " ");
  }

  function findHardcodedPosterMatch(nameBn, nameEn) {
    var fallback = window.DOCTORS || [];
    var enKey = normalizeDoctorMatchKey(nameEn);
    var bnKey = normalizeDoctorMatchKey(nameBn);
    return fallback.find(function (d) {
      return (
        (enKey && d.name && d.name.en && normalizeDoctorMatchKey(d.name.en) === enKey) ||
        (bnKey && d.name && d.name.bn && normalizeDoctorMatchKey(d.name.bn) === bnKey)
      );
    }) || null;
  }

  function buildSupabaseScheduleSlots(rawDays, rawHours) {
    var dayParts = String(rawDays || "")
      .split(/\s*\/\s*|\r?\n/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    var hourParts = String(rawHours || "")
      .split(/\s*\/\s*|\r?\n/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    if (!hourParts.length) {
      var onlyDays = parseVisitingDays(rawDays);
      return [{
        daily: onlyDays.daily,
        days: onlyDays.days,
        rawDayLabel: onlyDays.rawLabel,
        bn: "",
        en: ""
      }];
    }

    // Multiple day segments paired 1-to-1 with multiple hour segments (e.g. "রবি, মঙ্গল / শুক্র")
    if (dayParts.length > 1) {
      var len = Math.max(dayParts.length, hourParts.length);
      var paired = [];
      for (var i = 0; i < len; i++) {
        var dStr = dayParts[i] || "";
        var hStr = hourParts[i] || hourParts[hourParts.length - 1] || "";
        var pd = parseVisitingDays(dStr);
        paired.push({
          daily: pd.daily,
          days: pd.days,
          rawDayLabel: pd.rawLabel,
          bn: hStr,
          en: hStr
        });
      }
      return paired;
    }

    // Single day string with one or more "/" separated time slots
    var baseDays = parseVisitingDays(rawDays);
    return hourParts.map(function (slotTime, idx) {
      if (idx === 0) {
        return {
          daily: baseDays.daily,
          days: baseDays.days,
          rawDayLabel: baseDays.rawLabel,
          bn: slotTime,
          en: slotTime
        };
      }
      var inlineDays = parseVisitingDays(slotTime);
      return {
        daily: inlineDays.daily,
        days: inlineDays.days,
        rawDayLabel: "",
        bn: slotTime,
        en: slotTime
      };
    });
  }

  function mapSupabaseDoctors(rows) {
    var nextSpecs = {};
    var mapped = rows.map(function (row) {
      var specBn = String(row.specialty_bn || "").trim();
      var specEn = String(row.specialty_en || "").trim();
      var specKeys = resolveSpecialtyKeys(specBn, specEn, nextSpecs);
      var scheduleSlots = buildSupabaseScheduleSlots(row.visiting_days, row.visiting_hours);
      var uploadedPhoto = String(row.photo_url || "").trim();
      var posterMatch = findHardcodedPosterMatch(row.name_bn, row.name_en);

      return {
        id: String(row.id),
        name: {
          bn: String(row.name_bn || row.name_en || "").trim(),
          en: String(row.name_en || row.name_bn || "").trim()
        },
        focus: {
          bn: specBn || specEn,
          en: specEn || specBn
        },
        specialtyLabel: {
          bn: specBn || specEn,
          en: specEn || specBn
        },
        degrees: {
          bn: String(row.qualifications || "").trim(),
          en: String(row.qualifications || "").trim()
        },
        designation: { bn: "", en: "" },
        specialties: specKeys,
        schedule: scheduleSlots,
        room_no: String(row.room_no || "").trim(),
        current_serial: row.current_serial != null ? Number(row.current_serial) : 0,
        queue_updated_date: row.queue_updated_date ? String(row.queue_updated_date).slice(0, 10) : "",
        poster: uploadedPhoto || (posterMatch ? posterMatch.poster : ""),
        isUploadedPhoto: !!uploadedPhoto,
        face: uploadedPhoto ? { x: 50, y: 25 } : (posterMatch ? posterMatch.face : null),
        fromSupabase: true
      };
    });

    return { doctors: mapped, specialties: nextSpecs };
  }

  function formatSerialCode(serialNo) {
    var n = parseInt(serialNo, 10);
    if (isNaN(n) || n <= 0) return "";
    return "SL-" + String(n).padStart(2, "0");
  }

  function todayLocalIso() {
    return new Date().toLocaleDateString("en-CA");
  }

  function isDoctorQueueRunningToday(doc) {
    return doc && doc.queue_updated_date === todayLocalIso() && (Number(doc.current_serial) || 0) > 0;
  }

  var queueTeaserShown = false;
  var queueTeaserTimer = null;

  function hideQueueTeaser() {
    var teaser = $("liveQueueTeaser");
    if (teaser) teaser.classList.add("hidden");
    if (queueTeaserTimer) {
      clearTimeout(queueTeaserTimer);
      queueTeaserTimer = null;
    }
  }

  function scheduleQueueTeaser(hasLive) {
    if (queueTeaserShown) return;
    var teaser = $("liveQueueTeaser");
    var teaserText = $("liveQueueTeaserText");
    var popover = $("liveQueuePopover");
    if (!teaser || !teaserText) return;
    if (popover && !popover.classList.contains("hidden")) return;

    queueTeaserShown = true;
    teaserText.textContent = I18N.t(hasLive ? "queue.teaserLive" : "queue.teaserIdle");
    setTimeout(function () {
      if (popover && !popover.classList.contains("hidden")) return;
      teaser.classList.remove("hidden");
      queueTeaserTimer = setTimeout(hideQueueTeaser, 5500);
    }, 1400);
  }

  function setQueuePopoverOpen(open) {
    var popover = $("liveQueuePopover");
    var fab = $("liveQueueFab");
    if (!popover || !fab) return;
    if (open) hideQueueTeaser();
    popover.classList.toggle("hidden", !open);
    fab.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) {
      refreshLiveQueueSilently(true);
    }
    schedulePublicQueuePoll();
  }

  function renderLiveQueueTicker() {
    var section = $("liveQueueSection");
    var grid = $("liveQueueGrid");
    var timeEl = $("liveQueueTime");
    var popoverList = $("liveQueuePopoverList");
    var fabDot = $("liveQueueFabDot");
    var fabLabel = $("liveQueueFabLabel");
    var widget = $("liveQueueWidget");

    var lang = I18N.lang;

    if (!activeDoctors.length) {
      if (section) section.classList.add("hidden");
      if (widget) widget.classList.add("hidden");
      if (grid) grid.innerHTML = "";
      if (popoverList) popoverList.innerHTML = "";
      return;
    }

    if (widget) widget.classList.remove("hidden");

    // Separate currently running chambers vs standby chambers (preserving display_order)
    var runningDocs = [];
    var standbyDocs = [];
    activeDoctors.forEach(function (doc) {
      if (isDoctorQueueRunningToday(doc)) runningDocs.push(doc);
      else standbyDocs.push(doc);
    });
    var orderedAll = runningDocs.concat(standbyDocs);

    updateQueueTimestamps();

    // 1. Live Chamber Queue horizontal card grid: shown ONLY when >= 1 chamber is actively running
    if (section && grid) {
      if (runningDocs.length > 0) {
        section.classList.remove("hidden");
        grid.innerHTML = runningDocs.map(function (doc, qIdx) {
          var docName = doc.name[lang] || doc.name.bn || doc.name.en;
          var slCode = formatSerialCode(doc.current_serial);
          var isPopping = !!poppingQueueDocIds[String(doc.id)];
          var specSub = (doc.specialtyLabel && (doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en))
            || (doc.focus && (doc.focus[lang] || doc.focus.bn)) || "";
          var metaText = doc.room_no
            ? I18N.t("doc.room") + ": " + doc.room_no
            : specSub;
          return (
            '<button type="button" data-book-doc="' + escapeHtml(doc.id) + '" style="animation-delay:' + (Math.min(qIdx, 6) * 55) + 'ms" ' +
                    'class="status-pop-in flex items-center justify-between gap-2.5 rounded-xl bg-slate-50/70 border border-slate-200/80 hover:-translate-y-1 hover:shadow-md px-3.5 py-2.5 text-left transition-transform duration-200 active:scale-[0.97] cursor-pointer min-w-0">' +
              '<div class="min-w-0 flex-1">' +
                '<p class="font-bold text-slate-900 text-xs sm:text-sm leading-snug truncate">' + escapeHtml(docName) + "</p>" +
                '<p class="text-[11px] text-slate-500 truncate mt-0.5 flex items-center gap-1.5">' +
                  '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0" aria-hidden="true"></span>' +
                  '<span class="truncate">' + escapeHtml(metaText || I18N.t("queue.shortLabel")) + "</span>" +
                "</p>" +
              "</div>" +
              '<span class="rounded-full bg-teal-700 text-white font-bold px-2.5 py-1 text-xs tracking-wide shrink-0 whitespace-nowrap' + (isPopping ? " serial-pop" : "") + '">' +
                escapeHtml(slCode) +
              "</span>" +
            "</button>"
          );
        }).join("");
        observeRevealElements(section, true);
      } else {
        section.classList.add("hidden");
        grid.innerHTML = "";
      }
    }

    // 2. Floating live-green corner pill
    var fabBtn = $("liveQueueFab");
    var teaserText = $("liveQueueTeaserText");
    if (teaserText) {
      teaserText.textContent = I18N.t(runningDocs.length > 0 ? "queue.teaserLive" : "queue.teaserIdle");
    }
    if (fabDot && fabLabel) {
      if (runningDocs.length > 0) {
        fabDot.innerHTML =
          '<span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-90"></span>' +
          '<span class="relative inline-flex rounded-full h-2 w-2 sm:h-2.5 sm:w-2.5 bg-emerald-400"></span>';
        if (fabBtn) {
          fabBtn.classList.add("live-fab--live");
        }
        if (runningDocs.length === 1) {
          var singlePop = poppingQueueDocIds[String(runningDocs[0].id)] ? " serial-pop" : "";
          fabLabel.innerHTML =
            '<span class="text-white">চলমান</span> <span class="inline-block rounded-full bg-emerald-400 text-emerald-950 font-extrabold px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] leading-none' + singlePop + '">' +
            escapeHtml(formatSerialCode(runningDocs[0].current_serial)) +
            "</span>";
        } else {
          fabLabel.innerHTML =
            '<span class="text-white">' + escapeHtml(I18N.t("queue.fabIdle")) + "</span> " +
            '<span class="rounded-full bg-emerald-400 text-emerald-950 font-extrabold px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] leading-none">' +
            escapeHtml(I18N.num(runningDocs.length)) +
            "</span>";
        }
      } else {
        fabDot.innerHTML =
          '<span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75"></span>' +
          '<span class="relative inline-flex rounded-full h-2 w-2 sm:h-2.5 sm:w-2.5 bg-emerald-400"></span>';
        if (fabBtn) {
          fabBtn.classList.remove("live-fab--live");
        }
        fabLabel.textContent = I18N.t("queue.fabIdle");
      }
    }
    scheduleQueueTeaser(runningDocs.length > 0);

    // 3. Slide-up popover drawer list (all active doctors, running first)
    if (popoverList) {
      popoverList.innerHTML = orderedAll.map(function (doc) {
        var docName = doc.name[lang] || doc.name.bn || doc.name.en;
        var specText = (doc.specialtyLabel && (doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en))
          || (doc.focus && (doc.focus[lang] || doc.focus.bn)) || "";
        var isRunning = isDoctorQueueRunningToday(doc);
        var slCode = formatSerialCode(doc.current_serial);
        var isPopping = !!poppingQueueDocIds[String(doc.id)];

        var badgeHtml = isRunning
          ? '<span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap' + (isPopping ? " serial-pop" : "") + '">' +
              '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>' +
              "<span>চলমান সিরিয়াল: " + escapeHtml(slCode) + "</span>" +
            "</span>"
          : '<span class="inline-flex items-center rounded-full bg-slate-100 text-slate-500 px-2 py-0.5 text-[11px] font-medium whitespace-nowrap">' +
              "চেম্বার শুরু হয়নি" +
            "</span>";

        return (
          '<div class="rounded-xl bg-white border ' + (isRunning ? "border-teal-200 shadow-sm" : "border-slate-200/80") + ' p-3 flex items-center justify-between gap-2.5">' +
            '<div class="min-w-0 flex-1">' +
              '<p class="font-bold text-slate-900 text-xs sm:text-sm leading-snug truncate">' + escapeHtml(docName) + "</p>" +
              '<p class="text-[11px] text-slate-500 truncate mt-0.5">' +
                escapeHtml(specText) + (doc.room_no ? " · " + escapeHtml(doc.room_no) : "") +
              "</p>" +
            "</div>" +
            '<div class="flex flex-col items-end gap-1 shrink-0">' +
              badgeHtml +
              '<button type="button" data-book-doc="' + escapeHtml(doc.id) + '" class="text-[11px] font-semibold text-teal-700 hover:text-teal-800 hover:underline cursor-pointer">' +
                escapeHtml(I18N.t("doc.serial")) + " →" +
              "</button>" +
            "</div>" +
          "</div>"
        );
      }).join("");
    }
  }

  function updateQueueTimestamps() {
    var lang = I18N.lang;
    var ts = lastQueueSyncAt ? new Date(lastQueueSyncAt) : new Date();
    var formatted = ts.toLocaleTimeString(lang === "bn" ? "bn-BD" : "en-US", {
      hour: "numeric",
      minute: "2-digit"
    });
    var popoverTime = $("liveQueueTime");
    if (popoverTime) {
      popoverTime.textContent = "· " + formatted;
    }
    var barTime = $("liveQueueBarTime");
    if (barTime) {
      barTime.textContent = I18N.t("queue.updatedAt", { time: formatted });
    }
  }

  function setQueueRefreshBusy(busy) {
    document.querySelectorAll("[data-refresh-queue]").forEach(function (btn) {
      btn.disabled = !!busy;
      var icon = btn.querySelector(".queue-refresh-icon");
      if (icon) icon.classList.toggle("animate-spin", !!busy);
      var lbl = btn.querySelector("[data-refresh-label]");
      if (lbl) lbl.textContent = I18N.t(busy ? "queue.refreshing" : "queue.refresh");
    });
  }

  function isPublicQueueActivelyViewed() {
    var popover = $("liveQueuePopover");
    var popoverOpen = !!(popover && !popover.classList.contains("hidden"));
    var hasLookupResults = !!(
      lastLookupState &&
      lastLookupState.type === "results" &&
      Array.isArray(lastLookupState.rows) &&
      lastLookupState.rows.length > 0
    );
    return isLiveQueueBarVisible || popoverOpen || hasLookupResults;
  }

  function initLiveQueueBarObserver() {
    var section = $("liveQueueSection");
    if (!section || !("IntersectionObserver" in window)) return;
    var barObs = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var nextVisible = !!(entry.isIntersecting && !section.classList.contains("hidden"));
          if (nextVisible !== isLiveQueueBarVisible) {
            isLiveQueueBarVisible = nextVisible;
            schedulePublicQueuePoll();
          }
        });
      },
      { threshold: 0.1 }
    );
    barObs.observe(section);
  }

  function schedulePublicQueuePoll() {
    if (queuePollTimer) {
      clearTimeout(queuePollTimer);
      queuePollTimer = null;
    }
    var baseDelay = isPublicQueueActivelyViewed() ? ACTIVE_QUEUE_POLL_MS : IDLE_QUEUE_POLL_MS;
    // Small random jitter (0-4s) spreads concurrent visitors evenly instead of synchronized spikes
    var jitter = Math.floor(Math.random() * 4000);
    queuePollTimer = setTimeout(function () {
      queuePollTimer = null;
      if (!document.hidden) {
        refreshLiveQueueSilently(false, false);
      }
      schedulePublicQueuePoll();
    }, baseDelay + jitter);
  }

  function fetchLiveQueueRows() {
    if (cdnQueueAvailable) {
      return fetch("/api/live-queue", {
        method: "GET",
        headers: { Accept: "application/json" }
      })
        .then(function (res) {
          if (!res.ok) {
            if (res.status === 404 || res.status === 405) {
              cdnQueueAvailable = false;
            }
            throw new Error("CDN queue HTTP " + res.status);
          }
          var ct = res.headers.get("content-type") || "";
          if (ct.indexOf("application/json") === -1) {
            cdnQueueAvailable = false;
            throw new Error("Non-JSON queue response");
          }
          return res.json();
        })
        .then(function (payload) {
          if (payload && Array.isArray(payload.doctors)) {
            return payload.doctors;
          }
          throw new Error("Invalid queue payload");
        })
        .catch(function () {
          return fetchLiveQueueRowsDirect();
        });
    }
    return fetchLiveQueueRowsDirect();
  }

  function fetchLiveQueueRowsDirect() {
    if (!window.supabaseClient) return Promise.resolve(null);
    return window.supabaseClient
      .from("doctors")
      .select("id, current_serial, queue_updated_date")
      .eq("is_active", true)
      .then(function (res) {
        if (res.error || !Array.isArray(res.data)) return null;
        return res.data;
      });
  }

  function refreshLiveQueueSilently(force, userInitiated) {
    if (isRefreshingQueue) return;

    var now = Date.now();
    var minGap = force ? QUEUE_FORCE_COOLDOWN_MS : QUEUE_VISIBILITY_COOLDOWN_MS;
    if (lastQueueSyncAt && now - lastQueueSyncAt < minGap) {
      // Give brief visual confirmation if the user tapped Refresh within the 5s cooldown
      if (userInitiated) {
        setQueueRefreshBusy(true);
        setTimeout(function () {
          setQueueRefreshBusy(false);
          updateQueueTimestamps();
        }, 350);
      }
      return;
    }

    // If full directory hasn't loaded yet, load it once instead of partial queue columns
    if (!hasLoadedSupabaseDoctors) {
      loadActiveDoctorsFromSupabase(userInitiated);
      return;
    }

    isRefreshingQueue = true;
    if (userInitiated) setQueueRefreshBusy(true);

    fetchLiveQueueRows()
      .then(function (rows) {
        if (!Array.isArray(rows)) return;
        lastQueueSyncAt = Date.now();

        var byId = {};
        rows.forEach(function (row) {
          byId[String(row.id)] = row;
        });

        var changed = false;
        var today = todayLocalIso();
        activeDoctors.forEach(function (doc) {
          var fresh = byId[String(doc.id)];
          if (!fresh) return;
          var nextSerial = fresh.current_serial != null ? Number(fresh.current_serial) : 0;
          var nextDate = fresh.queue_updated_date ? String(fresh.queue_updated_date).slice(0, 10) : "";
          if (doc.current_serial !== nextSerial || doc.queue_updated_date !== nextDate) {
            if (nextDate === today && nextSerial > 0 && nextSerial !== Number(doc.current_serial || 0)) {
              markQueueDocPopping(doc.id);
            }
            doc.current_serial = nextSerial;
            doc.queue_updated_date = nextDate;
            changed = true;
          }
        });

        if (changed) {
          renderLiveQueueTicker();
          renderDoctors({ skipReveal: true });
          if (lastLookupState && lastLookupState.type === "results") {
            renderLookupResults();
          }
        } else {
          updateQueueTimestamps();
        }
      })
      .catch(function () { /* silent background sync */ })
      .finally(function () {
        isRefreshingQueue = false;
        if (userInitiated) setQueueRefreshBusy(false);
      });
  }

  function applyDoctorDirectoryUpdate(nextDoctors, nextSpecs) {
    activeDoctors = nextDoctors;
    activeSpecialties = nextSpecs && Object.keys(nextSpecs).length
      ? nextSpecs
      : Object.assign({}, window.SPECIALTIES || {});

    if (state.specialty !== "all" && !activeSpecialties[state.specialty]) {
      state.specialty = "all";
    }

    updateLocalizedStatsAndLinks();
    renderSpecialtyControls();
    renderLiveQueueTicker();
    renderDoctors();
    renderFormTargetOptions();
    updateDayHint();
  }

  function fetchActiveDoctorRows() {
    if (cdnDoctorsAvailable) {
      return fetch("/api/doctors", {
        method: "GET",
        headers: { Accept: "application/json" }
      })
        .then(function (res) {
          if (!res.ok) {
            if (res.status === 404 || res.status === 405) {
              cdnDoctorsAvailable = false;
            }
            throw new Error("CDN doctors HTTP " + res.status);
          }
          var ct = res.headers.get("content-type") || "";
          if (ct.indexOf("application/json") === -1) {
            cdnDoctorsAvailable = false;
            throw new Error("Non-JSON doctors response");
          }
          return res.json();
        })
        .then(function (payload) {
          if (payload && Array.isArray(payload.doctors)) {
            return { data: payload.doctors, error: null };
          }
          throw new Error("Invalid doctors payload");
        })
        .catch(function () {
          return fetchActiveDoctorRowsDirect();
        });
    }
    return fetchActiveDoctorRowsDirect();
  }

  function fetchActiveDoctorRowsDirect() {
    if (!window.supabaseClient) return Promise.resolve({ data: null, error: true });
    return window.supabaseClient
      .from("doctors")
      .select("*")
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id", { ascending: true });
  }

  function loadActiveDoctorsFromSupabase(userInitiated) {
    if (userInitiated) setQueueRefreshBusy(true);

    fetchActiveDoctorRows()
      .then(function (res) {
        if (!res || res.error) {
          // Keep hardcoded fallback silently if table isn't ready or offline
          return;
        }
        var rows = Array.isArray(res.data) ? res.data : [];
        if (rows.length > 0) {
          hasLoadedSupabaseDoctors = true;
          lastQueueSyncAt = Date.now();
          var mapped = mapSupabaseDoctors(rows);
          applyDoctorDirectoryUpdate(mapped.doctors, mapped.specialties);
          return;
        }

        // If 0 active rows returned, check whether the `doctors` table itself is empty.
        // Keep hardcoded fallback ONLY if the `doctors` table is currently empty.
        if (!window.supabaseClient) return;
        return window.supabaseClient
          .from("doctors")
          .select("id", { count: "exact", head: true })
          .then(function (countRes) {
            if (!countRes.error && typeof countRes.count === "number" && countRes.count > 0) {
              applyDoctorDirectoryUpdate([], window.SPECIALTIES || {});
            }
          });
      })
      .catch(function () {
        /* Fallback to window.DOCTORS on network error */
      })
      .finally(function () {
        if (userInitiated) setQueueRefreshBusy(false);
      });
  }

  function doctorVisitsOnDay(doc, dayKey) {
    if (dayKey === "all") return true;
    return (doc.schedule || []).some(function (slot) {
      if (slot.daily) return true;
      return Array.isArray(slot.days) && slot.days.indexOf(dayKey) !== -1;
    });
  }

  function formatScheduleLines(doc, lang) {
    var labels = window.DAY_LABELS || {};
    return (doc.schedule || []).map(function (slot) {
      var dayPart = "";
      if (slot.daily) {
        dayPart = labels.daily ? labels.daily[lang] : (lang === "bn" ? "প্রতিদিন" : "Daily");
      } else if (Array.isArray(slot.days) && slot.days.length) {
        dayPart = slot.days.map(function (d) {
          return labels[d] ? labels[d][lang] : d;
        }).join(", ");
      } else if (slot.rawDayLabel) {
        dayPart = slot.rawDayLabel;
      }
      var timePart = slot[lang] || slot.bn || slot.en || "";
      return { dayPart: dayPart, timePart: timePart, isDaily: !!slot.daily };
    });
  }

  /* ------------ Render Specialty Filter Pills, Dropdown & More Chips ------------ */
  function renderSpecialtyControls() {
    var lang = I18N.lang;
    var specs = activeSpecialties;
    var current = state.specialty;
    var specKeys = Object.keys(specs);

    var tabs = $("specTabs");
    if (tabs) {
      var activePillCls =
        "chip-pop rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition-all duration-200 hover:-translate-y-0.5 active:scale-95 cursor-pointer bg-teal-700 text-white border border-teal-700 shadow-sm";
      var idlePillCls =
        "rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-all duration-200 hover:-translate-y-0.5 active:scale-95 cursor-pointer bg-white text-slate-600 border border-slate-200 hover:bg-teal-50/50 hover:border-teal-200 hover:text-teal-900";

      var tabItems = [{ key: "all", label: I18N.t("doc.allSpecialties") }];
      specKeys.forEach(function (key) {
        tabItems.push({
          key: key,
          label: specs[key][lang] || specs[key].en || specs[key].bn
        });
      });

      tabs.innerHTML = tabItems.map(function (item) {
        var isActive = item.key === current;
        return (
          '<button type="button" role="tab" aria-selected="' + (isActive ? "true" : "false") + '" ' +
          'data-spec-tab="' + escapeHtml(item.key) + '" ' +
          'class="' + (isActive ? activePillCls : idlePillCls) + '">' +
            escapeHtml(item.label) +
          "</button>"
        );
      }).join("");
    }

    var select = $("specFilter");
    if (select) {
      var html = '<option value="all">' + escapeHtml(I18N.t("doc.allSpecialties")) + "</option>";
      specKeys.forEach(function (key) {
        var sel = key === current ? " selected" : "";
        html += '<option value="' + escapeHtml(key) + '"' + sel + ">" + escapeHtml(specs[key][lang] || specs[key].en || specs[key].bn) + "</option>";
      });
      select.innerHTML = html;
    }

    var more = $("moreSpecs");
    if (more) {
      more.innerHTML = specKeys.map(function (key) {
        return (
          '<a href="#doctors" data-filter-spec="' + escapeHtml(key) + '" ' +
          'class="chip hover-arrow-shift hover:-translate-y-0.5 active:scale-95"><span>' + escapeHtml(specs[key][lang] || specs[key].en || specs[key].bn) + '</span> <span class="arrow-glyph">→</span></a>'
        );
      }).join("");
    }
  }

  /* ------------ Render Visiting Day Filter Chips ------------ */
  function renderDayChips() {
    var wrap = $("dayChips");
    if (!wrap) return;
    var lang = I18N.lang;
    var days = window.DAYS || [];
    var labels = window.DAY_LABELS || {};

    var items = [{ key: "all", label: I18N.t("doc.allDays"), isToday: false }];
    days.forEach(function (d) {
      items.push({
        key: d,
        label: labels[d] ? labels[d][lang] : d,
        isToday: d === todayKey
      });
    });

    wrap.innerHTML = items.map(function (item) {
      var active = state.day === item.key;
      var todayBadge = item.isToday
        ? '<span class="chip-today">' + escapeHtml(I18N.t("doc.today")) + "</span>"
        : "";
      return (
        '<button type="button" role="radio" aria-checked="' + (active ? "true" : "false") + '" ' +
        'data-day-chip="' + escapeHtml(item.key) + '" ' +
        'class="chip hover:-translate-y-0.5 active:scale-95' + (active ? " is-active chip-pop" : "") + '">' +
        "<span>" + escapeHtml(item.label) + "</span>" +
        todayBadge +
        "</button>"
      );
    }).join("");
  }

  /* ------------ Filter & Render Doctor Cards ------------ */
  function filterDoctors() {
    var docs = activeDoctors;
    var specs = activeSpecialties;
    var q = state.search.trim().toLowerCase();

    return docs.filter(function (doc) {
      if (state.specialty !== "all") {
        if (!Array.isArray(doc.specialties) || doc.specialties.indexOf(state.specialty) === -1) {
          return false;
        }
      }
      if (!doctorVisitsOnDay(doc, state.day)) {
        return false;
      }
      if (q) {
        var specText = (doc.specialties || []).map(function (s) {
          return specs[s] ? (specs[s].bn || "") + " " + (specs[s].en || "") : "";
        }).join(" ");
        var haystack = [
          doc.name.bn, doc.name.en,
          doc.focus.bn, doc.focus.en,
          doc.degrees.bn, doc.degrees.en,
          doc.designation.bn, doc.designation.en,
          doc.room_no || "",
          specText
        ].join(" ").toLowerCase();
        if (haystack.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderDoctors(opts) {
    var options = opts || {};
    var skipReveal = !!options.skipReveal;
    var grid = $("docGrid");
    var empty = $("docEmpty");
    var countEl = $("docCount");
    if (!grid) return;

    var lang = I18N.lang;
    var specs = activeSpecialties;
    var list = filterDoctors();

    if (countEl) {
      countEl.textContent = I18N.t("doc.count", { n: I18N.num(list.length) });
    }

    if (!list.length) {
      grid.innerHTML = "";
      grid.classList.add("hidden");
      if (empty) empty.classList.remove("hidden");
      return;
    }

    grid.classList.remove("hidden");
    if (empty) empty.classList.add("hidden");

    grid.innerHTML = list.map(function (doc) {
      var name = doc.name[lang] || doc.name.bn || doc.name.en;
      var focus = doc.focus[lang] || doc.focus.bn || doc.focus.en;
      var degrees = doc.degrees[lang] || doc.degrees.bn || doc.degrees.en;
      var desig = (doc.designation && (doc.designation[lang] || doc.designation.bn)) || "";
      var faceX = (doc.face && doc.face.x) || 75;
      var faceY = (doc.face && doc.face.y) || 30;
      var hasPoster = !!doc.poster;

      var badgesHtml = "";
      if (doc.specialtyLabel && (doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en)) {
        badgesHtml =
          '<span class="inline-block bg-teal-50 text-teal-800 text-xs font-semibold px-2.5 py-1 rounded-full leading-tight">' +
            escapeHtml(doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en) +
          "</span>";
      } else {
        badgesHtml = (doc.specialties || []).map(function (sp) {
          var label = specs[sp] ? (specs[sp][lang] || specs[sp].en || specs[sp].bn) : sp;
          return (
            '<span class="inline-block bg-teal-50 text-teal-800 text-xs font-semibold px-2.5 py-1 rounded-full leading-tight">' +
              escapeHtml(label) +
            "</span>"
          );
        }).join(" ");
      }

      var avatarCls = doc.isUploadedPhoto
        ? "doc-avatar doc-avatar--uploaded w-16 h-16 rounded-2xl ring-2 ring-teal-50 group relative cursor-pointer"
        : "doc-avatar w-16 h-16 rounded-2xl ring-2 ring-teal-50 group relative cursor-pointer";
      var avatarHtml = hasPoster
        ? '<button type="button" data-poster-doc="' + escapeHtml(doc.id) + '" class="' + avatarCls + '" title="' + escapeHtml(I18N.t("doc.poster")) + '">' +
            '<img src="' + escapeHtml(doc.poster) + '" loading="lazy" decoding="async" class="w-full h-full object-cover" ' +
              'style="object-position:' + faceX + "% " + faceY + '%" ' +
              'alt="' + escapeHtml(I18N.t("doc.photoAlt", { name: name })) + '" />' +
          "</button>"
        : '<div class="w-16 h-16 rounded-2xl bg-teal-50 text-teal-700 ring-2 ring-teal-50 grid place-items-center shrink-0" aria-hidden="true">' +
            '<svg class="icon w-7 h-7"><use href="#i-steth"/></svg>' +
          "</div>";

      var schedLines = formatScheduleLines(doc, lang).map(function (line) {
        var pillClass = line.isDaily
          ? "bg-teal-100/80 text-teal-900"
          : "bg-white border border-slate-200/80 text-slate-700";
        return (
          '<div class="flex flex-wrap items-center justify-between gap-1.5">' +
            (line.dayPart
              ? '<span class="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md ' + pillClass + '">' +
                  escapeHtml(line.dayPart) +
                "</span>"
              : "") +
            '<span class="font-medium text-slate-700 text-xs">' +
              escapeHtml(line.timePart) +
            "</span>" +
          "</div>"
        );
      }).join('<div class="my-1.5 border-t border-slate-200/70"></div>');

      var roomHtml = doc.room_no
        ? '<p class="mt-2 pt-2 border-t border-slate-200/70 text-xs font-medium text-slate-500 flex items-center gap-1.5">' +
            '<svg class="icon w-3.5 h-3.5 text-teal-700 shrink-0"><use href="#i-pin"/></svg>' +
            "<span>" + escapeHtml(I18N.t("doc.room")) + ": " + escapeHtml(doc.room_no) + "</span>" +
          "</p>"
        : "";

      var liveDocPill = isDoctorQueueRunningToday(doc)
        ? '<span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap">' +
            '<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>' +
            "<span>" + escapeHtml(formatSerialCode(doc.current_serial)) + "</span>" +
          "</span>"
        : "";

      return (
        '<article class="flex flex-col h-full bg-white rounded-2xl border border-slate-200/90 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] p-5">' +
          // Top row: Portrait beside Doctor Name & Specialty Badge
          '<div class="flex items-start gap-3.5">' +
            avatarHtml +
            '<div class="min-w-0 flex-1">' +
              '<h3 class="text-lg font-bold text-slate-900 leading-snug">' + escapeHtml(name) + "</h3>" +
              '<div class="mt-1.5 flex flex-wrap items-center gap-1.5">' + badgesHtml + liveDocPill + "</div>" +
            "</div>" +
          "</div>" +

          // Middle: Degrees, Designation & Hairline-Separated Tidy Schedule Box
          '<div class="mt-3.5 flex-1 flex flex-col">' +
            (degrees ? '<p class="text-sm text-slate-700 font-medium leading-relaxed">' + escapeHtml(degrees) + "</p>" : "") +
            (desig ? '<p class="text-xs text-slate-500 mt-1 leading-relaxed">' + escapeHtml(desig) + "</p>" : "") +
            (!doc.fromSupabase && focus && !desig ? '<p class="text-xs text-slate-500 mt-1 leading-relaxed">' + escapeHtml(focus) + "</p>" : "") +

            '<div class="mt-3.5 pt-3.5 border-t border-slate-100">' +
              '<div class="bg-slate-50 rounded-xl p-3 text-xs text-slate-700 border border-slate-100">' +
                '<p class="text-[11px] font-semibold text-slate-500 mb-1.5 flex items-center gap-1">' +
                  '<svg class="icon w-3.5 h-3.5 text-teal-700 shrink-0"><use href="#i-clock"/></svg>' +
                  "<span>" + escapeHtml(I18N.t("doc.schedule")) + "</span>" +
                "</p>" +
                schedLines +
                roomHtml +
              "</div>" +
            "</div>" +
          "</div>" +

          // Bottom: Full-width Clinical Teal Book Serial Button
          '<div class="mt-auto pt-4">' +
            '<button type="button" data-book-doc="' + escapeHtml(doc.id) + '" class="w-full inline-flex items-center justify-center gap-2 bg-teal-700 text-white font-semibold py-2.5 px-4 rounded-xl text-sm shadow-sm cursor-pointer">' +
              '<svg class="icon w-4 h-4"><use href="#i-cal"/></svg>' +
              "<span>" + escapeHtml(I18N.t("doc.serial")) + "</span>" +
            "</button>" +
          "</div>" +
        "</article>"
      );
    }).join("");
  }

  /* ------------ Populate Serial Form Dropdown ------------ */
  function renderFormTargetOptions() {
    var select = $("fTarget");
    if (!select) return;
    var lang = I18N.lang;
    var prev = select.value;
    var docs = activeDoctors;
    var specs = activeSpecialties;

    var html = '<option value="">' + escapeHtml(I18N.t("form.choose")) + "</option>";

    if (docs.length) {
      html += '<optgroup label="' + escapeHtml(I18N.t("form.groupDoctors")) + '">';
      docs.forEach(function (doc) {
        var spNames = "";
        if (doc.specialtyLabel && (doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en)) {
          spNames = doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en;
        } else {
          spNames = (doc.specialties || []).map(function (s) {
            return specs[s] ? (specs[s][lang] || specs[s].en || specs[s].bn) : s;
          }).join(", ");
        }
        var label = (doc.name[lang] || doc.name.bn || doc.name.en) + (spNames ? " — " + spNames : "");
        var val = "doc:" + doc.id;
        html += '<option value="' + escapeHtml(val) + '">' + escapeHtml(label) + "</option>";
      });
      html += "</optgroup>";
    }

    html += '<optgroup label="' + escapeHtml(I18N.t("form.groupDepts")) + '">';
    DEPARTMENTS.forEach(function (d) {
      html += '<option value="' + escapeHtml(d.id) + '">' + escapeHtml(I18N.t(d.key)) + "</option>";
    });
    html += "</optgroup>";

    select.innerHTML = html;
    if (prev) select.value = prev;
  }

  /* ------------ Update Day Hint in Serial Form ------------ */
  function updateDayHint() {
    var hint = $("dayHint");
    var dateInput = $("fDate");
    var targetSelect = $("fTarget");
    if (!hint || !dateInput || !targetSelect) return;

    var lang = I18N.lang;
    var val = dateInput.value;
    if (!val) {
      hint.textContent = "";
      hint.className = "mt-2 text-sm";
      return;
    }

    var parts = val.split("-");
    var dt = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    if (isNaN(dt.getTime())) {
      hint.textContent = "";
      return;
    }

    var dayKey = JS_DAY_TO_KEY[dt.getDay()];
    var dayLabels = window.DAY_LABELS || {};
    var dayName = dayLabels[dayKey] ? dayLabels[dayKey][lang] : dayKey;

    var target = targetSelect.value || "";
    if (target.indexOf("doc:") === 0) {
      var docId = target.slice(4);
      var doc = activeDoctors.find(function (d) { return String(d.id) === String(docId); });
      if (doc && !doctorVisitsOnDay(doc, dayKey)) {
        var visitDays = [];
        (doc.schedule || []).forEach(function (slot) {
          if (Array.isArray(slot.days) && slot.days.length) {
            slot.days.forEach(function (d) {
              var lbl = dayLabels[d] ? dayLabels[d][lang] : d;
              if (visitDays.indexOf(lbl) === -1) visitDays.push(lbl);
            });
          } else if (slot.rawDayLabel) {
            visitDays.push(slot.rawDayLabel);
          }
        });
        if (visitDays.length) {
          hint.className = "mt-2 text-xs sm:text-sm font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2";
          hint.textContent = I18N.t("form.warnDay", {
            doctor: doc.name[lang] || doc.name.bn || doc.name.en,
            days: visitDays.join(", ")
          });
          return;
        }
      }
    }

    hint.className = "mt-1.5 text-xs font-medium text-slate-500";
    hint.textContent = I18N.t("form.dayIs", { day: dayName });
  }

  /* ------------ Update Localized Numbers & Quick WA Links ------------ */
  function updateLocalizedStatsAndLinks() {
    var docsCount = activeDoctors.length;
    animateDoctorCountUp(docsCount);

    var statEm = $("statEm");
    var badge247 = $("badge247");
    var label247 = I18N.lang === "bn" ? "২৪/৭" : "24/7";
    if (statEm) statEm.textContent = label247;
    if (badge247) badge247.textContent = label247;

    var statUsg = $("statUsg");
    if (statUsg) statUsg.textContent = I18N.lang === "bn" ? "৪ডি" : "4D";

    document.querySelectorAll(".step-num[data-num]").forEach(function (el) {
      el.textContent = I18N.num(el.getAttribute("data-num"));
    });

    var yearEl = $("year");
    if (yearEl) yearEl.textContent = I18N.num(new Date().getFullYear());

    var quickUrl = "https://wa.me/" + WA_NUMBER + "?text=" + encodeURIComponent(I18N.t("wa.quick"));
    document.querySelectorAll("[data-wa-quick]").forEach(function (a) {
      a.setAttribute("href", quickUrl);
    });
  }

  /* ------------ Poster & Facility Photo Lightbox ------------ */
  function openImageLightbox(imgSrc, captionText) {
    var dlg = $("posterDialog");
    var img = $("posterImg");
    var title = $("posterTitle");
    var caption = $("posterCaption");
    if (!imgSrc || !dlg || !img) return;

    img.src = imgSrc;
    img.alt = captionText || "";
    if (title) title.textContent = captionText || "";
    if (caption) caption.textContent = captionText || "";

    if (typeof dlg.showModal === "function") {
      dlg.showModal();
    } else {
      window.open(imgSrc, "_blank", "noopener");
    }
  }

  function openPoster(docId) {
    var doc = activeDoctors.find(function (d) { return String(d.id) === String(docId); });
    if (!doc || !doc.poster) return;
    var name = doc.name[I18N.lang] || doc.name.bn || doc.name.en;
    openImageLightbox(doc.poster, name);
  }

  /* ------------ Serial Card Focus / Tab Switcher (Side-by-Side + Tab Compatible) ------------ */
  function switchSerialCardTab(tabName) {
    activeSerialTab = tabName === "lookup" ? "lookup" : "book";
    var isBook = activeSerialTab === "book";

    var bookTab = $("serialTabBook");
    var lookupTab = $("serialTabLookup");
    var bookForm = $("serialForm");
    var lookupPanel = $("serialLookupPanel");

    // Only toggle visibility when legacy tab switcher buttons exist; side-by-side panels stay visible
    if (bookTab && lookupTab) {
      var activeCls = "rounded-xl px-2.5 sm:px-4 py-3 text-sm sm:text-base font-bold transition-all bg-teal-50 text-teal-900 border-2 border-teal-500 shadow-sm cursor-pointer text-center inline-flex items-center justify-center gap-1.5 leading-snug";
      var idleCls = "rounded-xl px-2.5 sm:px-4 py-3 text-sm sm:text-base font-semibold transition-all bg-white text-slate-600 border-2 border-slate-200/80 hover:bg-teal-50/50 hover:text-teal-800 cursor-pointer text-center inline-flex items-center justify-center gap-1.5 leading-snug";

      bookTab.setAttribute("aria-selected", isBook ? "true" : "false");
      bookTab.className = isBook ? activeCls : idleCls;
      lookupTab.setAttribute("aria-selected", isBook ? "false" : "true");
      lookupTab.className = isBook ? idleCls : activeCls;

      if (bookForm) bookForm.classList.toggle("hidden", !isBook);
      if (lookupPanel) lookupPanel.classList.toggle("hidden", isBook);
    }

    if (!isBook) {
      var lookupPhone = $("lookupPhone");
      if (lookupPhone && !lookupPhone.value) {
        try {
          var saved = localStorage.getItem(LAST_PHONE_KEY);
          if (saved) lookupPhone.value = saved;
        } catch (e) { /* ignore storage errors */ }
      }
      if (lookupPanel && !(bookTab && lookupTab)) {
        lookupPanel.classList.add("ring-2", "ring-teal-500/40");
        setTimeout(function () {
          lookupPanel.classList.remove("ring-2", "ring-teal-500/40");
        }, 1600);
      }
    }
  }

  window.switchSerialCardTab = switchSerialCardTab;

  /* ------------ Select Target & Scroll to Serial Form ------------ */
  function selectSerialTarget(targetValue) {
    switchSerialCardTab("book");
    var select = $("fTarget");
    if (select) {
      select.value = targetValue;
      updateDayHint();
    }
    var section = $("serial");
    if (section) {
      section.scrollIntoView({ behavior: "smooth" });
    }
    setTimeout(function () {
      var nameInput = $("fName");
      if (nameInput) nameInput.focus({ preventScroll: true });
    }, 450);
  }

  /* ------------ Serial Form Validation, Supabase Insert & WhatsApp ------------ */
  function normalizeBdPhone(raw) {
    var ascii = I18N.toAscii(raw || "").replace(/[\s\-().]/g, "");
    if (ascii.indexOf("+880") === 0) ascii = "0" + ascii.slice(4);
    else if (ascii.indexOf("880") === 0) ascii = "0" + ascii.slice(3);
    return ascii;
  }

  function setFieldError(inputEl, errEl, hasError) {
    if (!inputEl || !errEl) return;
    if (hasError) {
      inputEl.classList.remove("is-invalid");
      void inputEl.offsetWidth;
      inputEl.classList.add("is-invalid");
      errEl.removeAttribute("hidden");
    } else {
      inputEl.classList.remove("is-invalid");
      errEl.setAttribute("hidden", "");
    }
  }

  function resolveBookingTarget(targetVal) {
    var specs = activeSpecialties;
    if (targetVal.indexOf("doc:") === 0) {
      var docId = targetVal.slice(4);
      var doc = activeDoctors.find(function (d) { return String(d.id) === String(docId); });
      if (doc) {
        var primarySpecKey = (doc.specialties && doc.specialties[0]) || "medicine";
        var deptEn = (doc.specialtyLabel && (doc.specialtyLabel.en || doc.specialtyLabel.bn))
          || (specs[primarySpecKey] ? (specs[primarySpecKey].en || specs[primarySpecKey].bn) : "Outpatient Consultation");
        return {
          doctor_name: doc.name.en || doc.name.bn,
          department: deptEn,
          labelFor: function (lang) {
            var spList = (doc.specialtyLabel && (doc.specialtyLabel[lang] || doc.specialtyLabel.bn || doc.specialtyLabel.en))
              || (doc.specialties || []).map(function (s) {
                return specs[s] ? (specs[s][lang] || specs[s].en || specs[s].bn) : s;
              }).join(", ");
            return (doc.name[lang] || doc.name.bn || doc.name.en) + (spList ? " — " + spList : "");
          }
        };
      }
    }

    var deptObj = DEPARTMENTS.find(function (d) { return d.id === targetVal; });
    if (deptObj) {
      return {
        doctor_name: deptObj.defaultDoc,
        department: deptObj.enName,
        labelFor: function () {
          return I18N.t(deptObj.key);
        }
      };
    }

    return {
      doctor_name: "Duty Doctor",
      department: targetVal,
      labelFor: function () { return targetVal; }
    };
  }

  function formatBookingDateDisplay(dateVal) {
    var parts = dateVal.split("-");
    var dt = new Date(+parts[0], +parts[1] - 1, +parts[2]);
    var dayKey = JS_DAY_TO_KEY[dt.getDay()];
    var dayName = (window.DAY_LABELS && window.DAY_LABELS[dayKey])
      ? window.DAY_LABELS[dayKey][I18N.lang]
      : "";
    return I18N.num(dateVal) + (dayName ? " (" + dayName + ")" : "");
  }

  function buildWhatsAppUrl(booking) {
    var targetText = booking.resolved.labelFor(I18N.lang);
    var dateDisplay = formatBookingDateDisplay(booking.dateVal);
    var lines = [
      I18N.t("wa.greet"),
      I18N.t("wa.intro"),
      "",
      "• " + I18N.t("wa.name") + ": " + booking.name,
      "• " + I18N.t("wa.phone") + ": " + booking.phone,
      "• " + I18N.t("wa.target") + ": " + targetText,
      "• " + I18N.t("wa.date") + ": " + dateDisplay,
      "",
      I18N.t("wa.end")
    ];
    return "https://wa.me/" + WA_NUMBER + "?text=" + encodeURIComponent(lines.join("\n"));
  }

  function validateAndExtractBooking() {
    var nameInput = $("fName");
    var phoneInput = $("fPhone");
    var targetSelect = $("fTarget");
    var dateInput = $("fDate");

    var name = (nameInput.value || "").trim();
    var phone = normalizeBdPhone(phoneInput.value);
    var targetVal = targetSelect.value || "";
    var dateVal = dateInput.value || "";

    var errName = name.length < 2;
    var errPhone = !/^01[3-9]\d{8}$/.test(phone);
    var errTarget = !targetVal;
    var errDate = !dateVal || dateVal < todayIso();

    setFieldError(nameInput, $("eName"), errName);
    setFieldError(phoneInput, $("ePhone"), errPhone);
    setFieldError(targetSelect, $("eTarget"), errTarget);
    setFieldError(dateInput, $("eDate"), errDate);

    if (errName || errPhone || errTarget || errDate) {
      var firstInvalid = [
        errName && nameInput,
        errPhone && phoneInput,
        errTarget && targetSelect,
        errDate && dateInput
      ].find(Boolean);
      if (firstInvalid) firstInvalid.focus();
      return null;
    }

    var resolved = resolveBookingTarget(targetVal);
    return {
      name: name,
      phone: phone,
      targetVal: targetVal,
      dateVal: dateVal,
      doctor_name: resolved.doctor_name,
      department: resolved.department,
      resolved: resolved
    };
  }

  function renderFormStatus() {
    var statusEl = $("formStatus");
    if (!statusEl) return;
    if (!lastFormResult) {
      statusEl.innerHTML = "";
      statusEl.className = "hidden";
      return;
    }

    var booking = lastFormResult.booking;
    var waUrl = buildWhatsAppUrl(booking);
    var summaryText = I18N.t("form.successSummary", {
      target: booking.resolved.labelFor(I18N.lang),
      date: formatBookingDateDisplay(booking.dateVal)
    });

    if (lastFormResult.type === "success" || lastFormResult.type === "duplicate") {
      var isDup = lastFormResult.type === "duplicate";
      var serialBadgeHtml = booking.serial_code
        ? '<span class="inline-block rounded-lg bg-brand-700 text-white text-xs font-extrabold px-2.5 py-0.5 mr-2">' + escapeHtml(booking.serial_code) + "</span>"
        : "";
      statusEl.className = isDup
        ? "status-pop-in rounded-2xl border border-brand-200 bg-brand-50/90 p-4 text-brand-950 shadow-sm"
        : "status-pop-in rounded-2xl border border-emerald-200 bg-emerald-50/90 p-4 text-emerald-950 shadow-sm";
      var iconWrapCls = isDup
        ? "w-8 h-8 rounded-full bg-brand-600 text-white grid place-items-center shrink-0 mt-0.5"
        : "w-8 h-8 rounded-full bg-emerald-600 text-white grid place-items-center shrink-0 mt-0.5";
      var iconId = isDup ? "#i-info" : "#i-check";
      var titleText = isDup ? I18N.t("form.duplicateTitle") : I18N.t("form.successTitle");
      var bodyText = isDup
        ? I18N.t("form.duplicateBody", { name: booking.name, serial: booking.serial_code || "SL-01" })
        : I18N.t("form.successBody", { name: booking.name });
      var titleCls = isDup ? "font-bold text-brand-900 text-base" : "font-bold text-emerald-900 text-base";
      var bodyCls = isDup ? "mt-1 text-sm text-brand-800 leading-relaxed" : "mt-1 text-sm text-emerald-800 leading-relaxed";
      var chipCls = isDup
        ? "mt-2 inline-block text-xs font-semibold bg-white/80 border border-brand-200 text-brand-900 rounded-lg px-2.5 py-1"
        : "mt-2 inline-block text-xs font-semibold bg-white/80 border border-emerald-200 text-emerald-900 rounded-lg px-2.5 py-1";

      statusEl.innerHTML =
        '<div class="flex items-start gap-3">' +
          '<span class="' + iconWrapCls + '">' +
            '<svg class="icon w-4 h-4"><use href="' + iconId + '"/></svg>' +
          "</span>" +
          '<div class="min-w-0 flex-1">' +
            '<p class="' + titleCls + '">' + serialBadgeHtml + escapeHtml(titleText) + "</p>" +
            '<p class="' + bodyCls + '">' +
              escapeHtml(bodyText) +
            "</p>" +
            '<p class="' + chipCls + '">' +
              escapeHtml(summaryText) +
            "</p>" +
            '<div class="mt-3.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">' +
              (booking.serial_code
                ? '<button type="button" data-ripple data-open-slip class="btn btn-brand btn-shimmer justify-center text-sm py-2.5 transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.97]">' +
                    '<svg class="icon w-4 h-4 shrink-0"><use href="#i-ticket"/></svg>' +
                    "<span>" + escapeHtml(I18N.t("form.viewSlip")) + "</span>" +
                  "</button>"
                : "") +
              (booking.status !== "Confirmed" && booking.status !== "Completed"
                ? '<a href="' + escapeHtml(buildSerialSlipWhatsAppUrl(booking)) + '" target="_blank" rel="noopener" class="btn btn-wa justify-center text-sm py-2.5 flex-1">' +
                    '<svg class="icon w-4 h-4 shrink-0"><use href="#i-wa"/></svg>' +
                    "<span>WhatsApp-এ স্লিপ পাঠান</span>" +
                  "</a>"
                : "") +
              '<button type="button" data-reset-serial class="btn btn-outline justify-center text-xs sm:text-sm py-2.5">' +
                escapeHtml(I18N.t("form.bookAnother")) +
              "</button>" +
            "</div>" +
          "</div>" +
        "</div>";
    } else {
      statusEl.className = "rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 shadow-sm";
      statusEl.innerHTML =
        '<div class="flex items-start gap-3">' +
          '<span class="w-8 h-8 rounded-full bg-amber-500 text-white grid place-items-center shrink-0 mt-0.5">' +
            '<svg class="icon w-4 h-4"><use href="#i-info"/></svg>' +
          "</span>" +
          '<div class="min-w-0 flex-1">' +
            '<p class="font-bold text-amber-900 text-base">' + escapeHtml(I18N.t("form.dbErrorTitle")) + "</p>" +
            '<p class="mt-1 text-sm text-amber-800 leading-relaxed">' +
              escapeHtml(I18N.t("form.dbErrorBody", { reason: lastFormResult.reason || "Network error" })) +
            "</p>" +
            '<div class="mt-3 flex flex-wrap gap-2">' +
              '<a href="' + escapeHtml(waUrl) + '" target="_blank" rel="noopener" class="btn btn-wa justify-center text-sm py-2.5 flex-1">' +
                '<svg class="icon w-4 h-4"><use href="#i-wa"/></svg>' +
                "<span>" + escapeHtml(I18N.t("form.waDirect")) + "</span>" +
              "</a>" +
            "</div>" +
          "</div>" +
        "</div>";
    }
  }

  function setSubmittingState(busy) {
    isSubmitting = busy;
    var submitBtn = $("serialSubmitBtn");
    var submitText = $("serialSubmitText");
    var waBtn = $("serialWaBtn");
    if (submitBtn) submitBtn.disabled = busy;
    if (waBtn) waBtn.disabled = busy;
    if (submitText) {
      submitText.textContent = busy ? I18N.t("form.submitSaving") : I18N.t("form.submit");
    }
  }

  function extractSerialNo(rpcData) {
    if (typeof rpcData === "number" && !isNaN(rpcData)) return rpcData;
    if (typeof rpcData === "string" && /^\d+$/.test(rpcData.trim())) return parseInt(rpcData.trim(), 10);
    if (Array.isArray(rpcData) && rpcData.length) {
      var first = rpcData[0];
      if (typeof first === "number") return first;
      if (first && first.serial_no != null) return parseInt(first.serial_no, 10);
      if (first && first.create_public_booking != null) return parseInt(first.create_public_booking, 10);
    }
    if (rpcData && typeof rpcData === "object") {
      if (rpcData.serial_no != null) return parseInt(rpcData.serial_no, 10);
      if (rpcData.create_public_booking != null) return parseInt(rpcData.create_public_booking, 10);
    }
    return null;
  }

  function buildSerialSlipWhatsAppUrl(booking) {
    var serialLine = booking.serial_code ? "• সিরিয়াল নম্বর: " + booking.serial_code : "";
    var doctorDisplay = booking.resolved ? booking.resolved.labelFor("bn") : booking.doctor_name;
    var lines = [
      "আসসালামু আলাইকুম, ডেলটা মেডিকেল সেন্টার এন্ড মা ও শিশু হাসপাতাল (শিবগঞ্জ)।",
      "ডিজিটাল সিরিয়াল স্লিপ:",
      ""
    ];
    if (serialLine) lines.push(serialLine);
    lines.push("• রোগীর নাম: " + booking.name);
    lines.push("• মোবাইল: " + booking.phone);
    lines.push("• ডাক্তার: " + (booking.doctor_name || doctorDisplay));
    lines.push("• বিভাগ: " + (booking.department || ""));
    lines.push("• তারিখ: " + booking.dateVal);
    lines.push("");
    lines.push("অনুগ্রহ করে সিরিয়ালটি নিশ্চিত করুন। ধন্যবাদ।");
    return "https://wa.me/" + WA_NUMBER + "?text=" + encodeURIComponent(lines.join("\n"));
  }

  function openSerialSlipModal(booking) {
    var dlg = $("serialSlipModal");
    if (!dlg || !booking) return;

    var serialCode = booking.serial_code || formatSerialCode(booking.serial_no) || "SL-01";
    var badgeEl = $("slipSerialBadge");
    if (badgeEl) badgeEl.textContent = serialCode;
    if ($("slipPatientName")) $("slipPatientName").textContent = booking.name || "—";
    if ($("slipPatientPhone")) $("slipPatientPhone").textContent = booking.phone || "—";
    if ($("slipDoctorName")) $("slipDoctorName").textContent = booking.doctor_name || "—";
    if ($("slipDepartment")) $("slipDepartment").textContent = booking.department || "—";
    if ($("slipDate")) $("slipDate").textContent = formatBookingDateDisplay(booking.dateVal);

    var statusKey = String(booking.status || "Pending");
    var isConfirmedOrDone = statusKey === "Confirmed" || statusKey === "Completed";

    var statusWrap = $("slipStatusWrap");
    var statusBadge = $("slipStatusBadge");
    if (statusWrap && statusBadge) {
      var slipStatusClasses = {
        Confirmed: "bg-emerald-600 border-emerald-600 text-white",
        Completed: "bg-sky-600 border-sky-600 text-white",
        Pending: "bg-amber-50 border-amber-200 text-amber-800"
      };
      var slipStatusKey = "slip.status." + (slipStatusClasses[statusKey] ? statusKey : "Pending");
      statusBadge.className =
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold " +
        (slipStatusClasses[statusKey] || slipStatusClasses.Pending);
      statusBadge.textContent = I18N.t(slipStatusKey);
      statusWrap.classList.remove("hidden");
    }

    var waBtn = $("slipWaBtn");
    if (waBtn) {
      if (isConfirmedOrDone) {
        waBtn.classList.add("hidden");
        waBtn.style.display = "none";
      } else {
        waBtn.classList.remove("hidden");
        waBtn.style.display = "";
        waBtn.setAttribute("href", buildSerialSlipWhatsAppUrl(booking));
      }
    }

    if (typeof dlg.showModal === "function") {
      if (!dlg.open) dlg.showModal();
    }
  }

  function closeSerialSlipModal() {
    var dlg = $("serialSlipModal");
    if (dlg && dlg.open) dlg.close();
  }

  function printSerialSlip() {
    document.body.classList.add("printing-slip");
    var cleanup = function () {
      document.body.classList.remove("printing-slip");
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 1500);
  }

  window.openSerialSlipModal = openSerialSlipModal;
  window.closeSerialSlipModal = closeSerialSlipModal;
  window.printSerialSlip = printSerialSlip;

  function extractBookingRpcResult(rpcData) {
    var serialNo = extractSerialNo(rpcData);
    var isDuplicate = false;
    var status = "Pending";
    var obj = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (obj && typeof obj === "object") {
      if (obj.is_duplicate === true) isDuplicate = true;
      if (typeof obj.status === "string" && obj.status) status = obj.status;
    }
    return {
      serial_no: serialNo,
      is_duplicate: isDuplicate,
      status: status
    };
  }

  function rememberLastPhone(phone) {
    if (!phone) return;
    try {
      localStorage.setItem(LAST_PHONE_KEY, phone);
    } catch (e) { /* ignore storage errors */ }
  }

  function insertAppointmentToSupabase(booking) {
    if (!window.supabaseClient) {
      return Promise.resolve({ error: { message: "Supabase client unavailable" } });
    }
    return window.supabaseClient.rpc("create_public_booking", {
      p_patient_name: booking.name,
      p_patient_phone: booking.phone,
      p_doctor_name: booking.doctor_name,
      p_department: booking.department,
      p_appointment_date: booking.dateVal
    });
  }

  function handleSerialSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    var booking = validateAndExtractBooking();
    if (!booking) return;

    setSubmittingState(true);
    insertAppointmentToSupabase(booking)
      .then(function (res) {
        if (res && res.error) {
          lastFormResult = {
            type: "error",
            booking: booking,
            reason: res.error.message || "Database error"
          };
        } else {
          var parsed = extractBookingRpcResult(res ? res.data : null);
          booking.serial_no = parsed.serial_no;
          booking.serial_code = formatSerialCode(parsed.serial_no) || "SL-01";
          booking.status = parsed.status;
          rememberLastPhone(booking.phone);
          lastFormResult = {
            type: parsed.is_duplicate ? "duplicate" : "success",
            booking: booking
          };
          var nameInput = $("fName");
          var phoneInput = $("fPhone");
          if (nameInput) nameInput.value = "";
          if (phoneInput) phoneInput.value = "";
          openSerialSlipModal(booking);
          triggerCelebrationSparkles();
        }
        renderFormStatus();
      })
      .catch(function (err) {
        lastFormResult = {
          type: "error",
          booking: booking,
          reason: (err && err.message) || "Connection failed"
        };
        renderFormStatus();
      })
      .finally(function () {
        setSubmittingState(false);
      });
  }

  function handleDirectWhatsApp() {
    if (isSubmitting) return;
    var booking = validateAndExtractBooking();
    if (!booking) return;

    // Open WhatsApp synchronously in click gesture to avoid mobile popup blockers
    var waUrl = buildWhatsAppUrl(booking);
    window.open(waUrl, "_blank", "noopener");

    // Also log the serial in Supabase via RPC so reception sees it in admin.html
    setSubmittingState(true);
    insertAppointmentToSupabase(booking)
      .then(function (res) {
        if (!res || !res.error) {
          var parsed = extractBookingRpcResult(res ? res.data : null);
          booking.serial_no = parsed.serial_no;
          booking.serial_code = formatSerialCode(parsed.serial_no) || "SL-01";
          booking.status = parsed.status;
          rememberLastPhone(booking.phone);
          lastFormResult = {
            type: parsed.is_duplicate ? "duplicate" : "success",
            booking: booking
          };
          var nameInput = $("fName");
          var phoneInput = $("fPhone");
          if (nameInput) nameInput.value = "";
          if (phoneInput) phoneInput.value = "";
          renderFormStatus();
        }
      })
      .catch(function () { /* WhatsApp already opened */ })
      .finally(function () {
        setSubmittingState(false);
      });
  }

  /* ------------ Patient "Check My Serial" Lookup ------------ */
  function setLookupBusy(busy) {
    isLookingUp = busy;
    var btn = $("lookupSubmitBtn");
    var txt = $("lookupSubmitText");
    if (btn) btn.disabled = busy;
    if (txt) txt.textContent = busy ? I18N.t("lookup.searching") : I18N.t("lookup.submit");
  }

  function findLiveDoctorForLookupRow(row) {
    var docNameLower = String(row.doctor_name || "").trim().toLowerCase();
    var docNameBn = String(row.doctor_name_bn || "").trim();
    return activeDoctors.find(function (d) {
      var en = String((d.name && d.name.en) || "").trim().toLowerCase();
      var bn = String((d.name && d.name.bn) || "").trim();
      return (
        (docNameLower && en && en === docNameLower) ||
        (docNameLower && bn && bn.toLowerCase() === docNameLower) ||
        (docNameBn && bn && bn === docNameBn)
      );
    }) || null;
  }

  function renderLookupResults() {
    var container = $("serialLookupResults");
    if (!container) return;

    if (!lastLookupState) {
      container.innerHTML = "";
      return;
    }

    if (lastLookupState.type === "error") {
      container.innerHTML =
        '<div class="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950">' +
          '<p class="font-bold text-amber-900 text-sm">' + escapeHtml(I18N.t("lookup.errorTitle")) + "</p>" +
          '<p class="mt-1 text-xs sm:text-sm text-amber-800 leading-relaxed">' +
            escapeHtml(I18N.t("lookup.errorBody", { reason: lastLookupState.reason || "Network error" })) +
          "</p>" +
        "</div>";
      return;
    }

    var rows = lastLookupState.rows || [];
    if (!rows.length) {
      container.innerHTML =
        '<div class="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center">' +
          '<p class="font-bold text-slate-800 text-sm sm:text-base">' + escapeHtml(I18N.t("lookup.emptyTitle")) + "</p>" +
          '<p class="mt-1 text-xs sm:text-sm text-slate-500 leading-relaxed">' + escapeHtml(I18N.t("lookup.emptyBody")) + "</p>" +
          '<button type="button" data-lookup-book-new class="mt-3.5 btn btn-brand text-xs sm:text-sm py-2 px-4 justify-center">' +
            escapeHtml(I18N.t("lookup.bookNow")) +
          "</button>" +
        "</div>";
      return;
    }

    var lang = I18N.lang;
    var today = todayLocalIso();

    var statusStyles = {
      Pending: "bg-amber-50 border-amber-200 text-amber-800",
      Confirmed: "bg-emerald-50 border-emerald-200 text-emerald-800",
      Completed: "bg-sky-50 border-sky-200 text-sky-800",
      Cancelled: "bg-rose-50 border-rose-200 text-rose-800"
    };

    container.innerHTML = rows.map(function (row, idx) {
      var slCode = formatSerialCode(row.serial_no);
      var statusKey = row.status || "Pending";
      var statusBadgeCls = statusStyles[statusKey] || statusStyles.Pending;
      var statusLabel = I18N.t("lookup.status." + statusKey);

      var liveDoc = findLiveDoctorForLookupRow(row);
      var displayDoctor = lang === "bn"
        ? (row.doctor_name_bn || (liveDoc && liveDoc.name && liveDoc.name.bn) || row.doctor_name)
        : (row.doctor_name || (liveDoc && liveDoc.name && liveDoc.name.en) || row.doctor_name_bn);
      var roomNo = row.room_no || (liveDoc && liveDoc.room_no) || "";

      // Merge freshest live queue numbers from Realtime activeDoctors when available
      var curSerial = liveDoc ? Number(liveDoc.current_serial || 0) : Number(row.current_serial || 0);
      var queueDate = liveDoc
        ? String(liveDoc.queue_updated_date || "").slice(0, 10)
        : String(row.queue_updated_date || "").slice(0, 10);
      var isRunningToday = queueDate === today && curSerial > 0;
      var apptDate = String(row.appointment_date || "").slice(0, 10);

      var queueBannerHtml = "";
      if (statusKey === "Pending" || statusKey === "Confirmed") {
        if (apptDate === today) {
          if (isRunningToday && row.serial_no) {
            var mySerialNum = Number(row.serial_no);
            var lookupPopCls = liveDoc && poppingQueueDocIds[String(liveDoc.id)] ? " serial-pop" : "";
            if (mySerialNum > curSerial) {
              var ahead = mySerialNum - curSerial;
              queueBannerHtml =
                '<div class="mt-3 rounded-xl bg-emerald-50/90 border border-emerald-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">' +
                  '<span class="inline-flex items-center gap-1.5 font-bold text-emerald-800' + lookupPopCls + '">' +
                    '<span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>' +
                    "<span>" + escapeHtml(I18N.t("lookup.nowServing", { serial: formatSerialCode(curSerial) })) + "</span>" +
                  "</span>" +
                  '<span class="font-extrabold text-brand-800">' +
                    escapeHtml(I18N.t("lookup.ahead", { n: I18N.num(ahead) })) +
                  "</span>" +
                "</div>";
            } else if (mySerialNum === curSerial) {
              queueBannerHtml =
                '<div class="mt-3 rounded-xl bg-emerald-600 text-white px-3 py-2 flex items-center gap-2 text-xs font-extrabold shadow-sm' + lookupPopCls + '">' +
                  '<span class="relative flex h-2 w-2 shrink-0" aria-hidden="true">' +
                    '<span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>' +
                    '<span class="relative inline-flex rounded-full h-2 w-2 bg-white"></span>' +
                  "</span>" +
                  "<span>" + escapeHtml(I18N.t("lookup.yourTurn")) + "</span>" +
                "</div>";
            } else {
              queueBannerHtml =
                '<div class="mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-900">' +
                  escapeHtml(I18N.t("lookup.passed")) +
                "</div>";
            }
          } else {
            queueBannerHtml =
              '<div class="mt-3 rounded-xl bg-slate-50 border border-slate-200/90 px-3 py-2 text-xs font-medium text-slate-600">' +
                escapeHtml(I18N.t("lookup.notStarted")) +
              "</div>";
          }
        } else if (apptDate > today) {
          queueBannerHtml =
            '<div class="mt-3 rounded-xl bg-slate-50 border border-slate-200/90 px-3 py-2 text-xs font-medium text-slate-500">' +
              escapeHtml(I18N.t("lookup.upcoming")) +
            "</div>";
        }
      }

      var canSelfCancel =
        (statusKey === "Pending" || statusKey === "Confirmed") &&
        apptDate &&
        apptDate >= today &&
        Number(row.serial_no) > 0;

      var cancelNoticeHtml = row._selfCancelled
        ? '<div class="mt-3 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700">' +
            escapeHtml(I18N.t("lookup.cancelSuccess", { serial: slCode || "SL-01" })) +
          "</div>"
        : "";

      return (
        '<article style="animation-delay:' + (Math.min(idx, 5) * 65) + 'ms" class="status-pop-in rounded-2xl border border-slate-200 hover:-translate-y-0.5 hover:shadow-md bg-white p-4 shadow-sm transition-transform duration-200">' +
          '<div class="flex items-start justify-between gap-2.5">' +
            '<div class="min-w-0 flex-1">' +
              '<div class="flex flex-wrap items-center gap-1.5">' +
                (slCode
                  ? '<span class="inline-flex items-center rounded-lg bg-brand-700 text-white text-xs font-extrabold px-2.5 py-0.5 tracking-wide">' +
                      escapeHtml(slCode) +
                    "</span>"
                  : "") +
                '<span class="inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ' + statusBadgeCls + '">' +
                  escapeHtml(statusLabel) +
                "</span>" +
              "</div>" +
              '<h3 class="mt-2 font-bold text-slate-900 text-sm sm:text-base leading-snug">' +
                escapeHtml(displayDoctor) +
              "</h3>" +
              '<p class="text-xs text-slate-500 mt-0.5">' +
                escapeHtml(row.department || "") + (roomNo ? " · " + escapeHtml(roomNo) : "") +
              "</p>" +
            "</div>" +
          "</div>" +

          '<div class="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-slate-600">' +
            '<span><strong class="text-slate-800">' + escapeHtml(I18N.t("wa.name")) + ":</strong> " + escapeHtml(row.patient_name || "—") + "</span>" +
            '<span><strong class="text-slate-800">' + escapeHtml(I18N.t("wa.date")) + ":</strong> " + escapeHtml(apptDate ? formatBookingDateDisplay(apptDate) : "—") + "</span>" +
          "</div>" +

          queueBannerHtml +
          cancelNoticeHtml +

          (statusKey !== "Cancelled"
            ? '<div class="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">' +
                (canSelfCancel
                  ? '<button type="button" data-lookup-cancel-idx="' + idx + '" class="inline-flex items-center gap-1 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 font-semibold text-xs px-3 py-2 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed">' +
                      "<span>" + escapeHtml(I18N.t("lookup.cancelBtn")) + "</span>" +
                    "</button>"
                  : "<span></span>") +
                '<button type="button" data-ripple data-lookup-slip-idx="' + idx + '" class="btn-shimmer inline-flex items-center gap-1.5 rounded-xl bg-brand-50 hover:bg-brand-100 border border-brand-200 text-brand-800 font-bold text-xs px-3 py-2 transition-all duration-150 hover:-translate-y-0.5 active:scale-[0.97] cursor-pointer">' +
                  '<svg class="icon w-3.5 h-3.5 shrink-0"><use href="#i-ticket"/></svg>' +
                  "<span>" + escapeHtml(I18N.t("lookup.viewSlip")) + "</span>" +
                "</button>" +
              "</div>"
            : "") +
        "</article>"
      );
    }).join("");
  }

  function handleCancelPatientSerial(rowIdx, triggerBtn) {
    if (!window.supabaseClient || !lastLookupState || !Array.isArray(lastLookupState.rows)) return;
    var row = lastLookupState.rows[rowIdx];
    if (!row) return;

    var lang = I18N.lang;
    var slCode = formatSerialCode(row.serial_no) || "SL-01";
    var displayDoctor = lang === "bn"
      ? (row.doctor_name_bn || row.doctor_name || "")
      : (row.doctor_name || row.doctor_name_bn || "");
    var apptDate = String(row.appointment_date || "").slice(0, 10);
    var dateDisplay = apptDate ? formatBookingDateDisplay(apptDate) : "";

    var confirmed = window.confirm(
      I18N.t("lookup.cancelConfirm", {
        doctor: displayDoctor,
        serial: slCode,
        date: dateDisplay
      })
    );
    if (!confirmed) return;

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = I18N.t("lookup.cancelling");
    }

    var phoneToUse = normalizeBdPhone(row.patient_phone || lastLookupState.phone || "");

    window.supabaseClient
      .rpc("cancel_patient_serial", {
        p_patient_phone: phoneToUse,
        p_doctor_name: row.doctor_name || row.doctor_name_bn || "",
        p_appointment_date: apptDate,
        p_serial_no: Number(row.serial_no)
      })
      .then(function (res) {
        if (res && res.error) {
          window.alert(I18N.t("lookup.cancelError", { reason: res.error.message || "Error" }));
          if (triggerBtn) {
            triggerBtn.disabled = false;
            triggerBtn.textContent = I18N.t("lookup.cancelBtn");
          }
          return;
        }
        row.status = "Cancelled";
        row._selfCancelled = true;
        renderLookupResults();
      })
      .catch(function (err) {
        window.alert(I18N.t("lookup.cancelError", { reason: (err && err.message) || "Network error" }));
        if (triggerBtn) {
          triggerBtn.disabled = false;
          triggerBtn.textContent = I18N.t("lookup.cancelBtn");
        }
      });
  }

  function handleSerialLookup(e) {
    e.preventDefault();
    if (isLookingUp) return;

    var phoneInput = $("lookupPhone");
    var errEl = $("eLookupPhone");
    var dateInput = $("lookupDate");
    var phone = normalizeBdPhone(phoneInput ? phoneInput.value : "");
    var errPhone = !/^01[3-9]\d{8}$/.test(phone);

    setFieldError(phoneInput, errEl, errPhone);
    if (errPhone) {
      if (phoneInput) phoneInput.focus();
      return;
    }

    if (!window.supabaseClient) {
      lastLookupState = { type: "error", reason: "Supabase client unavailable", rows: [] };
      renderLookupResults();
      return;
    }

    rememberLastPhone(phone);
    var dateVal = dateInput && dateInput.value ? dateInput.value : null;

    setLookupBusy(true);
    window.supabaseClient
      .rpc("lookup_patient_serials", {
        p_patient_phone: phone,
        p_appointment_date: dateVal
      })
      .then(function (res) {
        if (res && res.error) {
          lastLookupState = {
            type: "error",
            reason: res.error.message || "Database error",
            rows: []
          };
        } else {
          var fetchedRows = Array.isArray(res && res.data) ? res.data : [];
          // Sync fresh queue numbers returned by RPC into activeDoctors so UI matches DB immediately
          var queueUpdated = false;
          var todayStr = todayLocalIso();
          fetchedRows.forEach(function (row) {
            var liveDoc = findLiveDoctorForLookupRow(row);
            if (!liveDoc) return;
            var nextSerial = row.current_serial != null ? Number(row.current_serial) : 0;
            var nextDate = row.queue_updated_date ? String(row.queue_updated_date).slice(0, 10) : "";
            if (liveDoc.current_serial !== nextSerial || liveDoc.queue_updated_date !== nextDate) {
              if (nextDate === todayStr && nextSerial > 0 && nextSerial !== Number(liveDoc.current_serial || 0)) {
                markQueueDocPopping(liveDoc.id);
              }
              liveDoc.current_serial = nextSerial;
              liveDoc.queue_updated_date = nextDate;
              queueUpdated = true;
            }
          });
          if (queueUpdated) {
            renderLiveQueueTicker();
            renderDoctors({ skipReveal: true });
          }
          lastLookupState = {
            type: "results",
            phone: phone,
            rows: fetchedRows
          };
          schedulePublicQueuePoll();
        }
        renderLookupResults();
      })
      .catch(function (err) {
        lastLookupState = {
          type: "error",
          reason: (err && err.message) || "Connection failed",
          rows: []
        };
        renderLookupResults();
      })
      .finally(function () {
        setLookupBusy(false);
      });
  }

  /* ------------ Facility Photo Gallery Auto-Sliding Carousel ------------ */
  function initFacilityGalleryCarousel() {
    var wrap = $("galleryCarouselWrap");
    var track = $("galleryTrack");
    var prevBtn = $("galleryPrevBtn");
    var nextBtn = $("galleryNextBtn");
    var dotsWrap = $("galleryDots");
    var lightboxDlg = $("posterDialog");
    if (!track || !track.children || !track.children.length) return;

    var slides = Array.prototype.slice.call(track.children);
    var AUTO_MS = 3500;
    var TOUCH_RESUME_MS = 4000;
    var autoTimer = null;
    var touchResumeTimer = null;
    var scrollRaf = null;
    var isHovered = false;
    var isTouchPaused = false;
    var activeStopIndex = 0;

    function getStopOffsets() {
      var baseLeft = slides[0].offsetLeft;
      var maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      var stops = [];
      for (var i = 0; i < slides.length; i++) {
        var left = Math.min(maxScroll, Math.max(0, slides[i].offsetLeft - baseLeft));
        if (!stops.length || left - stops[stops.length - 1] > 8) {
          stops.push(left);
        }
      }
      return stops.length ? stops : [0];
    }

    function findClosestStopIndex(stops) {
      var cur = track.scrollLeft;
      var bestIdx = 0;
      var bestDist = Infinity;
      for (var i = 0; i < stops.length; i++) {
        var d = Math.abs(stops[i] - cur);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    function renderDots() {
      if (!dotsWrap) return;
      var stops = getStopOffsets();
      activeStopIndex = Math.min(activeStopIndex, stops.length - 1);
      var html = "";
      for (var i = 0; i < stops.length; i++) {
        var isActive = i === activeStopIndex;
        html +=
          '<button type="button" role="tab" data-gallery-dot="' + i + '" ' +
                  'aria-selected="' + (isActive ? "true" : "false") + '" ' +
                  'aria-label="Slide ' + (i + 1) + '" ' +
                  'class="h-2.5 rounded-full transition-all duration-300 cursor-pointer ' +
                  (isActive ? "w-6 bg-teal-700" : "w-2.5 bg-slate-300 hover:bg-slate-400") + '"></button>';
      }
      dotsWrap.innerHTML = html;
    }

    function updateDotStates() {
      if (!dotsWrap) return;
      var stops = getStopOffsets();
      var buttons = dotsWrap.querySelectorAll("[data-gallery-dot]");
      if (buttons.length !== stops.length) {
        renderDots();
        return;
      }
      for (var i = 0; i < buttons.length; i++) {
        var isActive = i === activeStopIndex;
        buttons[i].setAttribute("aria-selected", isActive ? "true" : "false");
        buttons[i].className =
          "h-2.5 rounded-full transition-all duration-300 cursor-pointer " +
          (isActive ? "w-6 bg-teal-700" : "w-2.5 bg-slate-300 hover:bg-slate-400");
      }
    }

    function scrollToStop(idx) {
      var stops = getStopOffsets();
      var total = stops.length;
      if (!total) return;
      var targetIdx = ((idx % total) + total) % total;
      activeStopIndex = targetIdx;
      track.scrollTo({
        left: stops[targetIdx],
        behavior: prefersReducedMotion() ? "auto" : "smooth"
      });
      updateDotStates();
    }

    function isLightboxOpen() {
      return !!(lightboxDlg && lightboxDlg.open);
    }

    function canAutoPlay() {
      return !prefersReducedMotion() && !document.hidden && !isHovered && !isTouchPaused && !isLightboxOpen();
    }

    function stopAutoSlide() {
      if (autoTimer) {
        clearInterval(autoTimer);
        autoTimer = null;
      }
    }

    function startAutoSlide() {
      stopAutoSlide();
      if (!canAutoPlay()) return;
      autoTimer = setInterval(function () {
        if (!canAutoPlay()) {
          stopAutoSlide();
          return;
        }
        var stops = getStopOffsets();
        var curIdx = findClosestStopIndex(stops);
        var nextIdx = curIdx >= stops.length - 1 ? 0 : curIdx + 1;
        scrollToStop(nextIdx);
      }, AUTO_MS);
    }

    function restartAutoSlide() {
      stopAutoSlide();
      startAutoSlide();
    }

    if (prevBtn) {
      prevBtn.addEventListener("click", function () {
        var stops = getStopOffsets();
        var curIdx = findClosestStopIndex(stops);
        scrollToStop(curIdx <= 0 ? stops.length - 1 : curIdx - 1);
        restartAutoSlide();
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener("click", function () {
        var stops = getStopOffsets();
        var curIdx = findClosestStopIndex(stops);
        scrollToStop(curIdx >= stops.length - 1 ? 0 : curIdx + 1);
        restartAutoSlide();
      });
    }

    if (dotsWrap) {
      dotsWrap.addEventListener("click", function (e) {
        var dot = e.target.closest("[data-gallery-dot]");
        if (!dot) return;
        var idx = parseInt(dot.getAttribute("data-gallery-dot"), 10);
        if (!isNaN(idx)) {
          scrollToStop(idx);
          restartAutoSlide();
        }
      });
    }

    track.addEventListener("scroll", function () {
      if (scrollRaf) return;
      scrollRaf = window.requestAnimationFrame(function () {
        scrollRaf = null;
        var stops = getStopOffsets();
        var nextActive = findClosestStopIndex(stops);
        if (nextActive !== activeStopIndex) {
          activeStopIndex = nextActive;
          updateDotStates();
        }
      });
    }, { passive: true });

    // Pause on hover over carousel or navigation buttons
    var hoverTargets = [wrap, prevBtn, nextBtn];
    hoverTargets.forEach(function (el) {
      if (!el) return;
      el.addEventListener("mouseenter", function () {
        isHovered = true;
        stopAutoSlide();
      });
      el.addEventListener("mouseleave", function () {
        isHovered = false;
        startAutoSlide();
      });
    });

    // Pause on touch/swipe and resume after 4 seconds
    track.addEventListener("touchstart", function () {
      isTouchPaused = true;
      stopAutoSlide();
      if (touchResumeTimer) {
        clearTimeout(touchResumeTimer);
        touchResumeTimer = null;
      }
    }, { passive: true });

    function scheduleTouchResume() {
      if (touchResumeTimer) clearTimeout(touchResumeTimer);
      touchResumeTimer = setTimeout(function () {
        touchResumeTimer = null;
        isTouchPaused = false;
        startAutoSlide();
      }, TOUCH_RESUME_MS);
    }
    track.addEventListener("touchend", scheduleTouchResume, { passive: true });
    track.addEventListener("touchcancel", scheduleTouchResume, { passive: true });

    // Pause when lightbox opens, resume when it closes
    if (lightboxDlg) {
      lightboxDlg.addEventListener("close", function () {
        startAutoSlide();
      });
    }
    track.addEventListener("click", function (e) {
      if (e.target && e.target.closest && e.target.closest("[data-gallery-src]")) {
        stopAutoSlide();
      }
    });

    // Pause when tab is hidden, resume when visible
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stopAutoSlide();
      else startAutoSlide();
    });

    // Re-sync pagination dots on resize
    var resizeTimer = null;
    window.addEventListener("resize", function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var stops = getStopOffsets();
        activeStopIndex = findClosestStopIndex(stops);
        renderDots();
      }, 120);
    }, { passive: true });

    // Respect live OS reduced-motion setting changes
    if (reducedMotionQuery && typeof reducedMotionQuery.addEventListener === "function") {
      reducedMotionQuery.addEventListener("change", function () {
        if (prefersReducedMotion()) stopAutoSlide();
        else startAutoSlide();
      });
    }

    renderDots();
    startAutoSlide();
  }

  /* ------------ Boot & Event Wiring ------------ */
  function init() {
    // Initialize date picker to today
    var dateInput = $("fDate");
    if (dateInput) {
      var today = todayIso();
      dateInput.min = today;
      if (!dateInput.value) dateInput.value = today;
    }

    // Language toggle buttons
    document.querySelectorAll("[data-lang-btn]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        I18N.set(btn.getAttribute("data-lang-btn"));
      });
    });

    // Re-render dynamic views whenever language changes
    var hasInitialLangRender = false;
    document.addEventListener("langchange", function () {
      var skipReveal = hasInitialLangRender;
      hasInitialLangRender = true;
      updateLocalizedStatsAndLinks();
      renderSpecialtyControls();
      renderDayChips();
      renderLiveQueueTicker();
      renderDoctors({ skipReveal: skipReveal });
      renderFormTargetOptions();
      updateDayHint();
      renderFormStatus();
      renderLookupResults();
      if (isSubmitting) {
        var submitText = $("serialSubmitText");
        if (submitText) submitText.textContent = I18N.t("form.submitSaving");
      }
      if (isLookingUp) {
        var lookupText = $("lookupSubmitText");
        if (lookupText) lookupText.textContent = I18N.t("lookup.searching");
      }
    });

    // Search input
    var searchInput = $("docSearch");
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        state.search = searchInput.value || "";
        renderDoctors();
      });
    }

    // Specialty filter select
    var specFilter = $("specFilter");
    if (specFilter) {
      specFilter.addEventListener("change", function () {
        state.specialty = specFilter.value || "all";
        renderSpecialtyControls();
        renderDoctors();
      });
    }

    // Reset filters button
    var resetBtn = $("resetFilters");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        state.search = "";
        state.specialty = "all";
        state.day = "all";
        if (searchInput) searchInput.value = "";
        if (specFilter) specFilter.value = "all";
        renderSpecialtyControls();
        renderDayChips();
        renderDoctors();
      });
    }

    // Delegated clicks (specialty pills, day chips, book doctor, poster lightbox, department filter/serial links)
    document.addEventListener("click", function (e) {
      var specTabBtn = e.target.closest("[data-spec-tab]");
      if (specTabBtn) {
        state.specialty = specTabBtn.getAttribute("data-spec-tab") || "all";
        if (specFilter) specFilter.value = state.specialty;
        renderSpecialtyControls();
        renderDoctors();
        return;
      }

      var dayBtn = e.target.closest("[data-day-chip]");
      if (dayBtn) {
        state.day = dayBtn.getAttribute("data-day-chip") || "all";
        renderDayChips();
        renderDoctors();
        return;
      }

      var bookBtn = e.target.closest("[data-book-doc]");
      if (bookBtn) {
        setQueuePopoverOpen(false);
        var docId = bookBtn.getAttribute("data-book-doc");
        selectSerialTarget("doc:" + docId);
        return;
      }

      var posterBtn = e.target.closest("[data-poster-doc]");
      if (posterBtn) {
        openPoster(posterBtn.getAttribute("data-poster-doc"));
        return;
      }

      var galleryBtn = e.target.closest("[data-gallery-src]");
      if (galleryBtn) {
        var gSrc = galleryBtn.getAttribute("data-gallery-src");
        var gKey = galleryBtn.getAttribute("data-gallery-title-key");
        openImageLightbox(gSrc, gKey ? I18N.t(gKey) : "");
        return;
      }

      var refreshQueueBtn = e.target.closest("[data-refresh-queue]");
      if (refreshQueueBtn) {
        refreshLiveQueueSilently(true, true);
        schedulePublicQueuePoll();
        return;
      }

      var faqToggle = e.target.closest("[data-faq-toggle]");
      if (faqToggle) {
        var item = faqToggle.closest(".faq-item");
        var listWrap = $("faqList");
        if (item) {
          var willOpen = item.getAttribute("data-open") !== "true";
          if (listWrap && willOpen) {
            listWrap.querySelectorAll(".faq-item[data-open='true']").forEach(function (other) {
              if (other !== item) {
                other.setAttribute("data-open", "false");
                var otherBtn = other.querySelector("[data-faq-toggle]");
                if (otherBtn) otherBtn.setAttribute("aria-expanded", "false");
              }
            });
          }
          item.setAttribute("data-open", willOpen ? "true" : "false");
          faqToggle.setAttribute("aria-expanded", willOpen ? "true" : "false");
        }
        return;
      }

      var specLink = e.target.closest("[data-filter-spec]");
      if (specLink) {
        var sp = specLink.getAttribute("data-filter-spec");
        state.specialty = sp || "all";
        state.day = "all";
        state.search = "";
        if (searchInput) searchInput.value = "";
        if (specFilter) specFilter.value = state.specialty;
        renderSpecialtyControls();
        renderDayChips();
        renderDoctors();
        return;
      }

      var serialLink = e.target.closest("[data-serial-target]");
      if (serialLink) {
        e.preventDefault();
        selectSerialTarget(serialLink.getAttribute("data-serial-target"));
        return;
      }

      var openSlipBtn = e.target.closest("[data-open-slip]");
      if (openSlipBtn && lastFormResult && lastFormResult.booking) {
        openSerialSlipModal(lastFormResult.booking);
        return;
      }

      var resetSerialBtn = e.target.closest("[data-reset-serial]");
      if (resetSerialBtn) {
        lastFormResult = null;
        renderFormStatus();
        var nameInput = $("fName");
        if (nameInput) nameInput.focus();
        return;
      }

      var lookupCancelBtn = e.target.closest("[data-lookup-cancel-idx]");
      if (lookupCancelBtn && !lookupCancelBtn.disabled) {
        var cancelIdx = parseInt(lookupCancelBtn.getAttribute("data-lookup-cancel-idx"), 10);
        if (!isNaN(cancelIdx)) {
          handleCancelPatientSerial(cancelIdx, lookupCancelBtn);
        }
        return;
      }

      var lookupSlipBtn = e.target.closest("[data-lookup-slip-idx]");
      if (lookupSlipBtn && lastLookupState && Array.isArray(lastLookupState.rows)) {
        var rowIdx = parseInt(lookupSlipBtn.getAttribute("data-lookup-slip-idx"), 10);
        var row = lastLookupState.rows[rowIdx];
        if (row) {
          openSerialSlipModal({
            serial_no: row.serial_no,
            serial_code: formatSerialCode(row.serial_no) || "SL-01",
            name: row.patient_name || "",
            phone: row.patient_phone || "",
            doctor_name: row.doctor_name || row.doctor_name_bn || "",
            department: row.department || "",
            dateVal: String(row.appointment_date || "").slice(0, 10),
            status: row.status || "Pending"
          });
        }
        return;
      }

      var lookupBookNewBtn = e.target.closest("[data-lookup-book-new]");
      if (lookupBookNewBtn) {
        switchSerialCardTab("book");
        var serialSec = $("serial");
        if (serialSec) serialSec.scrollIntoView({ behavior: "smooth", block: "start" });
        setTimeout(function () {
          var fNameEl = $("fName");
          if (fNameEl) fNameEl.focus({ preventScroll: true });
        }, 350);
      }
    });

    // Poster dialog close
    var dlg = $("posterDialog");
    var closeBtn = $("posterClose");
    if (dlg && closeBtn) {
      closeBtn.addEventListener("click", function () { dlg.close(); });
      dlg.addEventListener("click", function (e) {
        if (e.target === dlg) dlg.close();
      });
    }

    // Digital Serial Slip modal events
    var slipModal = $("serialSlipModal");
    if (slipModal) {
      if ($("slipCloseBtn")) $("slipCloseBtn").addEventListener("click", closeSerialSlipModal);
      if ($("slipDoneBtn")) $("slipDoneBtn").addEventListener("click", closeSerialSlipModal);
      if ($("slipPrintBtn")) $("slipPrintBtn").addEventListener("click", printSerialSlip);
      slipModal.addEventListener("click", function (e) {
        if (e.target === slipModal) closeSerialSlipModal();
      });
    }

    // Floating Live Chamber Queue widget & slide-up popover
    var queueFab = $("liveQueueFab");
    var queuePopover = $("liveQueuePopover");
    var closePopoverBtn = $("closeQueuePopoverBtn");
    var openFromBarBtn = $("openQueueDrawerFromBar");
    var queueWidget = $("liveQueueWidget");

    if (queueFab && queuePopover) {
      queueFab.addEventListener("click", function () {
        var isOpen = !queuePopover.classList.contains("hidden");
        setQueuePopoverOpen(!isOpen);
      });
    }
    var queueTeaser = $("liveQueueTeaser");
    if (queueTeaser) {
      queueTeaser.addEventListener("click", function () {
        setQueuePopoverOpen(true);
      });
    }
    if (closePopoverBtn) {
      closePopoverBtn.addEventListener("click", function () {
        setQueuePopoverOpen(false);
      });
    }
    if (openFromBarBtn) {
      openFromBarBtn.addEventListener("click", function () {
        setQueuePopoverOpen(true);
      });
    }
    var openLookupFromPopoverBtn = $("openLookupFromPopoverBtn");
    if (openLookupFromPopoverBtn) {
      openLookupFromPopoverBtn.addEventListener("click", function () {
        setQueuePopoverOpen(false);
        switchSerialCardTab("lookup");
        var lookupEl = $("serialLookupPanel") || $("serial");
        if (lookupEl) lookupEl.scrollIntoView({ behavior: "smooth", block: "start" });
        setTimeout(function () {
          var lp = $("lookupPhone");
          if (lp) lp.focus({ preventScroll: true });
        }, 450);
      });
    }
    document.addEventListener("click", function (e) {
      if (
        queuePopover &&
        !queuePopover.classList.contains("hidden") &&
        queueWidget &&
        !queueWidget.contains(e.target) &&
        (!openFromBarBtn || !openFromBarBtn.contains(e.target))
      ) {
        setQueuePopoverOpen(false);
      }
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") setQueuePopoverOpen(false);
    });

    // Mobile menu toggle
    var menuBtn = $("menuBtn");
    var mobileMenu = $("mobileMenu");
    var menuIcon = $("menuIcon");
    function setMenuOpen(open) {
      if (!menuBtn || !mobileMenu) return;
      menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
      mobileMenu.classList.toggle("hidden", !open);
      if (menuIcon) {
        menuIcon.innerHTML = '<use href="' + (open ? "#i-x" : "#i-menu") + '"/>';
        menuIcon.classList.toggle("rotate-90", open);
      }
    }
    if (menuBtn && mobileMenu) {
      menuBtn.addEventListener("click", function () {
        var isOpen = menuBtn.getAttribute("aria-expanded") === "true";
        setMenuOpen(!isOpen);
      });
      mobileMenu.querySelectorAll("a").forEach(function (a) {
        a.addEventListener("click", function () { setMenuOpen(false); });
      });
    }

    // Sticky header shadow on scroll
    var header = $("siteHeader");
    if (header) {
      window.addEventListener("scroll", function () {
        header.classList.toggle("shadow-md", window.scrollY > 8);
      }, { passive: true });
    }

    // Active section highlight in navbar
    var navLinks = Array.prototype.slice.call(document.querySelectorAll(".nav-link[href^='#']"));
    if ("IntersectionObserver" in window && navLinks.length) {
      var obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            var id = "#" + entry.target.id;
            navLinks.forEach(function (link) {
              var href = link.getAttribute("href");
              var matched = href === id || (id === "#serial" && href === "#serialLookupPanel");
              link.classList.toggle("is-active", matched);
            });
          }
        });
      }, { rootMargin: "-35% 0px -55% 0px" });
      ["home", "doctors", "services", "serial", "contact"].forEach(function (id) {
        var el = $(id);
        if (el) obs.observe(el);
      });
    }

    // Pre-fill saved phone in always-visible Check My Serial card
    var initialLookupPhone = $("lookupPhone");
    if (initialLookupPhone && !initialLookupPhone.value) {
      try {
        var rememberedPhone = localStorage.getItem(LAST_PHONE_KEY);
        if (rememberedPhone) initialLookupPhone.value = rememberedPhone;
      } catch (e) { /* ignore storage errors */ }
    }

    // Serial Card Tabs (Book New vs Check My Serial) & Form listeners
    var tabBookBtn = $("serialTabBook");
    var tabLookupBtn = $("serialTabLookup");
    if (tabBookBtn) {
      tabBookBtn.addEventListener("click", function () {
        switchSerialCardTab("book");
      });
    }
    if (tabLookupBtn) {
      tabLookupBtn.addEventListener("click", function () {
        switchSerialCardTab("lookup");
      });
    }
    var lookupForm = $("serialLookupForm");
    if (lookupForm) {
      lookupForm.addEventListener("submit", handleSerialLookup);
    }

    var form = $("serialForm");
    if (form) {
      form.addEventListener("submit", handleSerialSubmit);
    }
    var waDirectBtn = $("serialWaBtn");
    if (waDirectBtn) {
      waDirectBtn.addEventListener("click", handleDirectWhatsApp);
    }
    var targetSelect = $("fTarget");
    if (targetSelect) targetSelect.addEventListener("change", updateDayHint);
    if (dateInput) dateInput.addEventListener("change", updateDayHint);

    // Apply initial language (Bangla by default, or saved preference), attach motion engines, then load live doctors via REST
    // (Public visitors use lightweight on-demand + throttled REST sync instead of Realtime WebSockets
    // so Supabase Realtime slots stay reserved for tv.html waiting rooms and admin.html reception.)
    I18N.apply();
    observeRevealElements(document, false);
    initScrollProgressBar();
    initInteractiveTiltCards();
    initButtonRipples();
    initFacilityGalleryCarousel();
    initLiveQueueBarObserver();
    loadActiveDoctorsFromSupabase(false);
    schedulePublicQueuePoll();

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) {
        refreshLiveQueueSilently(false);
        schedulePublicQueuePoll();
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
