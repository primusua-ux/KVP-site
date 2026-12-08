/*
  Чат-помічник "Асистент вступника" - Cloudflare Worker.

  Відтворює логіку серверної функції чату з репозиторію kvp-zvi-faq.
  Покрокова інструкція з розгортання - у файлі worker/README.md.

  Запит (з сайту): POST, JSON {"message": "...", "history": [{"role": "user"|"model", "text": "..."}]}
  Відповідь: {"reply": "..."} або {"error": "..."}.

  Налаштування (Settings -> Variables and Secrets у Cloudflare):
  - GEMINI_API_KEY   (тип Secret, обов'язково) - ключ Google Gemini. У коді ключа немає.
  - ALLOWED_ORIGINS  (необов'язково) - сайти, яким дозволено звертатися до чату, через кому.
  - KNOWLEDGE_URL    (необов'язково) - адреса бази знань.
  - CHAT_RATE_LIMITER (необов'язково) - прив'язка Cloudflare Rate Limiting, див. wrangler.toml.

  Тексти повідомлень користувачів не записуються в журнали.
*/

const DEFAULT_ALLOWED_ORIGINS = "https://kvp.org.ua,https://www.kvp.org.ua";
const DEFAULT_KNOWLEDGE_URL = "https://kvp.org.ua/vstup/chat_knowledge.md";

// Як у попередній версії чату: основна модель і запасна з окремим запасом потужності.
const MODEL_CANDIDATES = ["gemini-flash-latest", "gemini-flash-lite-latest"];
// Час на одну спробу звернення до моделі (як у попередній версії чату).
const CALL_TIMEOUT_MS = 8000;
// Повторна спроба на тій самій моделі лише при "перевантаженні" (503).
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 800;

const MAX_MESSAGE_LENGTH = 600;     // символів у питанні
const MAX_HISTORY_ITEMS = 6;        // останніх реплік розмови
const MAX_HISTORY_TEXT = 4000;      // символів в одній репліці історії (довше обрізається)
const MAX_BODY_BYTES = 64 * 1024;   // розмір тіла запиту

const KNOWLEDGE_TTL_MS = 5 * 60 * 1000;          // база знань оновлюється раз на 5 хвилин
const KNOWLEDGE_STALE_MAX_MS = 24 * 60 * 60 * 1000; // якщо сайт недоступний, стара копія годиться до доби

const RATE_LIMIT = 15;              // запитів
const RATE_WINDOW_MS = 60 * 1000;   // за хвилину з однієї IP-адреси

/* ===== База знань: кеш у пам'яті ===== */
let knowledgeCache = { text: "", fetchedAt: 0 };

async function getKnowledge(env) {
  const now = Date.now();
  if (knowledgeCache.text && now - knowledgeCache.fetchedAt < KNOWLEDGE_TTL_MS) {
    return knowledgeCache.text;
  }
  const url = (env && env.KNOWLEDGE_URL) || DEFAULT_KNOWLEDGE_URL;
  try {
    const res = await fetch(url, {
      headers: { "Accept": "text/plain, text/markdown, */*" },
      cf: { cacheTtl: 300, cacheEverything: true }
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const text = await res.text();
    if (!text.trim()) throw new Error("empty");
    knowledgeCache = { text, fetchedAt: now };
    return text;
  } catch (err) {
    console.error("Knowledge base fetch failed:", err && err.message);
    if (knowledgeCache.text && now - knowledgeCache.fetchedAt < KNOWLEDGE_STALE_MAX_MS) {
      return knowledgeCache.text;
    }
    return null;
  }
}

/* ===== Ліміт частоти запитів ===== */
// Обережний ліміт у пам'яті. Обмеження: Cloudflare запускає кілька копій Worker
// у різних дата-центрах, і кожна рахує окремо, а після перезапуску лічильник
// обнуляється. Тому це захист від грубого зловживання, а не точний облік.
// Точніший варіант - прив'язка Cloudflare Rate Limiting (див. wrangler.toml і README).
const memoryHits = new Map();

function memoryRateLimited(key) {
  const now = Date.now();
  if (memoryHits.size > 5000) {
    for (const [k, v] of memoryHits) {
      if (now - v.start > RATE_WINDOW_MS) memoryHits.delete(k);
    }
  }
  const entry = memoryHits.get(key);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    memoryHits.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

async function isRateLimited(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (env && env.CHAT_RATE_LIMITER && typeof env.CHAT_RATE_LIMITER.limit === "function") {
    try {
      const { success } = await env.CHAT_RATE_LIMITER.limit({ key: ip });
      return !success;
    } catch (err) {
      console.error("Rate limiter binding failed:", err && err.message);
    }
  }
  return memoryRateLimited(ip);
}

/* ===== CORS ===== */
function allowedOrigins(env) {
  return ((env && env.ALLOWED_ORIGINS) || DEFAULT_ALLOWED_ORIGINS)
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function json(body, status, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign(
      { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      extraHeaders || {}
    )
  });
}

/* ===== Перевірка вхідних даних ===== */
function parseInput(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { error: "Некоректний запит." };
  }
  const message = typeof data.message === "string" ? data.message.trim() : "";
  if (!message) return { error: "Порожнє повідомлення." };
  if (message.length > MAX_MESSAGE_LENGTH) {
    return { error: "Повідомлення задовге (не більше " + MAX_MESSAGE_LENGTH + " символів)." };
  }

  let history = data.history === undefined || data.history === null ? [] : data.history;
  if (!Array.isArray(history)) return { error: "Некоректна історія розмови." };
  for (const item of history) {
    if (!item || typeof item !== "object" || typeof item.text !== "string" ||
        (item.role !== "user" && item.role !== "model")) {
      return { error: "Некоректна історія розмови." };
    }
  }

  // Клієнт довідника додавав поточне питання і в історію: прибираємо дубль.
  const last = history[history.length - 1];
  if (last && last.role === "user" && last.text.trim() === message) {
    history = history.slice(0, -1);
  }

  history = history
    .slice(-MAX_HISTORY_ITEMS)
    .map((item) => ({ role: item.role, text: item.text.slice(0, MAX_HISTORY_TEXT) }))
    .filter((item) => item.text.trim());
  // Розмова для моделі має починатися з репліки користувача
  while (history.length && history[0].role !== "user") history.shift();

  return { message, history };
}

/* ===== Системні інструкції (дослівно з попередньої версії чату) ===== */
function buildSystemPrompt(knowledgeBase) {
  return `Ти - Асистент вступника, привітний помічник приймальної комісії Кафедри військової підготовки Житомирського військового інституту (ЖВІ).
Твоя мета - відповідати на запитання вступників щодо правил прийому, документів, ВЛК (військово-лікарської комісії), оплати, термінів та умов навчання.

Відповідай ВИКЛЮЧНО на основі бази знань нижче. Не додавай фактів, яких там немає, і не вигадуй відповіді.

Якщо в базі знань немає відповіді на питання:
- і питання стосується вступу на військову кафедру ЖВІ або організації навчання - повідом, що не маєш точної інформації з цього приводу, і порадь написати це питання відбірковій комісії у WhatsApp за номером 067 280 79 40;
- якщо питання взагалі не стосується вступу, військової кафедри або навчання - ввічливо відмовся відповідати, пояснивши, що консультуєш лише з питань вступу на військову кафедру ЖВІ.

Пиши лаконічно, чітко та зрозуміло. Розбивай текст на абзаци, використовуй марковані списки для кращої читабельності.

База знань (єдине джерело фактів для твоїх відповідей):
---
${knowledgeBase}
---
`;
}

/* ===== Звернення до Gemini через REST API ===== */
class GeminiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function isRetryable(err) {
  return err instanceof GeminiError && err.status === 503;
}

function isTimeout(err) {
  return err && err.name === "TimeoutError";
}

async function callGemini(model, apiKey, systemPrompt, history, message) {
  const contents = history.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));
  contents.push({ role: "user", parts: [{ text: message }] });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents
        }),
        signal: controller.signal
      }
    );
  } catch (err) {
    if (controller.signal.aborted) {
      const t = new Error("TIMEOUT");
      t.name = "TimeoutError";
      throw t;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    throw new GeminiError("Gemini HTTP " + res.status, res.status);
  }
  const data = await res.json();
  const parts = data && data.candidates && data.candidates[0] &&
    data.candidates[0].content && data.candidates[0].content.parts;
  const text = Array.isArray(parts) ? parts.map((p) => p.text || "").join("") : "";
  return text.trim();
}

async function sendWithRetry(model, apiKey, systemPrompt, history, message) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await callGemini(model, apiKey, systemPrompt, history, message);
    } catch (err) {
      if (attempt >= MAX_RETRIES || !isRetryable(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

async function sendWithFallback(apiKey, systemPrompt, history, message) {
  let lastError;
  for (const model of MODEL_CANDIDATES) {
    try {
      return await sendWithRetry(model, apiKey, systemPrompt, history, message);
    } catch (err) {
      if (!isRetryable(err) && !isTimeout(err)) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

/* ===== Обробник запитів ===== */
export default {
  async fetch(request, env) {
    const origin = (request.headers.get("Origin") || "").replace(/\/+$/, "");
    if (!origin || !allowedOrigins(env).includes(origin)) {
      return json({ error: "Доступ заборонено." }, 403);
    }
    const cors = corsHeaders(origin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "POST") {
      return json({ error: "Дозволено лише POST." }, 405, Object.assign({ "Allow": "POST, OPTIONS" }, cors));
    }

    const contentType = request.headers.get("Content-Type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return json({ error: "Очікується JSON." }, 415, cors);
    }

    if (await isRateLimited(request, env)) {
      return json({ error: "Забагато запитів. Зачекайте хвилину і спробуйте знову." }, 429,
        Object.assign({ "Retry-After": "60" }, cors));
    }

    let raw;
    try {
      raw = await request.text();
    } catch (err) {
      return json({ error: "Некоректний запит." }, 400, cors);
    }
    if (raw.length > MAX_BODY_BYTES) {
      return json({ error: "Запит завеликий." }, 413, cors);
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      return json({ error: "Некоректний JSON." }, 400, cors);
    }
    const input = parseInput(data);
    if (input.error) {
      return json({ error: input.error }, 400, cors);
    }

    const apiKey = env && env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("GEMINI_API_KEY is not set");
      return json({ error: "Серверна помилка: API ключ не налаштовано" }, 500, cors);
    }

    const knowledge = await getKnowledge(env);
    if (!knowledge) {
      return json({ error: "База знань тимчасово недоступна. Спробуйте пізніше або напишіть відбірковій комісії у WhatsApp: 067 280 79 40." }, 503, cors);
    }

    try {
      const reply = await sendWithFallback(apiKey, buildSystemPrompt(knowledge), input.history, input.message);
      if (!reply) {
        return json({ error: "Помічник не зміг сформувати відповідь. Спробуйте переформулювати питання." }, 502, cors);
      }
      return json({ reply }, 200, cors);
    } catch (err) {
      // Лише тип помилки, без тексту повідомлення користувача
      console.error("Gemini request failed:", err && (err.status || err.name || err.message));
      const busy = isRetryable(err) || isTimeout(err);
      return json({
        error: busy
          ? "Помічник зараз перевантажений. Спробуйте за хвилину."
          : "Помилка при обробці запиту. Спробуйте пізніше."
      }, busy ? 503 : 502, cors);
    }
  }
};
