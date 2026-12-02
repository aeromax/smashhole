import { Client } from "@colyseus/sdk";
import { config } from "@smashhole/shared";
import { showArena } from "./arena";
import "./style.css";

document.title = config.names.game;
document.querySelector("#game")!.textContent = config.names.game;
document.querySelector("#event")!.textContent = config.names.event;
document.querySelector("h1")!.textContent = config.names.arena;
try {
  await showArena(document.querySelector("canvas")!);
} catch (error) {
  console.error(error);
  const message = document.querySelector<HTMLElement>("#error")!;
  message.hidden = false;
  message.textContent = "Could not start the driving scene. Check WebGL 2 and reload.";
}

const status = document.querySelector<HTMLElement>("#status")!;
const endpoint = new URL("/ws", location.href);
endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
const client = new Client(endpoint.href);
try {
  const room = await client.joinOrCreate(config.room.id);
  status.textContent = "Room connected";
  room.onLeave(() => { status.textContent = "Disconnected · Reload to rejoin"; });
} catch (error) {
  console.error(error);
  status.textContent = "Server offline · Reload to retry";
}
