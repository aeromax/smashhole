import { expect, test, vi } from "vitest";
import { TokenVerifier, TrackSource } from "livekit-server-sdk";
import { VoiceTickets } from "./voice";

test("voice credentials bind the authenticated player to audio in one room", async () => {
  vi.stubEnv("LIVEKIT_PUBLIC_URL", "wss://voice.example.com");
  vi.stubEnv("LIVEKIT_API_KEY", "fixturekey");
  vi.stubEnv("LIVEKIT_API_SECRET", "fixture-secret-for-test-signing");
  try {
    const tickets = new VoiceTickets();
    expect(await tickets.exchange("unknown")).toBeNull();
    const ticket = tickets.issue({ room: "ROOM-A", identity: "driver-a", name: "Alex" });
    const credentials = await tickets.exchange(ticket);
    if (!credentials) throw new Error("Expected a voice token");
    expect(credentials.url).toBe("wss://voice.example.com");
    const claims = await new TokenVerifier("fixturekey", "fixture-secret-for-test-signing").verify(
      credentials.token,
    );
    expect(claims.sub).toBe("driver-a");
    expect(claims.video).toMatchObject({
      room: "ROOM-A",
      roomJoin: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canPublishData: false,
    });
    tickets.revoke(ticket);
    expect(await tickets.exchange(ticket)).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});
