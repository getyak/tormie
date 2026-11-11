import "./style.css";
import { initPlayground } from "./playground.js";
import { initIPhoneShowcase } from "./iphone.js";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);
const $ = (selector) => document.querySelector(selector);
const reducedQuery = matchMedia("(prefers-reduced-motion: reduce)");
let motionPaused = reducedQuery.matches;
try {
  motionPaused ||= localStorage.getItem("tormie:website:motion") === "paused";
} catch {}
let scene;
let phoneExperience;
let playground;
let selectedSceneMode = "capture";
let motionContext;
const motionButton = $(".motion-toggle");
function applyMotion() {
  document.body.classList.toggle("motion-paused", motionPaused);
  motionButton.setAttribute("aria-pressed", String(motionPaused));
  motionButton.setAttribute(
    "aria-label",
    motionPaused ? "Enable animations" : "Pause animations",
  );
  scene?.setPaused(motionPaused);
  phoneExperience?.setPaused(motionPaused);
  playground?.setPaused(motionPaused);
  motionContext?.revert();
  motionContext = null;
  if (motionPaused) return;
  motionContext = gsap.context(() => {
    gsap.from(".hero-copy > *", {
      y: 23,
      opacity: 0,
      stagger: 0.1,
      duration: 0.9,
      ease: "power3.out",
      clearProps: "all",
    });
    gsap.from(".floating-thought", {
      y: 50,
      rotation: -4,
      opacity: 0,
      delay: 0.35,
      duration: 1.4,
      ease: "power3.out",
      clearProps: "opacity",
    });
    gsap.to(".floating-thought", {
      y: -18,
      rotation: 1,
      scrollTrigger: {
        trigger: ".hero",
        start: "top top",
        end: "bottom top",
        scrub: 1.2,
      },
    });
    for (const section of document.querySelectorAll(
      ".capture-section, .principles-section, .access-section",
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
  if (!motionPaused && !scene) loadScene();
});
reducedQuery.addEventListener("change", () => {
  motionPaused = reducedQuery.matches;
  applyMotion();
});
applyMotion();
function mountPhoneExperience() {
  if (!phoneExperience)
    phoneExperience = initIPhoneShowcase($("#iphone-stage"), {
      paused: motionPaused,
    });
}
mountPhoneExperience();
let sceneLoading = false;
let sceneEpoch = 0;
async function loadScene() {
  if (sceneLoading || scene) return;
  sceneLoading = true;
  const epoch = sceneEpoch;
  try {
    const { initScene } = await import("./scene.js");
    if (epoch !== sceneEpoch || document.hidden) return;
    scene = initScene($("#hero-scene"), { reducedMotion: motionPaused, onSelect: index => {
      playground?.selectCase(["walk", "read", "make", "walk"][index]);
      $("#playground").scrollIntoView({ behavior: motionPaused ? "instant" : "smooth" });
    } });
    scene?.setMode(selectedSceneMode);
    scene?.setPaused(motionPaused);
  } catch {
    $("#hero-scene").dataset.sceneFallback = "true";
  } finally {
    if (epoch === sceneEpoch) sceneLoading = false;
  }
}
if (!motionPaused) {
  if ("requestIdleCallback" in window)
    requestIdleCallback(loadScene, { timeout: 1200 });
  else setTimeout(loadScene, 300);
}
function selectSceneMode(mode) {
  selectedSceneMode = mode;
  for (const control of document.querySelectorAll("[data-scene-mode]")) control.setAttribute("aria-pressed", String(control.dataset.sceneMode === mode));
  $("#scene-description").textContent = ({ capture: "A thought has a place to land.", connect: "Separate moments. A thread you can follow.", return: "The original is always here to return to." })[mode];
  scene?.setMode(mode);
}
playground = initPlayground($("#playground"), { paused: motionPaused, onExample: key => {
  selectSceneMode(key === "walk" ? "capture" : key === "read" ? "return" : "connect");
} });
for (const button of document.querySelectorAll("[data-scene-mode]")) button.addEventListener("click", async () => {
  selectSceneMode(button.dataset.sceneMode);
  if (!scene && !motionPaused) await loadScene();
  scene?.setMode(selectedSceneMode);
});
for (const link of document.querySelectorAll("[data-open-mac]")) link.addEventListener("click", () => $("#platform-mac").click());
const heroScene = $("#hero-scene");
$(".scene-action").addEventListener("click", async () => {
  if (!scene && !motionPaused) await loadScene();
  scene?.setMode("hello");
  if (!motionPaused) {
    gsap.fromTo(
      ".scene-action-icon",
      { rotation: 0 },
      {
        rotation: 180,
        duration: 0.8,
        ease: "power3.out",
        clearProps: "transform",
      },
    );
    gsap.fromTo(
      ".scene-fallback",
      { y: 0 },
      { y: -14, yoyo: true, repeat: 1, duration: 0.3 },
    );
  }
});
ScrollTrigger.create({
  trigger: ".hero",
  start: "top top",
  end: "bottom top",
  onUpdate: (self) => {
    if (!motionPaused) scene?.setProgress(self.progress);
  },
});

const heights = [
  8, 12, 16, 8, 20, 26, 14, 18, 11, 22, 17, 26, 14, 8, 19, 23, 10, 17, 8, 13,
  21, 16, 9, 18, 12, 8, 16, 20,
];
const waveform = heights
  .map((height, i) => `<i style="--height:${height}px;--i:${i}"></i>`)
  .join("");
const captureExamples = {
  voice: `<span class="derived-caption">Illustrative transcript · original audio below</span><p class="voice-copy">I took the long way home today.<br>The light was worth it.</p><div class="audio-player"><button type="button" class="play-audio" aria-label="Play synthetic example voice note"><svg viewBox="0 0 10 12" aria-hidden="true"><path d="m1 1 8 5-8 5Z" fill="currentColor"/></svg></button><div class="waveform" aria-hidden="true">${waveform}</div><span class="audio-time">0:03</span></div>`,
  text: `<p class="text-example">Maybe a good day doesn’t need to be a productive one.<br><br>Sometimes it’s enough to notice the light.</p>`,
  photo: `<div class="photo-example"><svg viewBox="0 0 420 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#e2e9cf"/><stop offset="1" stop-color="#b6c6a4"/></linearGradient></defs><path fill="url(#sky)" d="M0 0h420v200H0z"/><circle cx="310" cy="58" r="30" fill="#f4efce"/><path fill="#a4b88c" d="M0 130 80 86l130 62 100-47 110 25v74H0Z"/><path fill="#718d66" d="m0 169 100-51 110 59 90-40 120 36v27H0Z"/><path fill="#496646" d="m0 190 80-21 140 26 110-33 90 25v13H0Z"/><path stroke="#eff0d7" stroke-width="4" fill="none" d="m130 200 43-24-12-14 34-16"/></svg><p>Some light I wanted to keep.</p></div><span class="derived-caption">Illustrative image · not a personal photograph</span>`,
};
const sampleAudio = new Audio("/assets/sample-note.mp3");
sampleAudio.preload = "none";
function stopAudio() {
  sampleAudio.pause();
  sampleAudio.currentTime = 0;
  $(".waveform")?.classList.remove("is-playing");
  const button = $(".play-audio");
  if (button) {
    button.setAttribute("aria-label", "Play synthetic example voice note");
    button.innerHTML =
      '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="m1 1 8 5-8 5Z" fill="currentColor"/></svg>';
  }
}
function renderCapture(mode) {
  stopAudio();
  phoneExperience?.setMode(mode);
  for (const tab of document.querySelectorAll("[data-capture]")) {
    const selected = tab.dataset.capture === mode;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  $("#capture-example").setAttribute("aria-labelledby", `capture-${mode}`);
  $("#capture-body").innerHTML = captureExamples[mode];
  if (mode === "voice")
    $(".play-audio").addEventListener("click", async () => {
      if (!sampleAudio.paused) {
        stopAudio();
        return;
      }
      try {
        await sampleAudio.play();
        $(".waveform")?.classList.add("is-playing");
        $(".play-audio").setAttribute(
          "aria-label",
          "Pause synthetic example voice note",
        );
        $(".play-audio").innerHTML =
          '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M1 1h2v10H1zm6 0h2v10H7z" fill="currentColor"/></svg>';
      } catch {
        const label = $(".audio-time");
        if (label) label.textContent = "Audio unavailable";
      }
    });
  scene?.setMode(
    mode === "voice" ? "capture" : mode === "text" ? "connect" : "return",
  );
}
sampleAudio.addEventListener("ended", stopAudio);
renderCapture("voice");
for (const tab of document.querySelectorAll("[data-capture]"))
  tab.addEventListener("click", () => renderCapture(tab.dataset.capture));
function keyboardTabs(selector, vertical, select) {
  const tabs = [...document.querySelectorAll(selector)];
  tabs.forEach((tab, i) =>
    tab.addEventListener("keydown", (event) => {
      const next = vertical ? "ArrowDown" : "ArrowRight";
      const previous = vertical ? "ArrowUp" : "ArrowLeft";
      let index;
      if (event.key === next) index = (i + 1) % tabs.length;
      else if (event.key === previous)
        index = (i + tabs.length - 1) % tabs.length;
      else if (event.key === "Home") index = 0;
      else if (event.key === "End") index = tabs.length - 1;
      else return;
      event.preventDefault();
      tabs[index].focus();
      select(tabs[index]);
    }),
  );
}
for (const button of document.querySelectorAll("[data-phone-capture]")) {
  button.addEventListener("click", () =>
    renderCapture(button.dataset.phoneCapture),
  );
}
keyboardTabs("[data-capture]", false, (tab) =>
  renderCapture(tab.dataset.capture),
);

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
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopAudio();
  else if (!motionPaused && !scene) loadScene();
});
$("#year").textContent = String(new Date().getFullYear());
window.addEventListener("pagehide", () => {
  stopAudio();
  phoneExperience?.dispose();
  phoneExperience = null;
  sceneEpoch++;
  scene?.dispose();
  scene = null;
  sceneLoading = false;
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    mountPhoneExperience();
    if (!motionPaused) loadScene();
  }
});
