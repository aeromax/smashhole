# Decisions

Log every choice that deviates from docs/SPEC.md or settles a [builder's call]: date, decision, why.

- 2026-12-01 · Milestone 1 uses procedural geometry for The Pit and an orbit camera so the arena can be inspected before the vehicle exists. The HUD is plain HTML until the menus need React. Vite proxies the local Colyseus endpoint at /ws. Production hosting is deferred to milestone 10.
- 2026-12-01 · Milestone 2 uses a procedural front-wheel-drive sedan and a single launch ramp on the starting line for repeatable handling tests. Engine audio uses Web Audio synthesis until licensed engine loops are available. Chase view is the default; the orbit camera remains available for arena inspection.
- 2026-12-01 · Milestone 3 uses one local damage event per contact burst. The shared deformation package accepts a seeded, chassis-local hit for replay by future network clients. Cosmetic debris uses separate collision groups. The procedural sedan uses subdivided panels and recomputes normals only on an affected panel. A capped Three.js instance batch draws the prototype particles in one call; production emitter assets and three.quarks integration remain open. Crash sounds are synthesized. Practice restarts with a fresh car after a wreck.
