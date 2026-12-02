import {Session} from "./room";
import { config } from "@smashhole/shared";
import { showArena } from "./arena";
import "./style.css";

document.title = config.names.game;
document.querySelector("#game")!.textContent = config.names.game;
document.querySelector("#event")!.textContent = config.names.event;
document.querySelector("h1")!.textContent = config.names.arena;
try {
  await showArena(document.querySelector("canvas")!,new Session());
} catch (error) {
  console.error(error);
  const message = document.querySelector<HTMLElement>("#error")!;
  message.hidden = false;
  message.textContent = "Could not start the driving scene. Check WebGL 2 and reload.";
}
