import { expect, test, type Page } from "@playwright/test";

declare global {
  interface Window {
    testVoiceOutput?: AnalyserNode;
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
  test.setTimeout(240000);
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
        // Keep rendering lightweight while four WebGL clients share one CI runner.
        const devtools = new EventTarget();
        Object.defineProperty(window, "__THREE_DEVTOOLS__", { value: devtools });
        devtools.addEventListener("observe", (event) => {
          const node = (event as CustomEvent).detail;
          if (!node?.isWebGLRenderer) return;
          queueMicrotask(() => {
            node.shadowMap.enabled = false;
            const render = node.render.bind(node);
            let lastFrame = -Infinity;
            node.render = (...args: unknown[]) => {
              const now = performance.now();
              if (now - lastFrame < 500) return;
              lastFrame = now;
              render(...args);
            };
          });
        });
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
      page.on("pageerror", (error) => console.error("Voice browser error", error.message));
    }
    const host = pages[0];
    await host.goto(baseURL!);
    await host.locator("#multiplayer").click();
    for (const [index, page] of pages.entries()) {
      if (index > 0) await page.goto(host.url());
      await page.getByLabel("Driver name").fill("Driver " + index);
      await page.getByLabel("Server password").fill("playwright-room-fixture");
      await page.getByRole("button", { name: "Enter room" }).click();
      await expect(page.locator("#status")).toHaveText("Free Roam", { timeout: 20000 });
    }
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
    const near = await voiceOutput(listener);
    await host.keyboard.down("w");
    const readOutput = () => voiceOutput(listener);
    await expect.poll(readOutput, { timeout: 35000 }).toBeLessThan(near * 0.8);
    await host.keyboard.up("w");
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
    await Promise.all(contexts.map((context) => context.close()));
  }
});
