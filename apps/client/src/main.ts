import { config, vehicleFor, type GarageCar } from "@smashhole/shared";
import "./style.css";

if (/^\/admin\/cars\/?$/.test(location.pathname)) {
  const { showCarPrep } = await import("./car-prep");
  showCarPrep();
} else {
  const { showArena } = await import("./arena");
  const { Session } = await import("./room");
  const { carCatalog, draftCar, loadCar } = await import("./car-storage");
  const params = new URLSearchParams(location.search);
  const test = params.has("test-car");
  const choice = location.pathname === "/" ? params.get("car") : null;
  const alert = document.querySelector<HTMLElement>("#error")!;
  let car: GarageCar | undefined;
  try {
    if (test) {
      car = await draftCar();
      if (!car) throw new Error("Open a draft from Car Prep to use the test bay.");
    } else if (choice && choice !== "pit-sedan") car = await loadCar(choice);
  } catch (error) {
    alert.hidden = false;
    alert.textContent = error instanceof Error ? error.message : "Could not load the car.";
  }
  document.title = config.names.game;
  document.querySelector("#game")!.textContent = config.names.game;
  document.querySelector("#event")!.textContent = car?.name ?? config.names.event;
  document.querySelector("h1")!.textContent = test ? "Test Bay" : config.names.arena;
  const multiplayer = document.querySelector<HTMLButtonElement>("#multiplayer")!;
  if (test) multiplayer.hidden = true;
  const garage = document.querySelector<HTMLSelectElement>("#garage")!;
  if (location.pathname === "/" && !test) {
    void carCatalog().then((entries) => {
      for (const entry of entries) if (entry.id !== "pit-sedan") garage.add(new Option(entry.name, entry.id));
      garage.value = car?.id ?? "pit-sedan";
      garage.hidden = garage.options.length < 2;
    }).catch(() => {});
    garage.onchange = () => { location.href = garage.value === "pit-sedan" ? "/" : `/?car=${encodeURIComponent(garage.value)}`; };
  }
  try {
    const vehicle = vehicleFor(car);
    const session = new Session(vehicle, test);
    await showArena(document.querySelector("canvas")!, session, vehicle);
  } catch (error) {
    console.error(error);
    alert.hidden = false;
    alert.textContent = "Could not start the driving scene. Check WebGL 2 and reload.";
  }
}
