/* Калькулятор стоимости (/kalkulyator/, /en/calculator/), решение Миши 14.12.2026.
   Все слова и цены — из JSON страницы (<script type="application/json" id="calc-config">, источник calc/<язык>.json).
   calcPrice — чистая функция (конфиг + ответы → месяц, тест, разово): её же гоняет check.py через node.
   Без фреймворков, без внешних запросов, без хранилища браузера: работает во встроенных браузерах Telegram и Instagram.
   Бриф уходит тем же путём, что все кнопки сайта: чат Telegram с готовым текстом (запасные: WhatsApp, почта). */
(function () {
  "use strict";

  function num(v) { var x = Number(v); return isFinite(x) ? x : 0; }

  function findOpt(step, id) {
    for (var i = 0; i < step.options.length; i++) {
      if (step.options[i].id === id) return step.options[i];
    }
    return null;
  }

  // Выбранные варианты шага: ответ клиента, а пока его нет — default из конфига.
  function chosen(step, answers) {
    var a = answers ? answers[step.id] : undefined;
    var ids = step.multi ? (Array.isArray(a) ? a : (step["default"] || []))
                         : [a != null ? a : step["default"]];
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var o = findOpt(step, ids[i]);
      if (o && !o.none) out.push(o);
    }
    return out;
  }

  function roundTo(x, step) { step = step || 1; return Math.floor(x / step + 0.5) * step; }

  // P = N·(база + сценарий + монтаж + длина)·(1 − скидка) + N·допы_за_ролик + допы_в_месяц; разовые — отдельно.
  // Тест = T·(база + …) + T·допы_за_ролик (без скидки и месячных допов).
  function calcPrice(cfg, answers) {
    var core = 0, n = 0, disc = 0, perVideo = 0, perMonth = 0, once = 0;
    var T = num(cfg.test_count) || 3;
    cfg.steps.forEach(function (step) {
      chosen(step, answers).forEach(function (o) {
        if (step.role === "base" || step.role === "per_video") core += num(o.price);
        else if (step.role === "count") { n = num(o.n); disc = num(o.discount); }
        else if (step.role === "extras") {
          if (o.unit === "month") perMonth += num(o.price);
          else if (o.unit === "once") once += num(o.price);
          else perVideo += num(o.price);
        }
      });
    });
    var month = n * core * (100 - disc) / 100 + n * perVideo + perMonth;
    var test = T * core + T * perVideo;
    var r = (cfg.currency && cfg.currency.round) || 1;
    return { n: n, core: core, perVideo: perVideo, perMonth: perMonth, month: month, test: test, once: once,
             monthShown: roundTo(month, r), testShown: roundTo(test, r), onceShown: roundTo(once, r) };
  }

  function fmt(cfg, x) {
    var c = cfg.currency || {};
    var v = Math.round(x), neg = v < 0;
    var s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, c.group || " ");
    return (neg ? "-" : "") + (c.before || "") + s + (c.after || "");
  }

  function fill(t, vars) {
    return String(t || "").replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? vars[k] : m; });
  }

  // Контакт: Telegram @ник (или ссылка t.me), почта, телефон с кодом страны. null — не распознан.
  function detectContact(raw) {
    var s = String(raw || "").trim();
    if (!s) return null;
    var m = s.match(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\/([A-Za-z][A-Za-z0-9_]{4,31})\/?$/i)
         || s.match(/^@([A-Za-z][A-Za-z0-9_]{4,31})$/);
    if (m) return { kind: "tg", value: "@" + m[1] };
    if (/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(s)) return { kind: "email", value: s };
    var d = s.replace(/[\s().\-]/g, "");
    if (/^\+\d{8,15}$/.test(d)) return { kind: "phone", value: d };
    if (/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s)) return { kind: "tg", value: "@" + s };
    return null;
  }

  function choiceText(cfg, answers) {
    var parts = [];
    cfg.steps.forEach(function (step) {
      chosen(step, answers).forEach(function (o) { if (o.brief) parts.push(o.brief); });
    });
    return parts.join(cfg.message.sep);
  }

  function buildMessage(cfg, answers, form) {
    var M = cfg.message, U = cfg.ui, p = calcPrice(cfg, answers);
    var c = detectContact(form.contact);
    var kinds = { tg: U.kind_tg, email: U.kind_email, phone: U.kind_phone };
    var contact = c ? c.value + " (" + kinds[c.kind] + ")" : String(form.contact || "").trim();
    var about = String(form.about || "").trim().replace(/\s+/g, " ");
    var est = fill(M.estimate, { month: fmt(cfg, p.monthShown), test: fmt(cfg, p.testShown) });
    if (p.once > 0) est += fill(M.estimate_once, { once: fmt(cfg, p.onceShown) });
    return [M.title,
            fill(M.name, { x: String(form.name || "").trim() }),
            fill(M.contact, { x: contact }),
            fill(M.about, { x: about || M.about_empty }),
            fill(M.choice, { x: choiceText(cfg, answers) }),
            est].join("\n");
  }

  var api = { calcPrice: calcPrice, fmt: fmt, roundTo: roundTo, detectContact: detectContact,
              buildMessage: buildMessage, choiceText: choiceText };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; return; }

  // ------------------------------------------------------------------ экран
  var cfgEl = document.getElementById("calc-config");
  var app = document.getElementById("calc-app");
  if (!cfgEl || !app) return;
  var cfg;
  try { cfg = JSON.parse(cfgEl.textContent); } catch (e) { return; }
  var U = cfg.ui, steps = cfg.steps, total = steps.length;
  var answers = {}, form = { name: "", contact: "", about: "" };
  var stepLabel = document.getElementById("calc-step");
  var fill_ = document.getElementById("calc-progress-fill");
  var bar = document.getElementById("calc-bar");
  var advanceTimer = null;

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function answered(step) {
    var a = answers[step.id];
    return step.multi ? Array.isArray(a) && a.length > 0 : a != null;
  }

  function updateBar() {
    var p = calcPrice(cfg, answers);
    bar.innerHTML = '<span class="calc-bar-month">' + esc(fill(U.bar_month, { x: "\u0000" })).replace("\u0000", "<b>" + esc(fmt(cfg, p.monthShown)) + "</b>") + "</span>"
      + '<span class="calc-bar-test">' + esc(fill(U.bar_test, { x: fmt(cfg, p.testShown) })) + "</span>";
  }

  function head(i) {
    var shown = i < total;
    stepLabel.textContent = shown ? fill(U.step_of, { n: i + 1, total: total }) : "";
    fill_.style.width = (shown ? (i + 1) / total * 100 : 100) + "%";
    bar.hidden = !shown;
    document.body.classList.toggle("calc-has-bar", shown);
  }

  function show(html, i) {
    if (advanceTimer) { clearTimeout(advanceTimer); advanceTimer = null; }
    app.innerHTML = html;
    head(i);
    var h = app.querySelector("h2");
    var top = app.getBoundingClientRect().top + (window.pageYOffset || 0) - 72;
    if ((window.pageYOffset || 0) > top) window.scrollTo(0, Math.max(top, 0));
    if (h) { h.setAttribute("tabindex", "-1"); try { h.focus({ preventScroll: true }); } catch (e) { /* старые движки */ } }
  }

  function renderStep(i) {
    var step = steps[i], sel = answers[step.id];
    var opts = step.options.map(function (o) {
      var on = step.multi ? (Array.isArray(sel) && sel.indexOf(o.id) >= 0) : sel === o.id;
      return '<button type="button" class="calc-opt' + (o.none ? " calc-opt-none" : "") + '" data-id="' + esc(o.id)
        + '" aria-pressed="' + (on ? "true" : "false") + '"><span class="calc-mark" aria-hidden="true"></span><span>'
        + esc(o.label) + "</span></button>";
    }).join("");
    var last = i === total - 1;
    show('<section class="calc-box" aria-labelledby="calc-q">'
      + '<h2 id="calc-q">' + esc(step.q) + "</h2>"
      + (step.hint ? '<p class="calc-hint">' + esc(step.hint) + "</p>" : "")
      + '<div class="calc-opts' + (step.multi ? " calc-multi" : "") + '" role="group" aria-labelledby="calc-q">' + opts + "</div>"
      + '<div class="calc-nav">'
      + (i > 0 ? '<button type="button" class="btn btn-ghost" data-act="back">' + esc(U.back) + "</button>"
               : '<a class="btn btn-ghost" href="' + esc(cfg.home) + '">' + esc(U.home) + "</a>")
      + '<button type="button" class="btn btn-primary" data-act="next"' + (answered(step) ? "" : " disabled") + ">"
      + esc(last ? U.to_result : U.next) + "</button></div></section>", i);
    updateBar();
    app.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest("button") : null;
      if (!t) return;
      var act = t.getAttribute("data-act");
      if (act === "back") return renderStep(i - 1);
      if (act === "next") return answered(step) ? go(i + 1) : null;
      var id = t.getAttribute("data-id");
      if (id == null) return;
      if (step.multi) {
        var o = findOpt(step, id), cur = Array.isArray(answers[step.id]) ? answers[step.id].slice() : [];
        if (o && o.none) cur = cur.indexOf(id) >= 0 ? [] : [id];
        else {
          cur = cur.filter(function (x) { var q = findOpt(step, x); return !(q && q.none); });
          var k = cur.indexOf(id);
          if (k >= 0) cur.splice(k, 1); else cur.push(id);
        }
        answers[step.id] = cur;
        Array.prototype.forEach.call(app.querySelectorAll(".calc-opt"), function (b) {
          b.setAttribute("aria-pressed", cur.indexOf(b.getAttribute("data-id")) >= 0 ? "true" : "false");
        });
        app.querySelector('[data-act="next"]').disabled = !answered(step);
        updateBar();
      } else {
        answers[step.id] = id;
        Array.prototype.forEach.call(app.querySelectorAll(".calc-opt"), function (b) {
          b.setAttribute("aria-pressed", b === t ? "true" : "false");
        });
        app.querySelector('[data-act="next"]').disabled = false;
        updateBar();
        advanceTimer = setTimeout(function () { go(i + 1); }, 220);
      }
    };
  }

  function go(i) { if (i >= total) renderResult(); else renderStep(i); }

  function renderResult() {
    var p = calcPrice(cfg, answers);
    var testChosen = chosen(steps[total - 1], answers).some(function (o) { return o.test; });
    var rows = [];
    steps.forEach(function (step) {
      if (step.role === "start") return;
      var picked = chosen(step, answers);
      if (step.role === "extras") {
        step.options.forEach(function (o) {
          if (o.none) return;
          if (picked.indexOf(o) >= 0) rows.push('<li><b>' + esc(o.sum) + "</b></li>");
          else if (o.included) rows.push('<li class="calc-gray">' + esc(o.sum) + ": " + esc(U.included_mark) + "</li>");
        });
        return;
      }
      picked.forEach(function (o) {
        rows.push('<li><span class="calc-k">' + esc(step.label) + ":</span> "
          + (o.plain ? '<span class="calc-gray">' + esc(o.sum) + "</span>" : "<b>" + esc(o.sum) + "</b>") + "</li>");
      });
    });
    var month = esc(fill(U.month, { x: "\u0000" })).replace("\u0000", "<b>" + esc(fmt(cfg, p.monthShown)) + "</b>");
    show('<section class="calc-box" aria-labelledby="calc-r">'
      + '<h2 id="calc-r">' + esc(U.result_h) + "</h2>"
      + '<p class="calc-month">' + month + "</p>"
      + '<p class="calc-prepay">' + esc(U.prepay) + "</p>"
      + '<div class="calc-test' + (testChosen ? " is-on" : "") + '"><b>' + esc(U.test_h) + "</b> "
      + "<span>" + esc(fill(U.test_text, { x: fmt(cfg, p.testShown) })) + "</span>"
      + (testChosen ? ' <em class="calc-tag">' + esc(U.test_mark) + "</em>" : "") + "</div>"
      + (p.once > 0 ? '<p class="calc-once">' + esc(fill(U.once, { x: fmt(cfg, p.onceShown) })) + "</p>" : "")
      + "<h3>" + esc(U.included_h) + '</h3><ul class="calc-incl">' + rows.join("") + "</ul>"
      + '<p class="calc-exact">' + esc(U.exact) + "</p>"
      + '<div class="calc-actions"><button type="button" class="btn btn-primary" data-act="brief">' + esc(U.brief_btn) + "</button>"
      + '<p class="calc-note">' + esc(U.brief_note) + "</p>"
      + '<button type="button" class="btn btn-ghost" data-act="edit">' + esc(U.edit_btn) + "</button></div></section>", total);
    app.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest("button") : null;
      if (!t) return;
      var act = t.getAttribute("data-act");
      if (act === "brief") renderBrief();
      else if (act === "edit") renderStep(0);
    };
  }

  function links(msg) {
    var c = cfg.contact || {}, out = {};
    if (c.tg) out.tg = "https://t.me/" + c.tg + "?text=" + encodeURIComponent(msg);
    if (c.wa) out.wa = "https://wa.me/" + c.wa + "?text=" + encodeURIComponent(msg);
    if (c.email) out.mail = "mailto:" + c.email + "?subject=" + encodeURIComponent(U.mail_subject) + "&body=" + encodeURIComponent(msg);
    return out;
  }

  function renderBrief() {
    var c = cfg.contact || {};
    var alt = [];
    if (c.wa) alt.push('<a class="btn btn-wa" data-send="wa" href="https://wa.me/' + esc(c.wa) + '" rel="noopener">' + esc(U.send_wa) + "</a>");
    if (c.email) alt.push('<a class="btn btn-ghost" data-send="mail" href="mailto:' + esc(c.email) + '">' + esc(U.send_mail) + "</a>");
    show('<section class="calc-box" aria-labelledby="calc-b">'
      + '<h2 id="calc-b">' + esc(U.brief_h) + "</h2>"
      + '<p class="calc-hint">' + esc(U.brief_sub) + "</p>"
      + '<div class="calc-field"><label for="calc-name">' + esc(U.name) + ' <span aria-hidden="true">*</span></label>'
      + '<input id="calc-name" type="text" autocomplete="name" maxlength="80" required value="' + esc(form.name) + '">'
      + '<p class="calc-err" id="calc-name-err" hidden>' + esc(U.err_name) + "</p></div>"
      + '<div class="calc-field"><label for="calc-contact">' + esc(U.contact) + ' <span aria-hidden="true">*</span></label>'
      + '<input id="calc-contact" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="120" required'
      + ' aria-describedby="calc-kind" value="' + esc(form.contact) + '">'
      + '<p class="calc-kind" id="calc-kind" aria-live="polite">' + esc(U.contact_hint) + "</p>"
      + '<p class="calc-err" id="calc-contact-err" hidden>' + esc(U.err_contact) + "</p></div>"
      + '<div class="calc-field"><label for="calc-about">' + esc(U.about) + "</label>"
      + '<textarea id="calc-about" rows="3" maxlength="600" placeholder="' + esc(U.about_hint) + '">' + esc(form.about) + "</textarea></div>"
      + '<div class="calc-actions">'
      + (c.tg ? '<a class="btn btn-primary" data-send="tg" href="https://t.me/' + esc(c.tg) + '" rel="noopener">' + esc(U.send_tg) + "</a>" : "")
      + '<p class="calc-note">' + esc(U.send_note) + "</p>"
      + (alt.length ? '<p class="calc-alt"><span>' + esc(U.send_alt) + "</span>" + alt.join("") + "</p>" : "")
      + '<p class="calc-note">' + esc(U.brief_note) + "</p>"
      + '<button type="button" class="btn btn-ghost" data-act="back">' + esc(U.back) + "</button></div></section>", total + 1);
    var nameEl = document.getElementById("calc-name"), contactEl = document.getElementById("calc-contact"),
        aboutEl = document.getElementById("calc-about"), kindEl = document.getElementById("calc-kind");
    var kinds = { tg: U.kind_tg, email: U.kind_email, phone: U.kind_phone };

    function sync() {
      form.name = nameEl.value; form.contact = contactEl.value; form.about = aboutEl.value;
      var d = detectContact(form.contact);
      kindEl.textContent = d ? "✓ " + kinds[d.kind] + ": " + d.value : U.contact_hint;
      kindEl.classList.toggle("is-ok", !!d);
      var l = links(buildMessage(cfg, answers, form));
      Array.prototype.forEach.call(app.querySelectorAll("[data-send]"), function (a) {
        var h = l[a.getAttribute("data-send")];
        if (h) a.setAttribute("href", h);
      });
      if (form.name.trim()) document.getElementById("calc-name-err").hidden = true;
      if (d) document.getElementById("calc-contact-err").hidden = true;
    }
    app.oninput = sync;
    sync();
    app.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest("a,button") : null;
      if (!t) return;
      if (t.getAttribute("data-act") === "back") { app.oninput = null; return renderResult(); }
      if (!t.getAttribute("data-send")) return;
      sync();
      var okName = !!form.name.trim(), okContact = !!detectContact(form.contact);
      document.getElementById("calc-name-err").hidden = okName;
      document.getElementById("calc-contact-err").hidden = okContact;
      if (!okName || !okContact) {
        ev.preventDefault();
        (okName ? contactEl : nameEl).focus();
        return;
      }
      // Ссылка уходит своим ходом (во встроенном браузере Telegram откроется чат); экран — «Спасибо».
      setTimeout(function () { app.oninput = null; renderThanks(); }, 400);
    };
  }

  function renderThanks() {
    var email = (cfg.contact || {}).email || "";
    show('<section class="calc-box calc-thanks" aria-labelledby="calc-t">'
      + '<h2 id="calc-t">' + esc(U.thanks) + "</h2>"
      + (email ? '<p class="calc-hint">' + esc(fill(U.thanks_sub, { email: "\u0000" })).replace("\u0000",
          '<a href="mailto:' + esc(email) + '">' + esc(email) + "</a>") + "</p>" : "")
      + '<div class="calc-actions"><a class="btn btn-ghost" href="' + esc(cfg.home) + '">' + esc(U.home) + "</a></div></section>", total + 1);
    app.onclick = null;
  }

  app.removeAttribute("hidden");
  // 14.12.2026: с главной (блок под пакетами) приходят с уже выбранным ответом на первый вопрос:
  // /kalkulyator/#type=avatar → ответ записан, человек продолжает со второго вопроса. Чужое в адресе — старт с первого.
  var pre = /^#([a-z_]+)=([a-z0-9_]+)$/.exec(window.location.hash || "");
  if (pre && steps[0].id === pre[1] && !steps[0].multi && findOpt(steps[0], pre[2]) && total > 1) {
    answers[pre[1]] = pre[2];
    renderStep(1);
  } else {
    renderStep(0);
  }
}());
