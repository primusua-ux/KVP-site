/*
  Меню для телефону: кнопка "Меню" відкриває і закриває список розділів.
  Якщо JavaScript вимкнено, меню просто завжди видно (див. style.css).
*/
document.documentElement.classList.add("js");

document.addEventListener("DOMContentLoaded", function () {
  var button = document.querySelector(".menu-toggle");
  var nav = document.getElementById("site-nav");
  if (!button || !nav) {
    return;
  }

  function setOpen(open) {
    nav.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", open ? "true" : "false");
  }

  button.addEventListener("click", function () {
    setOpen(button.getAttribute("aria-expanded") !== "true");
  });

  // Клавіша Escape закриває меню і повертає фокус на кнопку
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && nav.classList.contains("is-open")) {
      setOpen(false);
      button.focus();
    }
  });
});

/*
  Заглушка для розділів, що в розробці.
  Посилання з атрибутом data-wip не переходить на сторінку, а відкриває
  вікно "Цей розділ сайту в розробці". Щоб розділ знову відкривався,
  приберіть data-wip з усіх посилань на нього (див. CLAUDE.md).
  Без JavaScript посилання з data-wip працюють як звичайні.
*/
document.addEventListener("DOMContentLoaded", function () {
  var links = document.querySelectorAll("a[data-wip]");
  if (!links.length) {
    return;
  }

  var overlay = document.createElement("div");
  overlay.className = "wip-overlay";
  overlay.hidden = true;
  overlay.innerHTML =
    '<div class="wip-dialog" role="dialog" aria-modal="true" aria-labelledby="wip-title">' +
    '<h2 id="wip-title" class="wip-title">Цей розділ сайту в розробці</h2>' +
    '<button type="button" class="button wip-close">Закрити</button>' +
    "</div>";
  document.body.appendChild(overlay);

  var closeButton = overlay.querySelector(".wip-close");
  var trigger = null;

  Array.prototype.forEach.call(links, function (link) {
    link.setAttribute("aria-haspopup", "dialog");
  });

  function openDialog(link) {
    trigger = link;
    overlay.hidden = false;
    document.body.classList.add("wip-open");
    closeButton.focus();
  }

  function closeDialog() {
    overlay.hidden = true;
    document.body.classList.remove("wip-open");
    if (trigger) {
      trigger.focus();
    }
    trigger = null;
  }

  document.addEventListener("click", function (event) {
    var link = event.target.closest("a[data-wip]");
    if (link) {
      event.preventDefault();
      openDialog(link);
    }
  });

  closeButton.addEventListener("click", closeDialog);

  // Клік поза вікном (на затемнений фон) закриває його
  overlay.addEventListener("click", function (event) {
    if (event.target === overlay) {
      closeDialog();
    }
  });

  // Esc закриває вікно; Tab не випускає фокус за межі вікна.
  // Слухаємо раніше за меню (true), щоб Esc не закривав заодно і меню.
  document.addEventListener("keydown", function (event) {
    if (overlay.hidden) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeDialog();
    } else if (event.key === "Tab") {
      event.preventDefault();
      closeButton.focus();
    }
  }, true);
});
