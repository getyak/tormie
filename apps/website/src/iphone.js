import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);

/** A DOM device keeps its examples readable without WebGL or motion. */
export function initIPhoneShowcase(stage, { paused = false } = {}) {
  if (!stage) return { setPaused() {}, setMode() {}, dispose() {} };
  const lift = stage.querySelector(".iphone-lift");
  const tilt = stage.querySelector(".iphone-tilt");
  const back = stage.querySelector(".phone-paper-back");
  const front = stage.querySelector(".phone-paper-front");
  const ground = stage.querySelector(".iphone-ground");
  const panel = stage.querySelector("#capture-body");
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const smallScreen = matchMedia("(max-width: 760px)");
  let disposed = false;
  let context;
  let pointerX;
  let pointerY;
  const quiet = () => paused || document.hidden;

  function clearMotion() {
    context?.revert();
    context = undefined;
    pointerX?.tween?.kill();
    pointerY?.tween?.kill();
    pointerX = pointerY = undefined;
    gsap.killTweensOf(tilt);
    gsap.killTweensOf(panel);
    gsap.set(tilt, { clearProps: "transform" });
    gsap.set(panel, { clearProps: "transform,opacity" });
  }

  function buildMotion() {
    clearMotion();
    if (disposed || quiet()) return;
    context = gsap.context(() => {
      const compact = smallScreen.matches;
      const story = gsap.timeline({
        scrollTrigger: {
          trigger: stage,
          start: "top 92%",
          end: "center 42%",
          scrub: 0.65,
        },
      });
      story.fromTo(
        lift,
        {
          y: compact ? 36 : 68,
          rotationX: compact ? 8 : 12,
          rotationY: compact ? -13 : -24,
          rotationZ: compact ? 3 : 10,
          scale: compact ? 0.97 : 0.94,
        },
        {
          y: 0,
          rotationX: 0,
          rotationY: compact ? -2 : -5,
          rotationZ: compact ? -1 : -2,
          scale: 1,
          duration: 1,
          ease: "none",
        },
        0,
      );
      story.fromTo(
        back,
        { y: 23, rotation: -17 },
        { y: -11, rotation: -11, duration: 1, ease: "none" },
        0,
      );
      story.fromTo(
        front,
        { y: 30, rotation: 11 },
        { y: -7, rotation: 5, duration: 1, ease: "none" },
        0,
      );
      story.fromTo(
        ground,
        { scaleX: 0.84, opacity: 0.45 },
        { scaleX: 1.04, opacity: 0.8, duration: 1, ease: "none" },
        0,
      );
      pointerX = gsap.quickTo(tilt, "rotationX", {
        duration: 0.5,
        ease: "power3.out",
      });
      pointerY = gsap.quickTo(tilt, "rotationY", {
        duration: 0.5,
        ease: "power3.out",
      });
    }, stage);
  }

  function onPointerMove(event) {
    if (event.target instanceof Element && event.target.closest("button")) {
      pointerX?.tween?.pause();
      pointerY?.tween?.pause();
      return;
    }
    if (
      quiet() ||
      disposed ||
      !finePointer.matches ||
      event.pointerType === "touch"
    )
      return;
    const rect = stage.getBoundingClientRect();
    const x = Math.max(
      -0.5,
      Math.min(0.5, (event.clientX - rect.left) / rect.width - 0.5),
    );
    const y = Math.max(
      -0.5,
      Math.min(0.5, (event.clientY - rect.top) / rect.height - 0.5),
    );
    pointerX?.(-y * 8);
    pointerY?.(x * 10);
  }
  function onPointerLeave() {
    if (quiet() || disposed) return;
    pointerX?.(0);
    pointerY?.(0);
  }
  function onVisibility() {
    buildMotion();
  }
  function onMediaChange() {
    buildMotion();
  }
  stage.addEventListener("pointermove", onPointerMove, { passive: true });
  stage.addEventListener("pointerleave", onPointerLeave);
  document.addEventListener("visibilitychange", onVisibility);
  smallScreen.addEventListener("change", onMediaChange);
  finePointer.addEventListener("change", onMediaChange);
  buildMotion();

  return {
    setPaused(value) {
      if (disposed || paused === !!value) return;
      paused = !!value;
      buildMotion();
    },
    setMode(mode) {
      if (disposed) return;
      stage.dataset.captureMode = mode;
      for (const button of stage.querySelectorAll("[data-phone-capture]")) {
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.phoneCapture === mode),
        );
      }
      if (quiet()) return;
      gsap.fromTo(
        panel,
        { y: 7, opacity: 0.45 },
        {
          y: 0,
          opacity: 1,
          duration: 0.3,
          ease: "power2.out",
          overwrite: true,
          clearProps: "transform,opacity",
        },
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearMotion();
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      smallScreen.removeEventListener("change", onMediaChange);
      finePointer.removeEventListener("change", onMediaChange);
    },
  };
}
