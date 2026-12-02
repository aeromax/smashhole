import { randomBytes } from "node:crypto";
import { AccessToken, TrackSource } from "livekit-server-sdk";

interface VoiceSeat {
  room: string;
  identity: string;
  name: string;
}

export class VoiceTickets {
  private readonly seats = new Map<string, VoiceSeat>();

  issue(seat: VoiceSeat) {
    const ticket = randomBytes(32).toString("base64url");
    this.seats.set(ticket, seat);
    return ticket;
  }

  revoke(ticket: string) {
    this.seats.delete(ticket);
  }

  async exchange(ticket: string) {
    const seat = this.seats.get(ticket);
    if (!seat) return null;
    const url = process.env.LIVEKIT_PUBLIC_URL || "ws://127.0.0.1:7880";
    const key = process.env.LIVEKIT_API_KEY;
    const secret = process.env.LIVEKIT_API_SECRET;
    const local = url === "ws://127.0.0.1:7880";
    if (Boolean(key) !== Boolean(secret) || (!local && (!url.startsWith("wss://") || !key || !secret))) {
      throw new Error("Configure LiveKit credentials and a secure signaling URL");
    }

    const token = new AccessToken(key || "devkey", secret || "secret", {
      identity: seat.identity,
      name: seat.name,
      ttl: "6h",
    });
    token.addGrant({
      room: seat.room,
      roomJoin: true,
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canSubscribe: true,
      canPublishData: false,
    });
    const jwt = await token.toJwt();
    return this.seats.has(ticket) ? { url, token: jwt } : null;
  }
}
