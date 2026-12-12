const $ = (selector) => document.querySelector(selector);
const form = $("#access-form");
const submitButton = form.querySelector('button[type="submit"]');
submitButton.disabled = false;
const submitLabel = submitButton.querySelector("span:first-child");
const initialLabel = submitLabel.textContent;
let applicationInFlight = false;
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (applicationInFlight || !form.reportValidity()) return;
  const data = new FormData(form);
  const email = String(data.get("email") || "").trim();
  const consent = data.get("consent") === "on";
  const status = $("#access-status");
  const fields = [form.elements.email, form.elements.consent];
  for (const field of fields) field.disabled = true;
  applicationInFlight = true;
  submitButton.disabled = true;
  status.classList.remove("is-error");
  status.textContent = "Saving your application…";
  try {
    const response = await fetch("/api/early-access", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        email,
        consent,
        website: String(data.get("website") || ""),
      }),
      signal: AbortSignal.timeout(15000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true) {
      if (response.status === 429)
        throw new Error(
          "A few too many attempts. Please come back in an hour.",
        );
      if (response.status === 400)
        throw new Error("Please check your email and consent, then try again.");
      throw new Error(
        "Your application could not be confirmed. Please try again.",
      );
    }
    status.textContent =
      "You’re on the list. We’ll be in touch when an invitation is available.";
    form.reset();
    submitLabel.textContent = "Request received";
  } catch (error) {
    status.classList.add("is-error");
    const unavailable = "We couldn’t reach the application service. Please try again.";
    if (error.name === "TimeoutError") {
      status.textContent = "The connection took too long. Your application may have arrived. Retrying is safe.";
    } else {
      status.textContent = error instanceof TypeError ? unavailable : error.message || unavailable;
    }
  } finally {
    for (const field of fields) field.disabled = false;
    applicationInFlight = false;
    submitButton.disabled = false;
  }
});
form.querySelector("#email").addEventListener("input", () => {
  if (!applicationInFlight) {
    submitLabel.textContent = initialLabel;
    $("#access-status").textContent = "";
  }
});
