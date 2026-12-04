const DAY_MS = 86_400_000;
const panel = document.querySelector("[data-stay-selector]");
if (panel) mount(panel);

function mount(panel) {
  const input = panel.querySelector("[name=arrival]");
  const output = panel.querySelector("[name=departure]");
  const copy = panel.querySelector("button");
  const feedback = panel.querySelector("[data-stay-status]");
  const offer = panel.querySelector("[data-stay-quote]");
  const fallback = panel.querySelector("textarea");
  const words = panel.dataset;
  const locale = document.documentElement.lang;
  // Chromium ICU builds can report az while falling back to English separators.
  // German uses the same number grouping, decimal separator, and currency placement as Azerbaijani.
  const currencyLocale = locale === "az" ? "de" : locale;
  const currency = new Intl.NumberFormat(currencyLocale, { style: "currency", currency: "AZN" });
  const dateLabel = new Intl.DateTimeFormat(document.documentElement.lang, {
    dateStyle: "medium", timeZone: "UTC",
  });
  let request;
  let available = new Set();
  let departures = new Set();

  function options(select, dates, selected) {
    select.options.length = 1;
    for (const date of dates) select.add(new Option(dateLabel.format(new Date(date)), date));
    select.value = dates.includes(selected) ? selected : "";
    select.disabled = dates.length === 0;
  }

  function offerDepartures(arrival, selected) {
    const dates = [];
    for (let date = arrival; date && available.has(date);) {
      date = addDay(date);
      if (departures.has(date)) dates.push(date);
    }
    options(output, dates, selected);
  }

  async function refresh() {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const { signal } = controller;
    const arrival = input.value;
    const departure = output.value;
    feedback.textContent = words.loading;
    offer.textContent = "";
    copy.disabled = true;
    fallback.hidden = true;

    try {
      const { from, to } = bookingWindow();
      const query = new URLSearchParams({ from, to });
      const response = await fetch(`${words.staySelector}/availability?${query}`, {
        cache: "no-store", credentials: "omit", signal,
      });
      if (!response.ok) throw new Error("availability_unavailable");
      const { data } = await response.json();
      if (signal.aborted) return null;
      available = new Set(data.available_nights);
      departures = new Set(data.valid_departures);
      options(input, [...available], arrival);
      offerDepartures(input.value, departure);

      if ((arrival && !input.value) || (departure && !output.value)) {
        feedback.textContent = words.changed;
        return null;
      }
      feedback.textContent = available.size ? "" : words.empty;
      if (!input.value || !output.value) return null;

      const check_in = input.value;
      const check_out = output.value;
      const nights = (Date.parse(check_out) - Date.parse(check_in)) / DAY_MS;
      if (words.price === "true") {
        const price = await fetch(`${words.staySelector}/quote`, {
          method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", credentials: "omit",
          body: JSON.stringify({ check_in, check_out }), signal,
        });
        if (signal.aborted) return null;
        if (price.status === 409) {
          output.value = "";
          feedback.textContent = words.changed;
          return null;
        }
        if (price.status === 404) {
          feedback.textContent = words.noPrice;
          return null;
        }
        if (!price.ok) throw new Error("quote_unavailable");
        const { data: quote } = await price.json();
        if (signal.aborted) return null;
        if (quote.check_in !== check_in || quote.check_out !== check_out || quote.nights !== nights ||
            !Number.isSafeInteger(quote.total_minor) || quote.total_minor < 0 ||
            quote.currency !== "AZN" || quote.creates_reservation !== false) throw new Error("quote_invalid");
        offer.textContent = `${words.total} ${formatTotal(quote.total_minor, currency, locale)}`;
      }
      copy.disabled = false;
      return { check_in, check_out, nights };
    } catch {
      if (!signal.aborted) {
        options(input, [], "");
        options(output, [], "");
        feedback.textContent = words.unavailable;
      }
      return null;
    }
  }

  input.addEventListener("change", () => {
    offerDepartures(input.value, "");
    void refresh();
  });
  output.addEventListener("change", () => { void refresh(); });
  window.addEventListener("focus", () => { void refresh(); });
  copy.addEventListener("click", async () => {
    const stay = await refresh();
    if (!stay) return;
    const title = document.querySelector("h1").textContent;
    const message = [
      title, new URL(location.pathname, location.origin).href,
      `${words.checkIn} ${stay.check_in}`, `${words.checkOut} ${stay.check_out}`,
      `${words.nights} ${stay.nights}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(message);
      feedback.textContent = words.copied;
    } catch {
      fallback.hidden = false;
      fallback.value = message;
      fallback.focus();
      fallback.select();
      feedback.textContent = words.copyUnavailable;
    }
  });
  panel.hidden = false;
  void refresh();
}

function formatTotal(minor, currency, locale) {
  const amount = BigInt(minor);
  const fraction = String(amount % 100n).padStart(2, "0");
  return currency.formatToParts(amount / 100n)
    .map((part) => {
      if (part.type === "fraction") return fraction;
      if (part.type === "currency" && locale === "az") return "₼";
      return part.value;
    })
    .join("");
}

function bookingWindow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Baku", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const value = (name) => parts.find((part) => part.type === name).value;
  const year = Number(value("year"));
  const month = Number(value("month"));
  const day = Number(value("day"));
  const lastDay = new Date(Date.UTC(year + 1, month, 0)).getUTCDate();
  const end = new Date(Date.UTC(year + 1, month - 1, Math.min(day, lastDay)));
  return { from: `${value("year")}-${value("month")}-${value("day")}`, to: end.toISOString().slice(0, 10) };
}

function addDay(date) {
  return new Date(Date.parse(date) + DAY_MS).toISOString().slice(0, 10);
}
