# Smashhole

A private, browser-based multiplayer car-wrecking game for idiots. Main event: the Idiot Rally.

The full spec and architecture live in [docs/SPEC.md](docs/SPEC.md). Build it milestone by milestone, exactly as the spec says. Log any deviation in `docs/DECISIONS.md`.

## Run the first milestone

With Node 24, pnpm and Docker running, use `pnpm install` and then `pnpm dev`.
The browser opens The Pit at http://127.0.0.1:5173. Drag to orbit the oval or scroll to zoom.
“Room connected” means the browser joined a Colyseus room. The server prints the session and room IDs.
Ctrl-C stops Vite and Colyseus. Use `pnpm dev:down` to stop the LiveKit dev container.

For the arena and room server alone, use `pnpm dev:web` and open the URL above.
Run `pnpm lint`, `pnpm test`, and `pnpm build` for static checks, config tests, and the production client build.
Run `pnpm exec playwright install chromium` and `pnpm test:browser` to exercise the rendered scene and real server together.

## Drive The Pit

The driving build starts in the sedan with a ramp straight ahead. Use W/S to accelerate and brake, A/D to steer, and Space for the handbrake. Keep holding S after stopping to reverse. Hold R for two seconds while stopped or overturned to right the car in place. Reset has a five-second cooldown.

On a standard controller, use RT/LT, the left stick, A for the handbrake and hold Y for reset. Click the scene once for engine audio if your browser requires it. “Arena view” switches to the orbit camera, and “Chase view” returns control to the driver. Each browser drives its own practice car at this milestone.

## Crash damage

Build speed and hit the concrete nose-first. A frontal hit creases the hood. Repeated hits shed panels and wheels, shatter glass and reduce engine power. Watch the engine percentage for smoke and fire. At zero engine health, the fuse runs for three seconds before the wreck explodes. Use **New car** for another practice run. Righting the sedan with R keeps its damage.

Tune part bounds and crush limits in `content/cars/pit-sedan/car.json`. Impact sensitivity, part health, engine thresholds and fuse timing live in `content/config/damage.json`.

## Multiplayer

Run `pnpm dev:web` and open **Multiplayer**. Enter a nickname, paint color, and the password printed by the room server. Set `SERVER_PASSWORD` in its environment for a persistent password. Leave the code blank to create a room, or use **Copy invite** to invite another driver. Localhost invites work in a second browser on the same computer. For friends elsewhere, serve the client over HTTPS and proxy its same-origin `/ws` HTTP and WebSocket traffic to the room server.

Free Roam respawns wrecked cars after three seconds. When everyone is ready, the host can start Classic Derby. The last running car wins the round. If time expires, remaining health decides it. Eliminated drivers can watch the survivors. Open Multiplayer to see scores, retire a car, start the next round, or return to Free Roam.

## Voice chat

Start the game with `pnpm dev` to run LiveKit alongside the game server. Join a multiplayer room, reopen the room menu, and select **Enable voice**. The browser asks for microphone access. **Test mic** shows the input level with transmission paused. You can turn the mic off and keep listening.

Open mic sends nearby speech automatically. Switch **Proximity mode** to **Hold V to talk** if you prefer push-to-talk. Hold **T** for radio across the room. On a standard controller, use **LB** for push-to-talk and **View** for radio. Wrecked drivers can transmit by radio. The room menu has master voice volume, plus mute and volume for each driver.

For a remote host, configure the game server with the HTTPS-backed `LIVEKIT_PUBLIC_URL` (a `wss://` URL) and matching `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. Proxy `/api` to the game server as well as `/ws`. LiveKit handles the WebRTC connection separately. See [LiveKit ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/) for the required media and relay ports.

## Core game modes

The host picks a mode in the multiplayer menu. When everyone is ready, select **Start**. Capture the Flag and Juggernaut rank drivers by score. Hot Potato and Sumo reward the last driver left. Infection lets the surviving drivers win by outlasting the clock. Sumo takes place on The Plate and plays as a best-of-five series.

## Car Prep and the garage

Set `ADMIN_PASSWORD` on the room server, then open `/admin/cars`. Import a GLB, glTF or FBX file. Include separate buffers and images when the source refers to them. Use the color-coded preview to tag panels, glass, lights and four wheels. Rotate the model if needed so the front points toward +Z. You can mark body paint, set the suspension wheel radius and choose a drivetrain and torque preset.

Open **Test bay** to drive the current draft in The Pit using the normal controls. The browser keeps the draft between tabs. **Publish to garage** writes `car.json` and `car.glb` and immediately adds the car to the practice and multiplayer pickers. Set `CAR_CONTENT_DIR` to a persistent volume in hosted environments. Leave it unset to save under `content/cars` locally. Published car IDs are unique and immutable so room members receive the same parts and physics.

The six starter cars include the Pit Sedan, Shitbox Deluxe, Weekend Muscle, Mall Crawler, Municipal Menace and Last Ride Hearse. Juggernaut uses the Municipal Menace garbage truck and Shitbox Deluxe opponents. The editor limits imported meshes to 60,000 triangles. It publishes geometry and base colors and leaves source textures in the original file.

## Deploy on Coolify

Use the existing Git-backed application with build pack **Dockerfile**, base directory `/`, Dockerfile location `/Dockerfile` and internal port `3000`. Keep the health check at `/healthz`. Deploy the branch containing this Dockerfile and open the application's HTTPS domain. The server serves the game, room WebSockets and API through one port.

Set `SERVER_PASSWORD` in Coolify for a stable multiplayer password. Set `ADMIN_PASSWORD` to enable Car Prep. Mount a persistent volume at `/app/data/cars` to keep cars published in Car Prep between deployments. If you use a host bind mount, give container UID 1000 write access to it. For voice, set `LIVEKIT_PUBLIC_URL` to your LiveKit Cloud `wss://` URL and add the matching `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.
