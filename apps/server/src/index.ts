import { type Client, defineRoom, defineServer, Room } from "colyseus";
import { config } from "@smashhole/shared";

class PitRoom extends Room {
  maxClients = config.room.capacity;
  onJoin(client: Client) {
    console.info("Client connected", client.sessionId, "room", this.roomId);
  }
}

const server = defineServer({ rooms: { [config.room.id]: defineRoom(PitRoom) } });
await server.listen(config.network.serverPort, "127.0.0.1");
