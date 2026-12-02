import { expect, test, type Page } from "@playwright/test";

declare global {
  interface Window {
    testVoiceOutput?: AnalyserNode;
    testVoiceDistance?: number;
  }
}

async function voiceOutput(page: Page) {
  return page.evaluate(() => {
    const analyser = window.testVoiceOutput;
    if (!analyser) return 0;
    const samples = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
  });
}

test("four drivers hear proximity and radio over LiveKit and can mute a sender", async ({
  browser,
  baseURL,
  request,
}) => {
  test.setTimeout(135000);
  const response = await request.post("/api/voice-token");
  expect(response.status()).toBe(401);
  const contexts = await Promise.all(
    Array.from({ length: 4 }, () =>
      browser.newContext({ viewport: { width: 620, height: 450 }, permissions: ["microphone"] }),
    ),
  );
  try {
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    for (const page of pages) {
      await page.addInitScript(() => {
        localStorage.setItem("voice-mode", "ptt");
        const original = AudioContext.prototype.createGain;
        const counts = new WeakMap<AudioContext, number>();
        AudioContext.prototype.createGain = function () {
          const gain = original.call(this);
          const count = (counts.get(this) ?? 0) + 1;
          counts.set(this, count);
          // Sample the fourth mix bus after per-driver gain and spatial processing.
          if (count === 4) {
            window.testVoiceOutput = this.createAnalyser();
            gain.connect(window.testVoiceOutput);
          }
          return gain;
        };
        // A steady speech-band fixture makes received level comparisons repeatable.
        let stream: MediaStream;
        document.addEventListener(
          "click",
          (event) => {
            if (!(event.target instanceof Element) || event.target.id !== "voice-join" || stream) return;
            const generator = new AudioContext();
            const oscillator = generator.createOscillator(),
              level = generator.createGain();
            level.gain.value = 0.16;
            oscillator.frequency.value = 540;
            const output = new MediaStreamAudioDestinationNode(generator);
            oscillator.connect(level).connect(output);
            oscillator.start();
            stream = output.stream;
            void generator.resume();
          },
          true,
        );
        navigator.mediaDevices.getUserMedia = async () => stream;
      });
      await page.route(
        (url) => url.pathname === "/" || url.pathname.startsWith("/r/"),
        async (route) => {
          if (route.request().resourceType() !== "document") {
            await route.continue();
            return;
          }
          const response = await route.fetch();
          const html = (await response.text()).replace(
            /<script[^>]+src="\/src\/main\.ts"><\/script>/,
            "",
          );
          await route.fulfill({ response, body: html });
        },
      );
      page.on("pageerror", (error) => console.error("Voice browser error", error.message));
    }
    const host = pages[0];
    for (const [index, page] of pages.entries()) {
      await page.goto(index ? host.url() : baseURL!);
      // The driving tests cover WebGL. Run the production session and mixer here with controlled car poses.
      await page.evaluate(async () => {
        const roomPath = "/src/room.ts",
          audioPath = "/src/audio.ts",
          voicePath = "/src/voice.ts";
        const [{ Session }, { GameAudio }, { VoiceChat }] = await Promise.all([
          import(roomPath),
          import(audioPath),
          import(voicePath),
        ]);
        const session = new Session();
        const voice = new VoiceChat(session, new GameAudio());
        const ear = { x: 0, y: 0, z: 0 };
        setInterval(
          () =>
            voice.update(performance.now(), ear, { x: 0, y: 0, z: 1 }, { x: 0, y: 1, z: 0 }, () => ({
              position: { x: 0, y: 0, z: window.testVoiceDistance ?? 10 },
              burning: false,
            })),
          35,
        );
      });
      if (index === 0) await page.locator("#multiplayer").click();
      await page.getByLabel("Driver name").fill("Driver " + index);
      await page.getByLabel("Server password").fill("playwright-room-fixture");
      await page.getByRole("button", { name: "Enter room" }).click();
      await expect(page.locator("#status")).toHaveText("Free Roam", { timeout: 20000 });
    }
    console.log("Four game seats connected");
    for (const page of pages) {
      await page.bringToFront();
      await page.locator("#multiplayer").click();
      await page.getByRole("button", { name: "Enable voice" }).click();
      await expect(page.locator("#voice-status")).toHaveText("Voice connected", { timeout: 35000 });
      await expect
        .poll(
          async () => [
            await page.locator("#voice-mic").textContent(),
            await page.locator("#voice-status").textContent(),
          ],
          { timeout: 35000 },
        )
        .toEqual(["Turn mic off", "Voice connected"]);
    }
    console.log("Four LiveKit microphones published");
    await host.getByRole("button", { name: "Test mic", exact: true }).click();
    await expect
      .poll(async () => Number(await host.locator("#mic-meter").getAttribute("value")))
      .toBeGreaterThan(0.1);
    await host.getByRole("button", { name: "Stop mic test" }).click();
    await host.getByRole("button", { name: "Close room menu" }).click();
    const listener = pages[3];
    await host.bringToFront();
    await host.keyboard.down("v");
    await expect(listener.locator("#voice-roster")).toContainText("Driver 0 · Talking", {
      timeout: 25000,
    });
    await expect.poll(() => voiceOutput(listener)).toBeGreaterThan(0.005);
    expect(
      await listener
        .locator("audio")
        .evaluateAll(
          (elements) =>
            elements.length > 0 && elements.every((element) => (element as HTMLAudioElement).muted),
        ),
    ).toBe(true);
    const near = await voiceOutput(listener);
    await listener.evaluate(() => {
      window.testVoiceDistance = 90;
    });
    const readOutput = () => voiceOutput(listener);
    await expect.poll(readOutput, { timeout: 35000 }).toBeLessThan(near * 0.8);

    await host.keyboard.up("v");

    for (const [senderIndex, sender] of pages.entries()) {
      await sender.bringToFront();
      await sender.keyboard.down("t");
      await expect(sender.locator("#transmit")).toHaveText("Radio transmitting");
      await Promise.all(
        pages
          .filter((page) => page !== sender)
          .map((page) => expect.poll(() => voiceOutput(page), { timeout: 18000 }).toBeGreaterThan(0.03)),
      );
      if (senderIndex === 0) {
        await listener.getByRole("button", { name: "Mute Driver 0" }).click();
        await sender.bringToFront();
        await sender.keyboard.down("t");
        await expect.poll(() => voiceOutput(pages[1])).toBeGreaterThan(0.03);
        await expect.poll(() => voiceOutput(listener)).toBeLessThan(0.002);
        await sender.keyboard.up("t");
        await listener.getByRole("button", { name: "Unmute Driver 0" }).click();
      }
      await sender.keyboard.up("t");
      await Promise.all(
        pages
          .filter((page) => page !== sender)
          .map((page) => expect.poll(() => voiceOutput(page), { timeout: 10000 }).toBeLessThan(0.002)),
      );
    }
  } finally {
    await Promise.allSettled(contexts.map((context) => context.close()));
  }
});
