/*
  Спливаюче вікно (модальне вікно) без зовнішніх бібліотек.
  Використовується на сторінці vstupnykam.html (дворічна програма).

  Як працює:
  - кнопка з атрибутом data-modal-open="ID" відкриває вікно з id="ID";
  - закрити можна хрестиком (data-modal-close), кліком поза вікном або клавішею Esc;
  - поки вікно відкрите, фокус лишається всередині, а сторінка не прокручується;
  - після закриття фокус повертається на кнопку, що відкрила вікно.
*/
(function () {
  "use strict";

  var activeModal = null;
  var lastTrigger = null;

  function focusable(modal) {
    return Array.prototype.filter.call(
      modal.querySelectorAll('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      function (el) { return el.offsetParent !== null; }
    );
  }

  function openModal(modal, trigger) {
    if (!modal || activeModal) return;
    activeModal = modal;
    lastTrigger = trigger || null;
    modal.hidden = false;
    document.body.classList.add("modal-open");
    var dialog = modal.querySelector('[role="dialog"]') || modal;
    dialog.focus();
  }

  function closeModal() {
    if (!activeModal) return;
    activeModal.hidden = true;
    activeModal = null;
    document.body.classList.remove("modal-open");
    if (lastTrigger) lastTrigger.focus();
    lastTrigger = null;
  }

  document.addEventListener("click", function (event) {
    var opener = event.target.closest("[data-modal-open]");
    if (opener) {
      event.preventDefault();
      openModal(document.getElementById(opener.getAttribute("data-modal-open")), opener);
      return;
    }
    if (!activeModal) return;
    // Хрестик або клік по темному тлу поза вікном
    if (event.target.closest("[data-modal-close]") || event.target === activeModal) {
      closeModal();
    }
  });

  document.addEventListener("keydown", function (event) {
    if (!activeModal) return;
    if (event.key === "Escape" || event.key === "Esc") {
      event.preventDefault();
      closeModal();
      return;
    }
    // Тримаємо фокус усередині вікна (Tab і Shift+Tab ходять по колу)
    if (event.key === "Tab") {
      var items = focusable(activeModal);
      if (!items.length) { event.preventDefault(); return; }
      var first = items[0];
      var last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !activeModal.contains(document.activeElement) || document.activeElement.getAttribute("role") === "dialog")) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
})();
