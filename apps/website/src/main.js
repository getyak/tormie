import "./style.css";
import "./access.js";
import "./web-entry.css";
import { mountScrollStory } from "./scroll-story.js";
import { mountDeviceRelay } from "./device-relay.js";

const $ = (selector) => document.querySelector(selector);
const reducedQuery = matchMedia("(prefers-reduced-motion: reduce)");
let motionPaused = reducedQuery.matches;
try {
  motionPaused ||= localStorage.getItem("tormie:website:motion") === "paused";
} catch {}
let deviceRelay;
let playground;
const motionButton = $(".motion-toggle");
function readingPosition(resizing = false) {
  const relayPosition = deviceRelay?.getReadingPosition(resizing);
  if (relayPosition != null) return () => deviceRelay.restoreReadingPosition(relayPosition);
  const filmPosition = playground?.getReadingPosition(resizing);
  if (filmPosition != null) return () => playground.restoreReadingPosition(filmPosition);
  return null;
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
playground = mountScrollStory($("#playground"), { paused: motionPaused });
deviceRelay = mountDeviceRelay($("#why"), { paused: motionPaused });
window.addEventListener('resize', () => {
  const restorePosition = readingPosition(true);
  playground?.resize();
  deviceRelay?.resize();
  restorePosition?.();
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
