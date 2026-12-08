/*
  Сторінка "Довідник вступника" (vstup/dovidnyk.html).

  Що тут:
  - розкривні часті питання (одночасно відкрите одне питання);
  - пошук у частих питаннях з підсвічуванням знайденого;
  - відкриття питання за посиланням виду #faq-10 (лише тут сторінка
    прокручується до питання; клік по самому питанню нічого не прокручує);
  - перелік документів: позначки зберігаються в браузері, друк переліку;
  - анімація чисел у плитках ключових фактів (вимикається при "менше руху");
  - кнопка "Повернутись вгору";
  - опис частих питань для пошукових систем (schema.org FAQPage).

  Без JavaScript сторінка теж працює: усі відповіді просто відкриті.
  Зовнішніх бібліотек немає.
*/
(function () {
  "use strict";

  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function scrollToElement(el) {
    var header = document.querySelector(".site-header");
    var offset = (header ? header.offsetHeight : 0) + 16;
    var top = el.getBoundingClientRect().top + window.pageYOffset - offset;
    window.scrollTo({ top: top, behavior: reduceMotion ? "auto" : "smooth" });
  }

  /* ===== Часті питання: розкриття ===== */
  var faqItems = Array.prototype.slice.call(document.querySelectorAll(".faq-item"));

  function setOpen(item, open) {
    var btn = item.querySelector(".faq-btn");
    var answer = item.querySelector(".faq-a");
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    answer.hidden = !open;
    item.classList.toggle("is-open", open);
  }

  function openItem(item, scroll) {
    faqItems.forEach(function (other) {
      if (other !== item) setOpen(other, false);
    });
    setOpen(item, true);
    if (scroll) scrollToElement(item);
  }

  function initFaq() {
    faqItems.forEach(function (item) {
      setOpen(item, false);
      item.querySelector(".faq-btn").addEventListener("click", function () {
        if (item.classList.contains("is-open")) {
          setOpen(item, false);
        } else {
          // Питання розкривається на місці, сторінка не прокручується.
          // Якщо вище закрилось інше відкрите питання, вміст зсунувся б угору:
          // повертаємо натиснуте питання туди, де воно було під курсором.
          var btn = item.querySelector(".faq-btn");
          var before = btn.getBoundingClientRect().top;
          openItem(item, false);
          var shift = btn.getBoundingClientRect().top - before;
          if (shift !== 0) window.scrollBy(0, shift);
        }
      });
    });
  }

  /* ===== Часті питання: пошук ===== */
  var searchBox = document.querySelector(".faq-search");
  var searchInput = document.getElementById("faq-search");
  var emptyState = document.getElementById("faq-empty");
  var emptyQuery = document.getElementById("faq-search-query");
  var resetBtn = document.getElementById("faq-search-reset");
  var faqList = document.getElementById("faq-list");

  function clearMarks(root) {
    var marks = root.querySelectorAll("mark.faq-mark");
    Array.prototype.forEach.call(marks, function (mark) {
      var parent = mark.parentNode;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
  }

  function markText(root, query) {
    var lower = query.toLowerCase();
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var text = node.nodeValue;
      var idx = text.toLowerCase().indexOf(lower);
      if (idx === -1) return;
      var frag = document.createDocumentFragment();
      var pos = 0;
      while (idx !== -1) {
        frag.appendChild(document.createTextNode(text.slice(pos, idx)));
        var mark = document.createElement("mark");
        mark.className = "faq-mark";
        mark.textContent = text.slice(idx, idx + query.length);
        frag.appendChild(mark);
        pos = idx + query.length;
        idx = text.toLowerCase().indexOf(lower, pos);
      }
      frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  function runSearch() {
    var query = searchInput.value.trim();
    var found = 0;
    faqItems.forEach(function (item) {
      clearMarks(item);
      var match = query === "" || item.textContent.toLowerCase().indexOf(query.toLowerCase()) !== -1;
      item.hidden = !match;
      if (match) {
        found++;
        if (query !== "") markText(item, query);
      }
    });
    faqList.hidden = found === 0;
    emptyState.hidden = found !== 0;
    emptyQuery.textContent = query;
  }

  function resetSearch() {
    if (searchInput.value === "") return;
    searchInput.value = "";
    runSearch();
  }

  function initSearch() {
    if (!searchBox || !searchInput) return;
    searchBox.hidden = false;
    searchInput.addEventListener("input", runSearch);
    resetBtn.addEventListener("click", function () {
      resetSearch();
      searchInput.focus();
    });
  }

  /* ===== Посилання на питання (#faq-...) ===== */
  function openFromHash(hash, scroll) {
    if (!hash || hash.indexOf("#faq-") !== 0) return false;
    var item = document.getElementById(hash.slice(1));
    if (!item || !item.classList.contains("faq-item")) return false;
    resetSearch();
    openItem(item, scroll);
    return true;
  }

  function initHashLinks() {
    document.addEventListener("click", function (event) {
      var link = event.target.closest("a[href^='#faq-']");
      if (!link) return;
      var hash = link.getAttribute("href");
      if (openFromHash(hash, true)) {
        event.preventDefault();
        history.pushState(null, "", hash);
        document.getElementById(hash.slice(1)).querySelector(".faq-btn").focus({ preventScroll: true });
      }
    });
    window.addEventListener("hashchange", function () {
      openFromHash(window.location.hash, true);
    });
    if (window.location.hash) {
      setTimeout(function () { openFromHash(window.location.hash, true); }, 100);
    }
  }

  /* ===== Перелік документів ===== */
  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* сховище недоступне */ }
  }
  function storageRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* сховище недоступне */ }
  }

  function initChecklist() {
    var boxes = document.querySelectorAll("#checklist-items input[type='checkbox']");
    Array.prototype.forEach.call(boxes, function (box) {
      var key = "chk_" + box.getAttribute("data-id");
      box.checked = storageGet(key) === "true";
      box.addEventListener("change", function () {
        storageSet(key, box.checked ? "true" : "false");
      });
    });

    var actions = document.getElementById("checklist-actions");
    if (!actions) return;
    actions.hidden = false;

    document.getElementById("checklist-print").addEventListener("click", function () {
      var date = new Intl.DateTimeFormat("uk-UA", { year: "numeric", month: "long", day: "numeric" }).format(new Date());
      document.getElementById("print-date").textContent = "Створено: " + date;
      document.body.classList.add("print-checklist");
      window.print();
    });
    window.addEventListener("afterprint", function () {
      document.body.classList.remove("print-checklist");
    });

    document.getElementById("checklist-reset").addEventListener("click", function () {
      Array.prototype.forEach.call(boxes, function (box) {
        box.checked = false;
        storageRemove("chk_" + box.getAttribute("data-id"));
      });
    });
  }

  /* ===== Анімація чисел у плитках ключових фактів ===== */
  function formatNumber(n, decimals, pad) {
    var s = n.toFixed(decimals).replace(".", ",");
    return pad ? s.padStart(pad, "0") : s;
  }

  function animateFacts() {
    if (reduceMotion || !window.requestAnimationFrame) return;
    document.querySelectorAll(".fact-value").forEach(function (valEl) {
      var final = valEl.textContent.trim();
      var tokens = final.match(/\d+(?:,\d+)?|\D+/g) || [];

      // Екранна читалка одразу чує остаточне значення, а не числа, що змінюються
      var srText = document.createElement("span");
      srText.className = "sr-only";
      srText.textContent = final;
      var visual = document.createElement("span");
      visual.setAttribute("aria-hidden", "true");

      var parts = tokens.map(function (tok) {
        var isDigit = /\d/.test(tok);
        var span = document.createElement("span");
        var part = {
          span: span,
          isDigit: isDigit,
          decimals: tok.indexOf(",") !== -1 ? tok.split(",")[1].length : 0,
          value: isDigit ? parseFloat(tok.replace(",", ".")) : 0,
          pad: /^0\d/.test(tok) ? tok.length : 0,
          tok: tok
        };
        span.textContent = isDigit ? formatNumber(0, part.decimals, part.pad) : tok;
        visual.appendChild(span);
        return part;
      });

      valEl.textContent = "";
      valEl.appendChild(srText);
      valEl.appendChild(visual);

      var duration = 750;
      var start = performance.now();
      function frame(now) {
        var t = Math.min(1, (now - start) / duration);
        var eased = 1 - Math.pow(1 - t, 3);
        parts.forEach(function (p) {
          if (p.isDigit) p.span.textContent = formatNumber(eased * p.value, p.decimals, p.pad);
        });
        if (t < 1) {
          requestAnimationFrame(frame);
        } else {
          valEl.textContent = final;
        }
      }
      requestAnimationFrame(frame);
    });
  }

  /* ===== Кнопка "Повернутись вгору" ===== */
  function initBackToTop() {
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "back-to-top no-print";
    btn.setAttribute("aria-label", "Повернутись вгору");
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><polyline points="18 15 12 9 6 15"></polyline></svg>';
    document.body.appendChild(btn);
    function update() {
      btn.classList.toggle("is-visible", window.scrollY > 400);
    }
    window.addEventListener("scroll", update, { passive: true });
    update();
    btn.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
      var skip = document.querySelector(".skip-link");
      if (skip) skip.focus({ preventScroll: true });
    });
  }

  /* ===== Опис частих питань для пошукових систем ===== */
  function addFaqSchema() {
    var schema = {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": faqItems.map(function (item) {
        return {
          "@type": "Question",
          "name": item.querySelector(".faq-btn").textContent.trim(),
          "acceptedAnswer": {
            "@type": "Answer",
            "text": item.querySelector(".faq-a").textContent.replace(/\s+/g, " ").trim()
          }
        };
      })
    };
    var script = document.createElement("script");
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(schema);
    document.head.appendChild(script);
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (!faqList) return;
    addFaqSchema();
    initFaq();
    initSearch();
    initHashLinks();
    initChecklist();
    animateFacts();
    initBackToTop();
  });
})();
