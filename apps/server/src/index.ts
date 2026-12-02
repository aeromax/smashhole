import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { type Client, defineRoom, defineServer, Room, ServerError } from "colyseus";
import { config, hitSchema, profile, rules, unpack, pack } from "@smashhole/shared";
import { Match } from "./match";
const password = process.env.SERVER_PASSWORD || randomBytes(12).toString("base64url");
if (!process.env.SERVER_PASSWORD) console.info("Local multiplayer password:", password);
const digest = (value: string) => createHash("sha256").update(value).digest();
class PitRoom extends Room {
  maxClients = config.room.capacity;
  maxMessagesPerSecond = rules.network.snapshotHz * 2;
  private game = new Match();
  static async onAuth(_token: string, options: Record<string, unknown>) {
    if (
      typeof options.password !== "string" ||
      !timingSafeEqual(digest(options.password), digest(password))
    )
      throw new ServerError(403, "Incorrect room password.");
    if (!profile.safeParse(options).success)
      throw new ServerError(400, "Enter a nickname and paint color.");
    return true;
  }
  onCreate() {
    this.roomId = randomBytes(5).toString("hex").toUpperCase();
    this.onMessage("sync", (client) => {
      client.send("lobby", this.game.state());
      for (const p of this.game.cars.values()) {
        if (p.frame) client.send("snapshot", { id: p.id, bytes: pack(p.frame) });
        p.hits.forEach((hit, i) => { client.send("impact", { id: p.id, life: p.life, index: i + 1, hit }); });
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
    });
    this.onMessage("ready", (c, ready) => {
      const p = this.game.cars.get(c.sessionId);
      if (p && typeof ready === "boolean" && this.game.phase !== "derby") {
        p.ready = ready;
        this.publish();
      }
    });
    this.onMessage("start", (c) => {
      if (this.game.start(c.sessionId, Date.now())) this.publish();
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
  onJoin(c: Client, opts: unknown) {
    const p = profile.parse(opts);
    this.game.join(c.sessionId, p.nickname, p.paint);
    this.publish();
  }
  onDrop(c: Client) {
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
    this.game.leave(c.sessionId, Date.now());
    this.publish();
  }
}
const server = defineServer({ rooms: { [config.room.id]: defineRoom(PitRoom) } });
await server.listen(config.network.serverPort, "127.0.0.1");
