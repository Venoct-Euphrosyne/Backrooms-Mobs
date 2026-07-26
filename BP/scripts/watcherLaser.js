import { world, system, EntityDamageCause } from "@minecraft/server";

console.warn("[WatcherLaser] Module evaluated.");

const watcherState = new Map();

const LOS_TICKS_REQUIRED = 100;

const DETECTION_RANGE = 32;

const MAX_BEAM_RANGE = 48;

const PARTICLE_STEP = 0.5;

const DIMENSIONS = ["overworld", "nether", "the_end"];

function dist(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function dir(from, to) {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    return { x: dx / len, y: dy / len, z: dz / len };
}

function getNearestPlayer(watcher) {
    let nearest = null;
    let nearestDist = DETECTION_RANGE;
    for (const player of world.getPlayers()) {
        if (player.dimension.id !== watcher.dimension.id) continue;
        const d = dist(watcher.location, player.location);
        if (d < nearestDist) {
            nearestDist = d;
            nearest = player;
        }
    }
    return nearest;
}

function spawnBeamParticles(dim, from, to) {
    const d = dir(from, to);
    const totalDist = dist(from, to);
    for (let step = PARTICLE_STEP; step < totalDist; step += PARTICLE_STEP) {
        try {
            dim.spawnParticle("sert:watcher_laser", {
                x: from.x + d.x * step,
                y: from.y + d.y * step,
                z: from.z + d.z * step,
            });
        } catch (e) {
            console.warn("[WatcherLaser] spawnParticle ERROR: " + e);
        }
    }
}

function isLosBlocked(dim, eyePos, targetPos) {
    const direction = dir(eyePos, targetPos);
    const targetDist = dist(eyePos, targetPos);
    let ray;
    try {
        ray = dim.getBlockFromRay(eyePos, direction, { maxDistance: targetDist + 0.5 });
    } catch (e) {
        console.warn("[WatcherLaser] getBlockFromRay ERROR: " + e);
        return false;
    }
    if (!ray?.block) return false;
    const blockCenter = { x: ray.block.x + 0.5, y: ray.block.y + 0.5, z: ray.block.z + 0.5 };
    return dist(blockCenter, eyePos) < targetDist - 0.5;
}

let tickCount = 0;

system.runInterval(() => {
    tickCount++;
    const aliveIds = new Set();

    if (tickCount % 100 === 0) {
        console.warn(`[WatcherLaser] Heartbeat tick=${tickCount}`);
    }

    for (const dimId of DIMENSIONS) {
        let dim;
        try { dim = world.getDimension(dimId); } catch { continue; }

        let watchers;
        try { watchers = dim.getEntities({ type: "ve:watcher" }); }
        catch (e) { console.warn("[WatcherLaser] getEntities ERROR: " + e); continue; }

        if (watchers.length > 0 && tickCount % 100 === 0) {
            console.warn(`[WatcherLaser] ${watchers.length} watcher(s) in ${dimId}`);
        }

        for (const watcher of watchers) {
            if (!watcher.isValid) continue;
            const id = watcher.id;
            aliveIds.add(id);

            const target = getNearestPlayer(watcher);

            if (target == null) {
                watcherState.delete(id);
                continue;
            }

            let eyePos, targetPos;
            try {
                eyePos = watcher.getHeadLocation();
                targetPos = {
                    x: target.location.x,
                    y: (target.location.y + target.getHeadLocation().y) / 2,
                    z: target.location.z,
                };
            } catch (e) {
                console.warn("[WatcherLaser] position ERROR: " + e);
                continue;
            }

            const range = dist(eyePos, targetPos);
            if (range > MAX_BEAM_RANGE) {
                watcherState.delete(id);
                continue;
            }

            if (!watcherState.has(id)) {
                console.warn(`[WatcherLaser] Tracking watcher ${id}, player in range ${range.toFixed(1)} blocks`);
                watcherState.set(id, { losTimer: 0, beamActive: false });
            }
            const state = watcherState.get(id);

            const blocked = isLosBlocked(watcher.dimension, eyePos, targetPos);

            if (blocked) {
                if (state.losTimer > 0) {
                    console.warn(`[WatcherLaser] LoS BLOCKED for ${id} — timer reset (was ${state.losTimer})`);
                }
                state.losTimer = 0;
                state.beamActive = false;
            } else {
                state.losTimer++;

                if (state.losTimer % 20 === 0) {
                    console.warn(`[WatcherLaser] LoS clear — timer ${state.losTimer}/${LOS_TICKS_REQUIRED}, dist ${range.toFixed(1)}`);
                }

                if (state.losTimer >= LOS_TICKS_REQUIRED) {
                    if (!state.beamActive) {
                        console.warn(`[WatcherLaser] BEAM ACTIVATED for watcher ${id}!`);
                    }
                    state.beamActive = true;
                }

                if (state.beamActive) {
                    spawnBeamParticles(watcher.dimension, eyePos, targetPos);
                    try {
                        target.applyDamage(1, {
                            damagingEntity: watcher,
                            cause: EntityDamageCause.magic,
                        });
                    } catch (e) {
                        console.warn("[WatcherLaser] applyDamage ERROR: " + e);
                    }
                }
            }
        }
    }

    for (const id of watcherState.keys()) {
        if (!aliveIds.has(id)) {
            console.warn(`[WatcherLaser] Pruning dead watcher: ${id}`);
            watcherState.delete(id);
        }
    }
}, 1);
