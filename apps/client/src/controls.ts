import { physics } from "@smashhole/shared";
import type { Input } from "./drive";

export function activeGamepad() {
  if (!document.hasFocus()) return undefined;
  return Array.from(navigator.getGamepads()).find((pad) => pad?.mapping === "standard");
}

export function controls(unlockAudio: () => void) {
  const keys = new Set<string>();
  const bindings = new Set([
    "KeyW",
    "KeyA",
    "KeyS",
    "KeyD",
    "KeyR",
    "Space",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
  ]);
  window.addEventListener("keydown", (e) => {
    if (
      document.querySelector("dialog[open]") ||
      !bindings.has(e.code) ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target instanceof HTMLButtonElement && e.code === "Space")
    )
      return;
    e.preventDefault();
    keys.add(e.code);
    if (!e.repeat) unlockAudio();
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  window.addEventListener("blur", () => keys.clear());
  window.addEventListener("pointerdown", unlockAudio);
  return (): Input => {
    if (document.querySelector("dialog[open]")) {
      keys.clear();
      return { gas: 0, brake: 0, steer: 0, handbrake: false, reset: false };
    }
    const pad = activeGamepad();
    const axis = pad?.axes[0] ?? 0;
    const stick =
      Math.abs(axis) > physics.padDeadzone
        ? (-Math.sign(axis) * (Math.abs(axis) - physics.padDeadzone)) / (1 - physics.padDeadzone)
        : 0;
    return {
      gas: Math.max(Number(keys.has("KeyW") || keys.has("ArrowUp")), pad?.buttons[7]?.value ?? 0),
      brake: Math.max(Number(keys.has("KeyS") || keys.has("ArrowDown")), pad?.buttons[6]?.value ?? 0),
      steer:
        Number(keys.has("KeyA") || keys.has("ArrowLeft")) -
          Number(keys.has("KeyD") || keys.has("ArrowRight")) || stick,
      handbrake: keys.has("Space") || !!pad?.buttons[0]?.pressed,
      reset: keys.has("KeyR") || !!pad?.buttons[3]?.pressed,
    };
  };
}
