import { partKinds, wheelIds, maxCarBytes } from "@smashhole/shared";
import { guessWheels, importCar, prepareCar, rotatePieces, type Piece, type Tuning } from "./car-prep-model";
import { CarPrepView } from "./car-prep-view";
import { draftCar } from "./car-storage";
import "./car-prep.css";

const presets = {
  Shitbox: [950, 0.8, 125, 1.1, "FWD"],
  Sedan: [1250, 1, 150, 0.9, "FWD"],
  Muscle: [1550, 1.6, 195, 0.85, "RWD"],
  Truck: [2700, 2.2, 135, 0.65, "AWD"],
  Supercar: [1450, 2.5, 230, 1.2, "AWD"],
} as const;

export function showCarPrep() {
  document.title = "Car Prep · Smashhole";
  document.body.innerHTML = `<main class="car-prep">
    <div class="prep-header"><h1>Car Prep</h1><a href="/">Back to The Pit</a></div>
    <form id="prep-login"><label>Admin password<input id="prep-password" type="password" required autocomplete="current-password"></label><button>Unlock</button></form>
    <p id="prep-status" role="status" aria-live="polite"></p>
    <form id="prep-editor" hidden>
      <div class="prep-import"><label>Model files<input id="source" type="file" multiple accept=".glb,.gltf,.fbx,.bin,.png,.jpg,.jpeg,.webp"></label><span>Drop a GLB, glTF or FBX here. Include any companion files.</span></div>
      <div id="prep-workbench" hidden>
        <div class="prep-preview"><canvas id="prep-canvas" aria-label="Car mesh preview"></canvas>
          <div class="prep-actions" aria-label="Model orientation"><button type="button" data-axis="x">Rotate X</button><button type="button" data-axis="y">Rotate Y</button><button type="button" data-axis="z">Rotate Z</button></div>
        </div>
        <div class="prep-properties">
          <fieldset><legend>Parts</legend>
            <label>Mesh piece<select id="piece" size="5"></select></label>
            <div class="prep-pair"><label>Part type<select id="kind"></select></label><label>Wheel corner<select id="corner"></select></label></div>
            <label class="prep-checkbox"><input type="checkbox" id="repaint"> Recolor with body paint</label>
            <div class="prep-actions"><button id="guess-wheels" type="button">Detect wheel corners</button><label>Selection tool<select id="prep-tool"><option value="orbit">Orbit and pick</option><option value="brush">Brush triangles</option><option value="box">Box select</option></select></label></div>
            <div class="prep-actions"><button id="grow" type="button" disabled>Grow</button><button id="shrink" type="button" disabled>Shrink</button><button id="clear" type="button" disabled>Clear</button><button id="split" type="button" disabled>Split selection</button></div><output id="faces"></output>
          </fieldset>
          <fieldset><legend>Tuning</legend>
            <label>Car name<input id="car-name" required maxlength="64"></label>
            <div class="prep-pair"><label>Preset<select id="preset"></select></label><label>Drivetrain<select id="drivetrain"><option>FWD</option><option>RWD</option><option>AWD</option></select></label></div>
            <div class="prep-pair"><label>Length (m)<input type="number" id="length" min="2" max="12" step="0.05" value="4.5" required></label><label>Mass (kg)<input type="number" id="mass" min="300" max="15000" value="1250" required></label></div>
            <div class="prep-pair"><label>Torque multiplier<input type="number" id="power" min="0.4" max="4" step="0.05" value="1" required></label><label>Top speed (km/h)<input type="number" id="top-speed" min="50" max="300" value="150" required></label></div>
            <div class="prep-pair"><label>Damage multiplier<input type="number" id="damage" min="0.15" max="2" step="0.05" value="0.9" required></label><label>Center of mass Y (m)<input type="number" id="com" min="-1" max="1" step="0.05" value="-0.15" required></label></div>
            <label>Wheel radius (m)<input id="radius" type="number" min="0.12" max="1.2" step="0.01" placeholder="Detect from meshes"></label>
          </fieldset>
          <div class="prep-actions"><button id="test-drive" type="button">Open test bay</button><button id="publish" type="submit">Publish to garage</button></div>
        </div>
      </div>
    </form></main>`;
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const input = (id: string) => el<HTMLInputElement>(id);
  const select = (id: string) => el<HTMLSelectElement>(id);
  const login = el<HTMLFormElement>("prep-login"), editor = el<HTMLFormElement>("prep-editor");
  const status = el("prep-status"), workbench = el("prep-workbench"), upload = input("source");
  const parts = select("piece"), kinds = select("kind"), corners = select("corner"), presetsMenu = select("preset");
  const split = el<HTMLButtonElement>("split");
  const tool = select("prep-tool");
  const adjust = ["grow", "shrink", "clear"].map((id) => el<HTMLButtonElement>(id));
  const publish = el<HTMLButtonElement>("publish"), test = el<HTMLButtonElement>("test-drive");
  let auth = "", pieces: Piece[] = [], selection = 0, view: CarPrepView | undefined;
  const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Something went wrong.";
  const message = (value: string) => { status.textContent = value; };
  const failed = (error: unknown) => message(errorMessage(error));
  for (const kind of partKinds) kinds.add(new Option(kind[0].toUpperCase() + kind.slice(1), kind));
  corners.add(new Option("Unassigned", ""));
  for (const id of wheelIds) corners.add(new Option(id.slice(6).replace("_", " "), id));
  for (const preset of Object.keys(presets)) presetsMenu.add(new Option(preset, preset));
  presetsMenu.value = "Sedan";
  presetsMenu.onchange = () => {
    const [mass, power, speed, damage, drivetrain] = presets[presetsMenu.value as keyof typeof presets];
    input("mass").value = String(mass);
    input("power").value = String(power);
    input("top-speed").value = String(speed);
    input("damage").value = String(damage);
    select("drivetrain").value = drivetrain;
  };
  login.onsubmit = async (event) => {
    event.preventDefault();
    const bytes = new TextEncoder().encode(`admin:${input("prep-password").value}`);
    const credentials = `Basic ${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))}`;
    try {
      const response = await fetch("/api/admin/cars", { headers: { Authorization: credentials } });
      if (!response.ok) throw new Error((await response.json()).error);
      auth = credentials;
      login.hidden = true;
      input("prep-password").value = "";
      editor.hidden = false;
      message("Choose a car model to begin.");
      upload.focus();
    } catch (error) { failed(error); }
  };
  function redraw(refit = false) {
    parts.replaceChildren(...pieces.map((piece, index) => new Option(`${piece.label} · ${piece.wheel?.slice(6).replace("_", " ") ?? piece.kind}`, String(index))));
    parts.value = String(selection);
    const piece = pieces[selection];
    kinds.value = piece.kind;
    corners.value = piece.wheel ?? "";
    corners.disabled = piece.kind !== "wheel";
    input("repaint").checked = piece.paint;
    input("repaint").disabled = piece.kind !== "body" && piece.kind !== "panel";
    view?.draw(pieces, selection, refit);
  }
  function selectPiece(index: number) { selection = index; redraw(); }
  async function load(files: File[]) {
    if (!files.length) return;
    message("Reading model…");
    try {
      const model = await importCar(files);
      if (!view) {
        view = new CarPrepView(el<HTMLCanvasElement>("prep-canvas"));
        view.onPick = selectPiece;
        view.onBrush = (count) => {
          for (const button of [split, ...adjust]) button.disabled = count === 0;
          el("faces").textContent = count ? `${count} selected triangles` : "";
        };
      }
      pieces = model.pieces;
      guessWheels(pieces);
      selection = 0;
      input("car-name").value = model.name;
      workbench.hidden = false;
      redraw(true);
      message(`${pieces.length} pieces · confirm the part tags and four wheel corners.`);
    } catch (error) { failed(error); }
  }
  upload.onchange = () => { void load(Array.from(upload.files ?? [])); upload.value = ""; };
  editor.ondragover = (event) => event.preventDefault();
  editor.ondrop = (event) => { event.preventDefault(); void load(Array.from(event.dataTransfer?.files ?? [])); };
  parts.onchange = () => selectPiece(Number(parts.value));
  kinds.onchange = () => {
    const piece = pieces[selection];
    piece.kind = kinds.value as Piece["kind"];
    if (piece.kind !== "wheel") delete piece.wheel;
    redraw();
  };
  corners.onchange = () => {
    const corner = corners.value as Piece["wheel"];
    if (corner) for (const piece of pieces) if (piece.wheel === corner) delete piece.wheel;
    pieces[selection].wheel = corner || undefined;
    redraw();
  };
  input("repaint").onchange = () => { pieces[selection].paint = input("repaint").checked; };
  el("guess-wheels").onclick = () => { guessWheels(pieces); redraw(); };
  document.querySelectorAll<HTMLButtonElement>("[data-axis]").forEach((button) => {
    button.onclick = () => {
      rotatePieces(pieces, button.dataset.axis as "x" | "y" | "z", Math.PI / 2);
      guessWheels(pieces);
      redraw(true);
    };
  });
  tool.onchange = () => { view?.setTool(tool.value as "orbit" | "brush" | "box"); };
  adjust[0].onclick = () => { view?.adjustSelection(true); };
  adjust[1].onclick = () => { view?.adjustSelection(false); };
  adjust[2].onclick = () => { view?.clearBrush(); };
  split.onclick = () => {
    try {
      if (!view || pieces.length >= 128) throw new Error("The car can contain up to 128 pieces.");
      pieces.push(view.split(pieces[selection]));
      selectPiece(pieces.length - 1);
    } catch (error) { failed(error); }
  };
  function car() {
    if (!pieces.length) throw new Error("Import a model first.");
    return prepareCar(pieces, {
      name: input("car-name").value, drivetrain: select("drivetrain").value as Tuning["drivetrain"],
      mass: input("mass").valueAsNumber, power: input("power").valueAsNumber,
      topSpeedKph: input("top-speed").valueAsNumber, toughness: input("damage").valueAsNumber,
    }, input("length").valueAsNumber, input("com").valueAsNumber,
    input("radius").value ? input("radius").valueAsNumber : undefined);
  }
  test.onclick = async () => {
    if (!editor.reportValidity()) return;
    const target = window.open("about:blank", "smashhole-test-bay");
    try {
      if (!target) throw new Error("Allow the test bay tab to open in your browser.");
      await draftCar(car());
      target.location.href = "/?test-car=1";
      target.focus();
      message("Test bay open. Retest after changing the tuning.");
    } catch (error) { target?.close(); failed(error); }
  };
  editor.onsubmit = async (event) => {
    event.preventDefault();
    publish.disabled = true;
    try {
      const prepared = car();
      const body = JSON.stringify(prepared);
      if (new Blob([body]).size > maxCarBytes) throw new Error("This car exceeds the server upload limit.");
      const response = await fetch("/api/admin/cars", {
        method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      message(`Published ${prepared.name}. It is available in the garage.`);
    } catch (error) { failed(error); }
    finally { publish.disabled = false; }
  };
}
