import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { type Client, defineRoom, defineServer, Room, ServerError } from "colyseus";
import { config, hitSchema, isMode, profile, rules, unpack, pack, vehicleFor } from "@smashhole/shared";
import { garageAsset, garageAuth, garageIndex, getGarageCar, publishCar } from "./garage";
import { VoiceTickets } from "./voice";
import { Match } from "./match";
const password = process.env.SERVER_PASSWORD || randomBytes(12).toString("base64url");
if (!process.env.SERVER_PASSWORD) console.info("Local multiplayer password:", password);
const digest = (value: string) => createHash("sha256").update(value).digest();
const voice = new VoiceTickets();
const starterVehicles = new Map();
for (const id of ["municipal-menace", "shitbox-deluxe"]) {
  const car = await getGarageCar(id);
  if (!car) throw new Error(`Missing starter car ${id}.`);
  starterVehicles.set(id, vehicleFor(car));
}
class PitRoom extends Room {
  maxClients = config.room.capacity;
  maxMessagesPerSecond = rules.network.snapshotHz * 2;
  private game = new Match(Math.random, new Map(starterVehicles));
  private voiceSeats = new Map<string, string>();
  static async onAuth(_token: string, options: Record<string, unknown>) {
    if (
      typeof options.password !== "string" ||
      !timingSafeEqual(digest(options.password), digest(password))
    )
      throw new ServerError(403, "Incorrect room password.");
    const driver = profile.safeParse(options);
    if (!driver.success) throw new ServerError(400, "Enter a valid driver name, paint and car.");
    if (driver.data.carId !== "pit-sedan" && !await getGarageCar(driver.data.carId))
      throw new ServerError(400, "That car is unavailable.");
    return true;
  }
  onCreate() {
    this.roomId = randomBytes(5).toString("hex").toUpperCase();
    this.onMessage("sync", (client) => {
      const driver = this.game.cars.get(client.sessionId);
      if (!driver?.online) return;
      if (!this.voiceSeats.has(driver.id)) {
        this.voiceSeats.set(
          driver.id,
          voice.issue({ room: this.roomId, identity: driver.id, name: driver.nickname }),
        );
      }
      client.send("voice-seat", this.voiceSeats.get(driver.id));
      client.send("lobby", this.game.state());
      for (const p of this.game.cars.values()) {
        if (p.frame) client.send("snapshot", { id: p.id, bytes: pack(p.frame) });
        p.hits.forEach((hit, i) => {
          client.send("impact", { id: p.id, life: p.life, index: i + 1, hit });
        });
      }
    });
    this.onMessage("snapshot", (c, b) => {
      const f = unpack(b),
        p = this.game.cars.get(c.sessionId);
      if (
        !p ||
        !f ||
        p.life !== f.life ||
        !p.alive ||
        this.game.phase === "results" ||
        f.seq <= (p.frame?.seq ?? -1)
      )
        return;
      p.frame = f;
      this.broadcast("snapshot", { id: p.id, bytes: b }, { except: c });
    });
    this.onMessage("impact", (c, data) => {
      const hit = hitSchema.safeParse(data?.hit);
      if (!hit.success) return;
      const strike = this.game.impact(c.sessionId, data.life, hit.data, data.attacker, Date.now());
      if (strike) this.broadcast("impact", strike);
      if (
        typeof data.attacker === "string" &&
        this.game.claim(data.attacker, c.sessionId, data.life, hit.data.impulse, Date.now())
      )
        this.publish();
    });
    this.onMessage("ready", (c, ready) => {
      const p = this.game.cars.get(c.sessionId);
      if (p && typeof ready === "boolean" && this.game.phase !== "derby") {
        p.ready = ready;
        this.publish();
      }
    });
    this.onMessage("hit-claim", (c, data) => {
      if (
        typeof data?.victim !== "string" ||
        !Number.isSafeInteger(data.life) ||
        !Number.isFinite(data.impulse)
      )
        return;
      if (this.game.claim(c.sessionId, data.victim, data.life, data.impulse, Date.now())) this.publish();
    });
    this.onMessage("start", (c, mode) => {
      if (isMode(mode) && this.game.start(c.sessionId, Date.now(), mode)) this.publish();
    });
    this.onMessage("free", (c) => {
      if (this.game.free(c.sessionId)) this.publish();
    });
    this.onMessage("wreck", (c, life) => {
      if (this.game.wreck(c.sessionId, life, Date.now())) this.publish();
    });
    this.setSimulationInterval(() => {
      if (this.game.tick(Date.now())) this.publish();
    }, 100);
  }
  private publish() {
    this.broadcast("lobby", this.game.state());
  }
  async onJoin(c: Client, opts: unknown) {
    const p = profile.parse(opts);
    if (!this.game.vehicles.has(p.carId)) this.game.vehicles.set(p.carId, vehicleFor(await getGarageCar(p.carId)));
    this.game.join(c.sessionId, p.nickname, p.paint, p.carId);
    this.publish();
  }
  private revokeVoice(id: string) {
    const ticket = this.voiceSeats.get(id);
    if (ticket) voice.revoke(ticket);
    this.voiceSeats.delete(id);
  }
  onDrop(c: Client) {
    this.revokeVoice(c.sessionId);
    const p = this.game.cars.get(c.sessionId);
    if (p) p.online = false;
    this.publish();
    this.allowReconnection(c, rules.network.reconnectSeconds).catch(() => {});
  }
  onReconnect(c: Client) {
    const p = this.game.cars.get(c.sessionId);
    if (p) p.online = true;
    this.publish();
  }
  onLeave(c: Client) {
    this.revokeVoice(c.sessionId);
    this.game.leave(c.sessionId, Date.now());
    this.publish();
  }
}
const production = process.env.NODE_ENV === "production";
const clientDist = fileURLToPath(new URL("../../client/dist/", import.meta.url));
const port = production ? Number(process.env.PORT ?? 3000) : config.network.serverPort;
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");

type FileResponse = ServerResponse & {
  sendFile(path: string, options: { root: string; immutable?: boolean; maxAge?: string }): void;
};

const server = defineServer({
  rooms: { [config.room.id]: defineRoom(PitRoom) },
  express(app) {
    app.get("/healthz", (_req: IncomingMessage, res: ServerResponse) => {
      res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
    });
    if (production) {
      app.get(/^\/assets\/[a-z0-9_-][a-z0-9._-]*$/i, (req: IncomingMessage & { path: string }, res: FileResponse) => {
        res.sendFile(req.path.slice(1), { root: clientDist, immutable: true, maxAge: "1y" });
      });
      function serveGame(_req: IncomingMessage, res: FileResponse) {
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile("index.html", { root: clientDist });
      }
      app.get("/", serveGame);
      app.get(["/admin/cars", /^\/r\/[a-f0-9]{10}\/?$/i], serveGame);
    }
    app.get("/api/cars", garageIndex);
    app.get("/api/cars/:id/:asset", garageAsset);
    app.get("/api/admin/cars", garageAuth);
    app.post("/api/admin/cars", publishCar);
    app.post("/api/voice-token", async (req: IncomingMessage, res: ServerResponse) => {
      function reply(status: number, body: object) {
        res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      }
      try {
        const ticket = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "")?.[1];
        const credentials = ticket ? await voice.exchange(ticket) : null;
        if (credentials) reply(200, credentials);
        else reply(401, { error: "Join a game room to use voice." });
      } catch {
        reply(503, { error: "Voice server configuration is unavailable." });
      }
    });
  },
});
await server.listen(port, production ? undefined : "127.0.0.1");
