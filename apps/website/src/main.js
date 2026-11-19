import "./style.css";
import "./web-entry.js";
import { initPlayground } from "./playground.js";
import { mountDeviceRelay } from "./device-relay.js";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);
const $ = (selector) => document.querySelector(selector);
const reducedQuery = matchMedia("(prefers-reduced-motion: reduce)");
let motionPaused = reducedQuery.matches;
try {
  motionPaused ||= localStorage.getItem("tormie:website:motion") === "paused";
} catch {}
let deviceRelay;
let playground;
let motionContext;
const motionButton = $(".motion-toggle");
function readingPosition(resizing = false) {
  const relayPosition = deviceRelay?.getReadingPosition(resizing);
  if (relayPosition != null) return () => deviceRelay.restoreReadingPosition(relayPosition);
  const filmPosition = playground?.getReadingPosition(resizing);
  if (filmPosition != null) return () => playground.restoreReadingPosition(filmPosition);
  const section = [...document.querySelectorAll('.principles-section,.access-section')].find(el => {
    const r = el.getBoundingClientRect(); return r.top < innerHeight * .6 && r.bottom > innerHeight * .3;
  });
  if (!section) return null;
  const top = section.getBoundingClientRect().top;
  return () => scrollBy({top: section.getBoundingClientRect().top - top, behavior: 'instant'});
}
function applyMotion() {
  const restorePosition = readingPosition();
  document.body.classList.toggle("motion-paused", motionPaused);
  motionButton.setAttribute("aria-pressed", String(motionPaused));
  motionButton.setAttribute(
    "aria-label",
    motionPaused ? "Enable animations" : "Pause animations",
  );
  deviceRelay?.setPaused(motionPaused);
  playground?.setPaused(motionPaused);
  restorePosition?.();
  motionContext?.revert();
  motionContext = null;
  if (motionPaused) return;
  motionContext = gsap.context(() => {
    for (const section of document.querySelectorAll(
      ".principles-section, .access-section",
    )) {
      gsap.from(
        section.querySelectorAll(
          "h2, .section-topline, .capture-copy > p, .principles-list",
        ),
        {
          y: 20,
          opacity: 0.7,
          duration: 0.8,
          stagger: 0.08,
          ease: "power2.out",
          scrollTrigger: { trigger: section, start: "top 83%", once: true },
          clearProps: "all",
        },
      );
    }
  });
}
motionButton.addEventListener("click", () => {
  motionPaused = !motionPaused;
  try {
    localStorage.setItem(
      "tormie:website:motion",
      motionPaused ? "paused" : "enabled",
    );
  } catch {}
  applyMotion();
});
reducedQuery.addEventListener("change", () => {
  motionPaused = reducedQuery.matches;
  applyMotion();
});
applyMotion();
playground = initPlayground($("#playground"), { paused: motionPaused });
deviceRelay = mountDeviceRelay($("#why"), { paused: motionPaused });
window.addEventListener('resize', () => {
  const restorePosition = readingPosition(true);
  playground?.resize();
  deviceRelay?.resize();
  restorePosition?.();
});

const form = $("#access-form");
const submitButton = form.querySelector('button[type="submit"]');
submitButton.disabled = false;
let applicationInFlight = false;
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (applicationInFlight || !form.reportValidity()) return;
  const data = new FormData(form);
  const email = String(data.get("email") || "").trim();
  const consent = data.get("consent") === "on";
  const status = $("#access-status");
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
    submitButton.querySelector("span:first-child").textContent =
      "Request received";
  } catch (error) {
    status.classList.add("is-error");
    status.textContent =
      error.name === "TimeoutError"
        ? "The connection took too long. Your application may have arrived; retrying is safe."
        : error.message ||
          "We couldn’t reach the application service. Please try again.";
  } finally {
    applicationInFlight = false;
    submitButton.disabled = false;
  }
});
form.querySelector("#email").addEventListener("input", () => {
  if (!applicationInFlight) {
    submitButton.querySelector("span:first-child").textContent =
      "Request an invite";
    $("#access-status").textContent = "";
  }
});
$("#year").textContent = String(new Date().getFullYear());
window.addEventListener("pagehide", () => {
  deviceRelay?.suspend();
  playground?.suspend();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    deviceRelay?.resume();
    playground?.resume();
  }
});
