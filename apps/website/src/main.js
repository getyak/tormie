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
      ".capture-section, .demo-section, .principles-section, .access-section",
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
    gsap.from(".demo-workspace", {
      y: 65,
      scale: 0.96,
      duration: 1.2,
      ease: "power3.out",
      scrollTrigger: {
        trigger: ".demo-workspace",
        start: "top 88%",
        once: true,
      },
      clearProps: "transform",
    });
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
playground = initPlayground($("#playground"), { onExample: key => {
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

const records = {
  walk: {
    title: "The long way home",
    original:
      "I took the long way home today. No headphones, no shortcut. The light on the buildings was worth the extra fifteen minutes.",
    question: "What felt different about today?",
    answer:
      "You gave yourself a little unclaimed time. It might be the slower pace, or simply noticing something you normally walk past. Does that feel true to you?",
  },
  work: {
    title: "Before the noise",
    original:
      "An hour in the morning before I open messages. Just a notebook, a window, and one thing I actually want to make. I would like more days to start this way.",
    question: "What am I making room for?",
    answer:
      "There’s a small boundary in this note: a little time for your own attention before anyone else needs it. The notebook seems less like a system and more like permission to begin.",
  },
  make: {
    title: "Making something small",
    original:
      "Made a tiny paper bird with my niece. Completely uneven wings. We spent an hour making it fly from the kitchen table. I forgot to look at my phone.",
    question: "What would I like to keep from this?",
    answer:
      "Maybe the uneven wings belong in the memory too. You made something together, and it didn’t need to turn out perfectly to take up the whole afternoon. I could be reading too much into it — you get to decide.",
  },
};
const corrections = new Map();
let activeRecord = "walk";
function renderRecord(key) {
  activeRecord = key;
  const record = records[key];
  $("#demo-original").textContent = record.original;
  $("#demo-question").textContent = record.question;
  $("#demo-answer").textContent = corrections.get(key) || record.answer;
  $("#correction-form").hidden = true;
  $("#demo-notice").textContent = corrections.has(key)
    ? "Your local example correction is kept. The original is unchanged."
    : "";
  $("#demo-conversation").setAttribute("aria-labelledby", `record-${key}`);
  for (const tab of document.querySelectorAll("[data-record]")) {
    const selected = tab.dataset.record === key;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  if (!motionPaused)
    gsap.fromTo(
      ".conversation-content > :not(form)",
      { opacity: 0.45, y: 6 },
      { opacity: 1, y: 0, duration: 0.35, stagger: 0.025, clearProps: "all" },
    );
}
for (const tab of document.querySelectorAll("[data-record]"))
  tab.addEventListener("click", () => renderRecord(tab.dataset.record));
keyboardTabs("[data-record]", true, (tab) => renderRecord(tab.dataset.record));
renderRecord("walk");
const sourceDialog = $("#source-dialog");
for (const button of document.querySelectorAll("[data-open-source]"))
  button.addEventListener("click", () => {
    $("#source-title").textContent = records[activeRecord].title;
    $("#source-text").textContent = records[activeRecord].original;
    sourceDialog.showModal();
  });
$("#close-source").addEventListener("click", () => sourceDialog.close());
sourceDialog.addEventListener("click", (event) => {
  if (event.target === sourceDialog) {
    const box = sourceDialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    )
      sourceDialog.close();
  }
});
$("#correct-demo").addEventListener("click", () => {
  $("#correction-form").hidden = false;
  $("#correction").setCustomValidity("");
  $("#correction").value =
    corrections.get(activeRecord) || records[activeRecord].answer;
  $("#correction").focus();
});
$("#cancel-correction").addEventListener("click", () => {
  $("#correction-form").hidden = true;
  $("#correct-demo").focus();
});
$("#correction-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const value = $("#correction").value.trim();
  if (!value) {
    $("#correction").setCustomValidity("Add a correction, or choose Cancel.");
    $("#correction").reportValidity();
    return;
  }
  corrections.set(activeRecord, value);
  renderRecord(activeRecord);
  $("#correct-demo").focus();
});
$("#correction").addEventListener("input", () =>
  $("#correction").setCustomValidity(""),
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
