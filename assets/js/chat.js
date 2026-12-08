// Адреса чат-помічника (Cloudflare Worker), див. worker/README.md. Чат працює: адреса задана нижче (якщо рядок зробити порожнім, чат на сторінці не показується).
const CHAT_API_URL = "https://kvp-chat.primus-ua.workers.dev/";

/*
  Чат-помічник "Асистент вступника" на сторінці vstup/dovidnyk.html.

  - Уся розмітка чату створюється тут, тому з порожнім CHAT_API_URL
    на сторінці немає жодної кнопки чи панелі.
  - Відповіді помічника виводяться лише як текст (textContent), без HTML.
  - Запит: POST CHAT_API_URL, тіло {"message": "...", "history": [{"role": "user"|"model", "text": "..."}]}.
    Відповідь: {"reply": "..."} або {"error": "..."}.
*/
(function () {
  "use strict";

  if (!CHAT_API_URL) return;

  var MAX_MESSAGE = 600;      // як у Worker
  var MAX_HISTORY = 6;        // скільки останніх реплік надсилати
  var REQUEST_TIMEOUT = 25000;

  var GREETING = "Привіт! Я - AI помічник вступників ЖВІ. Запитуйте мене про правила прийому, ВЛК, документи або терміни. Чим можу допомогти?";
  var ERROR_TEXT = "Вибачте, не вдалося отримати відповідь. Спробуйте пізніше або зверніться до відбіркової комісії: телефон і WhatsApp 067 280 79 40 (контакти внизу сторінки).";
  var BUSY_TEXT = "Забагато запитань за короткий час. Зачекайте хвилину і спробуйте знову.";

  var history = [];
  var busy = false;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // Іконки - статичний SVG без даних користувача
  var ICON_CHAT = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10z"></path></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
  var ICON_SEND = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>';

  function build() {
    var root = el("div", "chat no-print");

    var toggle = el("button", "button chat-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", "chat-panel");
    toggle.innerHTML = ICON_CHAT;
    toggle.appendChild(el("span", "", "AI помічник"));

    var panel = el("div", "chat-panel");
    panel.id = "chat-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "false");
    panel.setAttribute("aria-labelledby", "chat-title");
    panel.hidden = true;

    var head = el("div", "chat-head");
    var title = el("h2", "chat-title", "AI помічник");
    title.id = "chat-title";
    var close = el("button", "chat-icon-btn");
    close.type = "button";
    close.setAttribute("aria-label", "Закрити чат");
    close.innerHTML = ICON_CLOSE;
    head.appendChild(title);
    head.appendChild(close);

    var log = el("div", "chat-log");
    log.setAttribute("role", "log");
    log.setAttribute("aria-live", "polite");
    log.setAttribute("aria-label", "Розмова з помічником");
    log.tabIndex = 0;

    var form = el("form", "chat-form");
    form.noValidate = true;
    var label = el("label", "sr-only", "Ваше питання");
    label.setAttribute("for", "chat-input");
    var input = el("input", "chat-input");
    input.type = "text";
    input.id = "chat-input";
    input.autocomplete = "off";
    input.maxLength = MAX_MESSAGE;
    input.placeholder = "Напишіть ваше питання...";
    var send = el("button", "chat-icon-btn chat-send");
    send.type = "submit";
    send.setAttribute("aria-label", "Надіслати");
    send.innerHTML = ICON_SEND;
    form.appendChild(label);
    form.appendChild(input);
    form.appendChild(send);

    panel.appendChild(head);
    panel.appendChild(log);
    panel.appendChild(form);
    root.appendChild(panel);
    root.appendChild(toggle);
    document.body.appendChild(root);
    document.body.classList.add("has-chat");

    return { root: root, toggle: toggle, panel: panel, close: close, log: log, form: form, input: input, send: send };
  }

  // Текст відповіді: **жирний** стає <strong>, усе інше - звичайний текст (переноси рядків зберігає CSS)
  function fillText(node, text) {
    String(text).split(/(\*\*[^*]+\*\*)/g).forEach(function (part) {
      if (!part) return;
      if (/^\*\*[^*]+\*\*$/.test(part)) {
        node.appendChild(el("strong", "", part.slice(2, -2)));
      } else {
        node.appendChild(document.createTextNode(part));
      }
    });
  }

  function init() {
    var ui = build();

    function addMessage(text, who) {
      var msg = el("div", "chat-msg chat-msg-" + who);
      var sr = el("span", "sr-only", who === "user" ? "Ви: " : "Помічник: ");
      msg.appendChild(sr);
      fillText(msg, text);
      ui.log.appendChild(msg);
      ui.log.scrollTop = ui.log.scrollHeight;
      return msg;
    }

    function setBusy(state) {
      busy = state;
      ui.send.disabled = state;
      ui.log.setAttribute("aria-busy", state ? "true" : "false");
    }

    function showTyping() {
      var t = el("div", "chat-typing");
      t.appendChild(el("span", "sr-only", "Помічник готує відповідь..."));
      for (var i = 0; i < 3; i++) {
        var dot = el("span", "chat-dot");
        dot.setAttribute("aria-hidden", "true");
        t.appendChild(dot);
      }
      ui.log.appendChild(t);
      ui.log.scrollTop = ui.log.scrollHeight;
      return t;
    }

    function open() {
      ui.panel.hidden = false;
      ui.toggle.setAttribute("aria-expanded", "true");
      ui.input.focus();
    }

    function close(returnFocus) {
      ui.panel.hidden = true;
      ui.toggle.setAttribute("aria-expanded", "false");
      if (returnFocus) ui.toggle.focus();
    }

    async function ask(text) {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT);
      try {
        var response = await fetch(CHAT_API_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: text, history: history.slice(-MAX_HISTORY) }),
          signal: controller.signal
        });
        var data = null;
        try { data = await response.json(); } catch (e) { data = null; }
        if (response.status === 429) return { error: BUSY_TEXT };
        if (response.ok && data && typeof data.reply === "string" && data.reply.trim()) {
          return { reply: data.reply };
        }
        return { error: ERROR_TEXT };
      } catch (e) {
        return { error: ERROR_TEXT };
      } finally {
        clearTimeout(timer);
      }
    }

    async function submit(event) {
      event.preventDefault();
      if (busy) return;
      var text = ui.input.value.trim();
      if (!text) return;
      if (text.length > MAX_MESSAGE) text = text.slice(0, MAX_MESSAGE);

      addMessage(text, "user");
      ui.input.value = "";
      setBusy(true);
      var typing = showTyping();

      var result = await ask(text);
      typing.remove();
      if (result.reply) {
        addMessage(result.reply, "bot");
        history.push({ role: "user", text: text });
        history.push({ role: "model", text: result.reply });
        history = history.slice(-MAX_HISTORY);
      } else {
        addMessage(result.error, "bot").classList.add("chat-msg-error");
      }
      setBusy(false);
      ui.input.focus();
    }

    addMessage(GREETING, "bot");

    ui.toggle.addEventListener("click", function () {
      if (ui.panel.hidden) open(); else close(false);
    });
    ui.close.addEventListener("click", function () { close(true); });
    ui.form.addEventListener("submit", submit);

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !ui.panel.hidden) close(true);
    });

    // Клік поза чатом закриває панель (як у довіднику)
    document.addEventListener("click", function (event) {
      if (!ui.panel.hidden && !ui.root.contains(event.target)) close(false);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
